"""固定名のランチャーと版ごとのEXEを配置する。社内のパスは既定値に持たない。"""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory

from . import __version__
from .config import load_config
from .filesystem import inspect_path, ensure_directories

LAUNCHER = 'Potion.exe'
ROOT = Path(__file__).absolute().parents[1]


def launcher_path(distribution=None):
    """通常起動と更新、スタートアップで同じ入口を使う。"""
    launched = os.environ.get('POTION_LAUNCHER')
    if launched and Path(launched).is_absolute() and Path(launched).name.lower() == LAUNCHER.lower():
        return Path(launched)
    if distribution is None:
        distribution = load_config()['配布用フォルダ']
    return Path(distribution) / LAUNCHER if distribution else Path(sys.executable)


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


def build_launcher(stage, release, config):
    """版名を埋め込まず、次回以降も同じ配布用EXEを使えるようにする。"""
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    settings = stage / 'paths.txt'
    work = config.get('端末作業フォルダ') or config.get('保管庫フォルダ') or config.get('保存先フォルダ', '')
    settings.write_text(f'{release}\n{work}\n', encoding='utf-8')
    target = stage / LAUNCHER
    subprocess.run([
        str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
        '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
        '/resource:paths.txt,paths.txt', '/resource:' + str(ROOT / 'potion/web/potion.png') + ',potion.png',
        '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
        *(str(ROOT / 'scripts' / name) for name in ('PotionLauncher.cs', 'PotionFrame.cs', 'PotionIntro.cs')),
    ], cwd=stage, check=True)
    return target


def release_paths(config):
    values = [config[key] for key in ('リリース先フォルダ', '配布用フォルダ')]
    if not all(values):
        raise ValueError('リリース先フォルダと配布用フォルダを potion_config.py に指定してください。開発用ビルドは指定不要です。')
    if Path(values[1]).resolve() in ((ROOT / 'dist').resolve(), (ROOT / 'build/package').resolve()):
        raise ValueError('配布用フォルダには開発用EXEの出力先とは別の場所を指定してください。')
    return tuple(map(Path, values))


def check_release(config):
    release, distribution = release_paths(config)
    ensure_directories([release, distribution])
    target = release / f'Potion_v{__version__}.exe'
    if inspect_path(target)['exists']:
        raise ValueError('この版はすでに配布されています。バージョンを更新してください。')
    return release, distribution, target


def install_new(executable, target):
    """同じフォルダに書き終えてから公開。Windowsのrenameは既存名を置換しない。"""
    temporary = None
    try:
        with NamedTemporaryFile(dir=target.parent, suffix='.tmp', delete=False) as file:
            temporary = Path(file.name)
            file.write(executable.read_bytes()); file.flush(); os.fsync(file.fileno())
        os.rename(temporary, target)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


def has_launcher(path):
    info = inspect_path(path)
    if info['exists'] and (not info['file'] or info['reparse']):
        raise ValueError('配布先のPotion.exeが通常のファイルではありません。')
    return info['exists']


def publish(executable, config):
    release, distribution, target = check_release(config)
    launcher = distribution / LAUNCHER
    if has_launcher(launcher):
        install_new(executable, target)
        return target
    with TemporaryDirectory(dir=executable.parent) as folder:
        compiled = build_launcher(Path(folder), release, config)
        install_new(executable, target)
        try:
            install_new(compiled, launcher)
        except FileExistsError:
            # 並行ビルドが先に設置した場合も、既存のランチャーを保つ。
            if not has_launcher(launcher):
                target.unlink()
                raise
        except Exception:
            target.unlink()
            raise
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
        match = re.fullmatch(r'Potion_v([0-9]+\.[0-9]+\.[0-9]+)\.exe', name, re.I | re.ASCII)
        if match and tuple(map(int, match[1].split('.'))) > latest:
            found = match[1]; latest = tuple(map(int, found.split('.')))
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['check', 'publish'])
    parser.add_argument('path', nargs='?', type=Path)
    args = parser.parse_args()
    if args.action == 'check': check_release(load_config())
    elif args.action == 'publish': print(publish(args.path, load_config()))


if __name__ == '__main__':
    main()
