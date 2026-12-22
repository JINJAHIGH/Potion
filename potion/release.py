"""固定名のランチャーと版ごとのEXEを配置する。社内のパスは既定値に持たない。"""

import argparse
import base64
import os
import re
import subprocess
from pathlib import Path
from tempfile import NamedTemporaryFile

from . import __version__
from .config import load_config
from .filesystem import inspect_path, ensure_directories

NATIVE = Path(__file__).parent / 'native'
LAUNCHER = 'Potion_START.cmd'
NOTICE = 'Potion_START.NOTICE.txt'


def launcher_text(target=None, preview=False):
    source = (NATIVE / 'PotionShell.cs').read_text(encoding='utf-8-sig')
    png = base64.b64encode((Path(__file__).parent / 'web/potion.png').read_bytes()).decode('ascii')
    # CMD自身を読む方式はVBA2SRCと同じ。パスはコマンドに埋め込まず環境変数で渡す。
    value = str(target).replace('%', '%%') if target else '%~dp0Potion.exe'
    if any(ord(c) < 32 or c == '"' for c in value):
        raise ValueError('ランチャーの実行先が不正です。')
    return ('@echo off\nsetlocal DisableDelayedExpansion\nchcp 65001 >nul\n'
            f'rem Potion launcher {__version__}\nset "POTION_LAUNCHER=%~f0"\nset "POTION_TARGET={value}"\n'
            '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -NonInteractive -STA -Command '
            '"try { $s=[IO.File]::ReadAllText($env:POTION_LAUNCHER,[Text.Encoding]::UTF8); '
            "& ([scriptblock]::Create(($s -split '(?m)^# POTION-SCRIPT\\r?$',2)[1])) } catch { "
            "Write-Host 'Potion launcher failed. Check the distribution folder and PowerShell policy.'; exit 1 }\"\n"
            'if errorlevel 1 pause\nexit /b %errorlevel%\n# POTION-SCRIPT\n'
            "$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.Windows.Forms,System.Drawing\n"
            "Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing,System.Core -TypeDefinition @'\n" + source + "\n'@\n"
            f"[PotionShell]::Launch($env:POTION_TARGET,[Convert]::FromBase64String('{png}'),${str(preview).lower()})\n").replace('\n','\r\n')


def atomic_write(path, data):
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False, suffix='.tmp') as file:
            temporary = Path(file.name)
            file.write(data); file.flush(); os.fsync(file.fileno())
        os.replace(temporary, path)
    finally:
        if temporary:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


def write_launcher(folder, target=None):
    atomic_write(folder / NOTICE, 'Potion 起動演出・ポーション原画: Potion contributors / MIT\nVBA2SRCの起動完了イベント方式を参考に、描画はPotion用に新規作成。\nゲーム画像・外部のアニメーション素材は使用していません。\n'.encode('utf-8'))
    atomic_write(folder / LAUNCHER, launcher_text(target).encode('utf-8'))


def release_paths(config):
    values = [config[key] for key in ('リリース先フォルダ', '配布用フォルダ')]
    if not all(values):
        raise ValueError('リリース先フォルダと配布用フォルダを potion_config.local.py に指定してください。開発用ビルドは指定不要です。')
    return tuple(map(Path, values))


def check_release(config):
    release, distribution = release_paths(config)
    ensure_directories([release, distribution])
    target = release / f'Potion_v{__version__}.exe'
    if inspect_path(target)['exists']:
        raise ValueError('この版はすでに配布されています。バージョンを更新してください。')
    return release, distribution, target


def publish(executable, config):
    release, distribution, target = check_release(config)
    # 完全なEXEを書き終えてから版名を公開する。既存版の上書きはしない。
    temporary = None
    try:
        with NamedTemporaryFile(dir=release, suffix='.tmp', delete=False) as file:
            temporary = Path(file.name)
            file.write(executable.read_bytes()); file.flush(); os.fsync(file.fileno())
        os.rename(temporary, target)
        write_launcher(distribution, target)
    finally:
        if temporary:
            try: temporary.unlink()
            except FileNotFoundError: pass
    return target


def latest_version(folder, current=__version__):
    if not folder:
        return None
    # VDIでは旧版EXEの属性が取得できないことがある。名前の列挙だけで比較する。
    script = """
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
foreach($path in [IO.Directory]::EnumerateFiles($env:POTION_RELEASE,'Potion_v*.exe')) {
    [Console]::WriteLine([IO.Path]::GetFileName($path))
}
"""
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    result = subprocess.run([str(shell), '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
                            capture_output=True, encoding='utf-8', timeout=10, check=True,
                            creationflags=subprocess.CREATE_NO_WINDOW, env={**os.environ, 'POTION_RELEASE': str(folder)})
    latest = tuple(map(int, current.split('.')))
    found = None
    for name in result.stdout.splitlines():
        match = re.fullmatch(r'Potion_v(\d+\.\d+\.\d+)\.exe', name, re.I)
        if match and tuple(map(int, match[1].split('.'))) > latest:
            found = match[1]; latest = tuple(map(int, found.split('.')))
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['check', 'launcher', 'publish', 'preview'])
    parser.add_argument('path', nargs='?', type=Path)
    args = parser.parse_args()
    if args.action == 'check': check_release(load_config())
    elif args.action == 'publish': print(publish(args.path, load_config()))
    elif args.action == 'launcher': write_launcher(args.path.parent)
    else:
        folder = Path(__file__).absolute().parents[1] / 'build'
        ensure_directories([folder])
        (folder / 'Potion_PREVIEW.cmd').write_text(launcher_text(preview=True), encoding='utf-8', newline='')
        print(folder / 'Potion_PREVIEW.cmd')


if __name__ == '__main__':
    main()
