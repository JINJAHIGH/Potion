"""共有先はPython、ローカル先はVDI向けPowerShellで操作する。"""

import ctypes
import fnmatch
import stat
import tempfile
import json
import os
import subprocess
import threading
from contextvars import ContextVar
from pathlib import Path

# パスは標準入力のJSONで渡し、コマンド文字列には埋め込まない。
_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
while ($null -ne ($message = [Console]::In.ReadLine())) {
try {
    $request = $message | ConvertFrom-Json
    $result = @()
    if ($request.mode -eq 'read') {
        $item = Get-Item -LiteralPath $request.path -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -gt $request.limit) { throw 'invalid file' }
        $result += @{data=[Convert]::ToBase64String([IO.File]::ReadAllBytes($request.path))}
    } elseif ($request.mode -eq 'write') {
        $temp = Join-Path ([IO.Path]::GetDirectoryName($request.path)) ('.potion-' + [Guid]::NewGuid().ToString('N') + '.tmp')
        try {
            $bytes = [Convert]::FromBase64String($request.data)
            $stream = [IO.File]::Open($temp, 'CreateNew', 'Write', 'None')
            try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
            if (Test-Path -LiteralPath $request.path) { [IO.File]::Replace($temp, $request.path, [NullString]::Value) }
            else { [IO.File]::Move($temp, $request.path) }
        } finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force } }
    } elseif ($request.mode -eq 'move') {
        if (Test-Path -LiteralPath $request.target) { throw 'destination exists' }
        [IO.File]::Move($request.path, $request.target)
    } elseif ($request.mode -eq 'remove') {
        if (Test-Path -LiteralPath $request.path) { Remove-Item -LiteralPath $request.path -Force }
    } elseif ($request.mode -eq 'ensure') {
        foreach ($path in $request.paths) {
            if (-not (Test-Path -LiteralPath $path -PathType Container)) {
                [void][IO.Directory]::CreateDirectory($path)
            }
            $item = Get-Item -LiteralPath $path -Force
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'link' }
        }
    } elseif ($request.mode -eq 'names') {
        if (Test-Path -LiteralPath $request.path -PathType Container) {
            foreach ($path in [IO.Directory]::EnumerateFiles($request.path, $request.filter)) {
                $result += @{name=[IO.Path]::GetFileName($path)}
            }
        }
    } elseif ($request.mode -eq 'list') {
        if (Test-Path -LiteralPath $request.path -PathType Container) {
            foreach ($item in @(Get-ChildItem -LiteralPath $request.path -Filter $request.filter -File -Force)) {
                $result += @{name=$item.Name; exists=$true; file=$true; length=$item.Length;
                    reparse=(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)}
            }
        }
    } else {
        foreach ($path in $request.paths) {
            $exists = Test-Path -LiteralPath $path
            $file = Test-Path -LiteralPath $path -PathType Leaf
            $length = 0; $reparse = $false
            if ($exists) {
                $item = Get-Item -LiteralPath $path -Force
                $reparse = (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
                if ($file) { $length = $item.Length }
            }
            $result += @{exists=$exists; file=$file; length=$length; reparse=$reparse}
        }
    }
    [Console]::Out.WriteLine((@{items=@($result)} | ConvertTo-Json -Compress -Depth 4))
    $result = $null
    $request = $null
    $message = $null
} catch {
    [Console]::Out.WriteLine('{"error":true}')
    exit 1
}
}
'''


class FileCheckError(ValueError):
    pass


local_reader = ContextVar('local_reader', default=None)


class LocalReader:
    """画面からのローカル読込みで同じPowerShellを再利用する。書込みは従来どおり単発。"""

    def __init__(self):
        self.lock = threading.RLock()
        self.process = None

    def read(self, command, message):
        with self.lock:
            if self.process is None:
                self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL, encoding='utf-8', creationflags=subprocess.CREATE_NO_WINDOW)
            process = self.process
            timer = threading.Timer(60, process.kill)
            timer.start()
            try:
                process.stdin.write(message + '\n')
                process.stdin.flush()
                response = process.stdout.readline()
                return json.loads(response.lstrip('\ufeff'))['items']
            except (OSError, ValueError, KeyError, TypeError):
                self.close()
                raise
            finally:
                timer.cancel()

    def close(self):
        with self.lock:
            process, self.process = self.process, None
            if process:
                try:
                    process.stdin.close()
                    process.wait(timeout=2)
                except (OSError, subprocess.TimeoutExpired):
                    process.kill()
                    process.wait()
                finally:
                    process.stdout.close()


def _request(payload):
    if not os.environ.get('SystemRoot'):
        raise FileCheckError('WindowsのSystemRootを取得できません。')
    executable = Path(os.environ['SystemRoot']) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    command = [str(executable), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", _SCRIPT]
    message = json.dumps(payload, ensure_ascii=True)
    try:
        reader = local_reader.get()
        if reader and payload['mode'] in ('read', 'inspect', 'names', 'list'):
            return reader.read(command, message)
        result = subprocess.run(command, capture_output=True, input=message, encoding="utf-8", timeout=60,
                                creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        return json.loads(result.stdout.lstrip('\ufeff'))["items"]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
        raise FileCheckError("PowerShellでファイルを操作できません。保存先とPowerShellの利用可否を管理担当者にご確認ください。") from exc


def is_shared(path):
    """UNCと割当済みネットワークドライブだけを共有先とする。"""
    anchor = Path(path).absolute().anchor
    get_type = ctypes.windll.kernel32.GetDriveTypeW
    get_type.argtypes = [ctypes.c_wchar_p]
    get_type.restype = ctypes.c_uint
    return get_type(anchor) == 4


def _inspect(path):
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return dict(exists=False, file=False, length=0, reparse=False)
    return dict(exists=True, file=stat.S_ISREG(info.st_mode),
                length=info.st_size if stat.S_ISREG(info.st_mode) else 0,
                reparse=bool(getattr(info, 'st_file_attributes', 0) & 1024))


def inspect_paths(paths):
    paths = list(paths)
    shared = [is_shared(path) for path in paths]
    local = iter(_request({"mode": "inspect", "paths": [str(p) for p, remote in zip(paths, shared) if not remote]}) if not all(shared) else [])
    return [_inspect(p) if remote else next(local) for p, remote in zip(paths, shared)]


def inspect_path(path):
    return inspect_paths([path])[0]


def ensure_directories(paths):
    local = []
    for path in paths:
        if is_shared(path):
            Path(path).mkdir(parents=True, exist_ok=True)
            if _inspect(path)['reparse']:
                raise FileCheckError('リンク先のフォルダーは使用できません。')
        else:
            local.append(str(path))
    if local:
        _request({"mode": "ensure", "paths": local})


def list_files(folder, pattern):
    if is_shared(folder):
        try:
            with os.scandir(folder) as entries:
                result = []
                for entry in entries:
                    if fnmatch.fnmatch(entry.name, pattern):
                        info = _inspect(entry.path)
                        if info['file']:
                            result.append(dict(name=entry.name, **info))
                return result
        except FileNotFoundError:
            return []
    return _request({"mode": "list", "path": str(folder), "filter": pattern})


def list_names(folder, pattern):
    if is_shared(folder):
        return [{"name": item["name"]} for item in list_files(folder, pattern)]
    return _request({"mode": "names", "path": str(folder), "filter": pattern})


def write_file(path, data):
    if is_shared(path):
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=Path(path).parent, prefix='.potion-', suffix='.tmp', delete=False) as stream:
                temporary = stream.name
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, path)
        finally:
            if temporary:
                Path(temporary).unlink(missing_ok=True)
        return
    import base64
    _request({'mode': 'write', 'path': str(path), 'data': base64.b64encode(data).decode('ascii')})


def move_file(path, target):
    if is_shared(path) and is_shared(target):
        os.rename(path, target)
        return
    _request({'mode': 'move', 'path': str(path), 'target': str(target)})


def remove_file(path):
    if is_shared(path):
        Path(path).unlink(missing_ok=True)
        return
    _request({'mode': 'remove', 'path': str(path)})


def read_file(path, limit=50331648):
    if is_shared(path):
        info = _inspect(path)
        if not info['file'] or info['reparse'] or info['length'] > limit:
            raise FileCheckError('読み込めないファイルです。')
        with Path(path).open('rb') as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise FileCheckError('ファイルが大きすぎます。')
        return data
    import base64
    data = base64.b64decode(_request({'mode':'read', 'path':str(path), 'limit':limit})[0]['data'], validate=True)
    if len(data) > limit:
        raise FileCheckError('ファイルが大きすぎます。')
    return data
