"""VDI向けの存在確認。Pythonのexists/statには依存しない。"""

import json
import os
import subprocess
from pathlib import Path

# パスは環境変数のJSONで渡し、コマンド文字列には埋め込まない。
_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
try {
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $result = @()
    if ($request.mode -eq 'read') {
        $item = Get-Item -LiteralPath $request.path -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -gt 50331648) { throw 'invalid file' }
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
    @{items=@($result)} | ConvertTo-Json -Compress -Depth 4
} catch {
    [Console]::Out.WriteLine('{"error":true}')
    exit 1
}
'''


class FileCheckError(ValueError):
    pass


def _request(payload):
    if not os.environ.get('SystemRoot'):
        raise FileCheckError('WindowsのSystemRootを取得できません。')
    executable = Path(os.environ['SystemRoot']) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    env = os.environ.copy()
    try:
        result = subprocess.run([str(executable), "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", _SCRIPT],
                                capture_output=True, input=json.dumps(payload, ensure_ascii=True), encoding="utf-8", env=env, timeout=60,
                                creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        return json.loads(result.stdout.lstrip('\ufeff'))["items"]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        raise FileCheckError("PowerShellでファイルを操作できません。保存先とPowerShellの利用可否を管理担当者にご確認ください。") from exc


def inspect_paths(paths):
    return _request({"mode": "inspect", "paths": [str(path) for path in paths]})


def inspect_path(path):
    return inspect_paths([path])[0]


def ensure_directories(paths):
    _request({"mode": "ensure", "paths": [str(path) for path in paths]})


def list_files(folder, pattern):
    return _request({"mode": "list", "path": str(folder), "filter": pattern})


def list_names(folder, pattern):
    return _request({"mode": "names", "path": str(folder), "filter": pattern})


def write_file(path, data):
    import base64
    _request({'mode': 'write', 'path': str(path), 'data': base64.b64encode(data).decode('ascii')})


def move_file(path, target):
    _request({'mode': 'move', 'path': str(path), 'target': str(target)})


def remove_file(path):
    _request({'mode': 'remove', 'path': str(path)})


def read_file(path):
    import base64
    return base64.b64decode(_request({'mode':'read', 'path':str(path)})[0]['data'], validate=True)
