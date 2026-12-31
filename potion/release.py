"""固定名のランチャーと版ごとのEXEを配置する。社内のパスは既定値に持たない。"""

import argparse
import os
import re
import shutil
import subprocess
import sys
from contextlib import ExitStack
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


def build_launcher(stage, release, *, run=None):
    """版名を埋め込まず、次回以降も同じ配布用EXEを使えるようにする。"""
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    settings = stage / 'paths.txt'
    settings.write_text(str(release), encoding='utf-8')
    target = stage / LAUNCHER
    run = run or subprocess.run
    run([
        str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/utf8output',
        '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
        '/resource:' + str(ROOT / 'assets/potion.ico') + ',app.ico',
        '/resource:paths.txt,paths.txt', '/resource:' + str(ROOT / 'potion/web/potion.png') + ',potion.png',
        '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
        *(str(ROOT / 'scripts' / name) for name in ('PotionLauncher.cs', 'PotionFrame.cs', 'PotionIntro.cs')),
    ], cwd=stage, check=True)
    return target


def release_paths(config):
    values = [config[key] for key in ('リリース先フォルダ', '配布用フォルダ')]
    if not all(values):
        raise ValueError('リリース先フォルダと配布用フォルダを potion_config.py に指定してください。開発用ビルドは指定不要です。')
    release, distribution = map(Path, values)
    resources = f'Potion_v{__version__}'
    outputs = {(ROOT / 'dist').resolve(), (ROOT / 'build/package').resolve()}
    # PyInstaller は前回の作業先をフォルダごと作り直す。
    frozen = (ROOT / 'build/frozen').resolve()
    for folder in (release.resolve(), distribution.resolve()):
        if (folder.is_relative_to(frozen) or folder in outputs or
                any(folder.is_relative_to(out / resources) for out in outputs)):
            raise ValueError('リリース先と配布用フォルダは開発用EXEと版別資材の出力先から分けてください。')
    if distribution.resolve().is_relative_to((release / resources).resolve()):
        raise ValueError('版別資材フォルダの内側にはランチャーを配置できません。')
    return release, distribution


def check_release(config):
    release, distribution = release_paths(config)
    ensure_directories([release, distribution])
    target = release / f'Potion_v{__version__}.exe'
    info = inspect_path(target)
    if info['exists'] and (not info['file'] or info['reparse']):
        raise ValueError(f'リリース先の{target.name}が通常のファイルではありません。')
    return release, distribution, target


def _stage_copy(executable, target, cleanup):
    """転送途中のEXEをランチャーが検出しないよう、公開先と同じ場所で書き終える。"""
    with NamedTemporaryFile(dir=target.parent, suffix='.tmp', delete=False) as file:
        temporary = Path(file.name)
        cleanup.callback(temporary.unlink, missing_ok=True)
        with executable.open('rb') as source:
            shutil.copyfileobj(source, file)
        if not file.tell():
            raise ValueError(f'{executable.name}が空です。')
        file.flush()
        os.fsync(file.fileno())
    return temporary


def has_launcher(path):
    info = inspect_path(path)
    if info['exists'] and (not info['file'] or info['reparse']):
        raise ValueError('配布先のPotion.exeが通常のファイルではありません。')
    return info['exists']


def publish(executable, config, *, run=None):
    release, distribution, target = check_release(config)
    launcher = distribution / LAUNCHER
    with ExitStack() as cleanup, ExitStack() as rollback:
        compiled = None
        if not has_launcher(launcher):
            folder = cleanup.enter_context(TemporaryDirectory(dir=executable.parent))
            compiled = build_launcher(Path(folder), release, run=run)
        staged = _stage_copy(executable, target, cleanup)
        if compiled:
            staged_launcher = _stage_copy(compiled, launcher, cleanup)
            try:
                # Windows の rename は既存ファイルを置換しない。
                os.rename(staged_launcher, launcher)
            except FileExistsError:
                # 並行ビルドが先に設置した場合も、既存のランチャーを保つ。
                if not has_launcher(launcher):
                    raise
            else:
                rollback.callback(launcher.unlink, missing_ok=True)
        # 本体の差し替えは最後に行い、転送やランチャーの準備の失敗で前の版を失わない。
        os.replace(staged, target)
        rollback.pop_all()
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
