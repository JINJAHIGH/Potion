"""固定依存でEXEとランチャーを作る。リリース時だけ指定先へ配置する。"""
import argparse
import os
import shutil
import subprocess
import sys
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from build_runtime import build_environment, verify_runtime_sources
from build_webview import LOADER, WINDOW_FILES, build_webview
from check_build_sources import verify_sources
from potion import __version__
from potion.config import load_config, config_text
from potion.filesystem import inspect_path, ensure_directories
from potion.release import atomic_write, check_release, publish
from potion.window_host import HOST_DIR


def build_opener(target):
    """常駐プロセスへ転送する小さな起動用EXEを同梱する。"""
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([str(compiler), '/nologo', '/target:winexe', '/optimize+', '/codepage:65001',
                    '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
                    '/reference:System.Windows.Forms.dll', str(ROOT / 'scripts/PotionOpen.cs')], check=True)


@contextmanager
def install_package(executable, dist, resources, stage_only, loader=None):
    """資材を先に配置し、配布に失敗したときは以前の開発版に戻す。"""
    runtime = dist / resources
    target = dist / 'Potion.exe'
    with TemporaryDirectory(dir=dist) as folder, ExitStack() as rollback:
        previous = Path(folder) / 'previous'
        if runtime.exists():
            if not stage_only or not (runtime / LOADER).is_file():
                raise ValueError('同じ版の資材フォルダがあります。バージョンを確認してください。')
            runtime.rename(previous)
            rollback.callback(previous.rename, runtime)
        source = executable.parent / resources
        if loader:
            source = Path(folder) / resources
            source.mkdir()
            shutil.copyfile(loader, source / LOADER)
        source.rename(runtime)
        rollback.callback(runtime.rename, source)
        if target.exists():
            backup = Path(folder) / 'previous.exe'
            target.rename(backup)
            rollback.callback(backup.rename, target)
        executable.rename(target)
        rollback.callback(target.rename, executable)
        yield target
        rollback.pop_all()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['Development', 'Release'], default='Development')
    parser.add_argument('--stage-only', action='store_true', help='実行中EXEを置換せず、検証済みEXEをbuild/packageへ作成する')
    parser.add_argument('--clean', action='store_true')
    args = parser.parse_args()
    verify_sources(ROOT)
    config = load_config()
    release = args.mode == 'Release'
    if release:
        if not args.stage_only:
            check_release(config)
    else:
        config = {**config, '配布用フォルダ': '', 'リリース先フォルダ': ''}
    build, dist = ROOT / 'build', ROOT / 'dist'
    ensure_directories([build, dist, build / 'defaults'])
    stamp = dist / 'build-version.txt'
    if inspect_path(stamp)['file'] and stamp.read_text().strip() == __version__:
        raise ValueError('配布ビルドを作り直す前にバージョンを更新してください。')
    # 設定は検査した定数だけをEXEに取り込み、版別フォルダに設定ファイルを置かない。
    (build / 'defaults/_potion_defaults.py').write_text(f'SETTINGS = {config_text(config)!r}\n', encoding='utf-8')
    build_opener(build / 'defaults/PotionOpen.exe')
    window = build_webview(ROOT)
    number = tuple(map(int, __version__.split('.'))) + (0,)
    version = f"""VSVersionInfo(ffi=FixedFileInfo(filevers={number}, prodvers={number}, mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0,0)), kids=[StringFileInfo([StringTable('041104B0',[StringStruct('FileDescription','Potion'),StringStruct('ProductName','Potion'),StringStruct('FileVersion','{__version__}'),StringStruct('ProductVersion','{__version__}'),StringStruct('OriginalFilename','Potion.exe')])]),VarFileInfo([VarStruct('Translation',[1041,1200])])])"""
    (build / 'version-info.txt').write_text(version, encoding='utf-8')
    resources = 'Potion_v' + __version__
    # リリース先ではPythonと画面ホストを本体にまとめ、版別フォルダにはローダーだけを置く。
    layout = ['--onefile'] if release else ['--onedir', '--contents-directory', resources]
    command = [sys.executable, '-m', 'PyInstaller', '--noconfirm', *layout, '--paths', str(build / 'defaults'),
        '--name', 'Potion', '--console', '--hide-console', 'hide-early', '--noupx',
        '--specpath', 'build', '--distpath', 'build/frozen', '--workpath', 'build/pyinstaller',
        '--version-file', str(build / 'version-info.txt'), '--icon', str(ROOT / 'assets/potion.ico')]
    if args.clean: command.append('--clean')
    for name in WINDOW_FILES:
        if name != LOADER:
            command += ['--add-data', str(window / name) + ':' + HOST_DIR + '/window']
    if not release:
        command += ['--add-data', str(window / LOADER) + ':.']
    # 通知領域は上のホストにコンパイル済み。PowerShell用のソースは開発時だけ使う。
    for folder, patterns in (
        ('potion/web', ('*.js', '*.css', 'index.html', 'emoji-*.json', 'potion.png', 'favicon.ico')),
        ('potion', ('excel_presets.json',)),
    ):
        for pattern in patterns:
            command += ['--add-data', str(ROOT / folder / pattern) + ':' + folder]
    command += ['--add-data', str(build / 'defaults/PotionOpen.exe') + ':.']
    subprocess.run(command + ['potion.py'], cwd=ROOT, check=True, env=build_environment())
    verify_runtime_sources(build/'pyinstaller/Potion/Analysis-00.toc')
    executable = build / ('frozen/Potion.exe' if release else 'frozen/Potion/Potion.exe')
    result = subprocess.run([str(executable),'--version'], capture_output=True, text=True, check=True)
    if result.stdout.strip() != 'Potion ' + __version__:
        raise ValueError('EXEのバージョンが一致しません。')
    if args.stage_only:
        dist = build / 'package'
        ensure_directories([dist])
    with install_package(executable, dist, resources, args.stage_only, window / LOADER if release else None) as installed:
        if release and not args.stage_only:
            print('リリース:', publish(installed, config))
    atomic_write(dist / 'build-version.txt', (__version__+'\n').encode())
    print('検証用作成完了（dist未更新）:' if args.stage_only else '完了:', dist / 'Potion.exe', 'Potion ' + __version__)


if __name__ == '__main__':
    main()
