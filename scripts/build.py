"""固定依存でEXE・ランチャー・ZIPを作る。リリース時だけ指定先へ配置する。"""
import argparse
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from build_runtime import build_environment, verify_runtime_sources
from build_webview import WINDOW_FILES, build_webview
from check_build_sources import verify_sources
from potion import __version__
from potion.config import load_config, config_text
from potion.filesystem import inspect_path, ensure_directories, list_files
from potion.release import atomic_write, check_release, publish, write_launcher


def build_opener(target):
    """展開済みの常駐プロセスへ転送する小さな起動用EXEを同梱する。"""
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([str(compiler), '/nologo', '/target:winexe', '/optimize+', '/codepage:65001',
                    '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
                    '/reference:System.Windows.Forms.dll', str(ROOT / 'scripts/PotionOpen.cs')], check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['Development', 'Release'], default='Development')
    parser.add_argument('--stage-only', action='store_true', help='実行中EXEを置換せず、検証済みEXEをbuild/packageへ作成する')
    parser.add_argument('--unit-tests-passed', action='store_true')
    parser.add_argument('--browser-tests-passed', action='store_true')
    parser.add_argument('--full-tests', action='store_true')
    parser.add_argument('--clean', action='store_true')
    args = parser.parse_args()
    verify_sources(ROOT)
    config = load_config()
    if args.mode == 'Release': check_release(config)
    build, dist = ROOT / 'build', ROOT / 'dist'
    ensure_directories([build, dist, build / 'defaults'])
    stamp = dist / 'build-version.txt'
    if inspect_path(stamp)['file'] and stamp.read_text().strip() == __version__:
        raise ValueError('配布ビルドを作り直す前にバージョンを更新してください。')
    if inspect_path(dist / f'Potion-{__version__}.zip')['exists']:
        raise ValueError('同じ版の配布ZIPがあります。バージョンを更新してください。')
    (build / 'defaults/potion_config.py').write_text(config_text(config), encoding='utf-8')
    build_opener(build / 'defaults/PotionOpen.exe')
    window = build_webview(ROOT)
    number = tuple(map(int, __version__.split('.'))) + (0,)
    version = f"""VSVersionInfo(ffi=FixedFileInfo(filevers={number}, prodvers={number}, mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0,0)), kids=[StringFileInfo([StringTable('041104B0',[StringStruct('FileDescription','Potion'),StringStruct('ProductName','Potion'),StringStruct('FileVersion','{__version__}'),StringStruct('ProductVersion','{__version__}'),StringStruct('OriginalFilename','Potion.exe')])]),VarFileInfo([VarStruct('Translation',[1041,1200])])])"""
    (build / 'version-info.txt').write_text(version, encoding='utf-8')
    command = [sys.executable, '-m', 'PyInstaller', '--noconfirm', '--onefile',
        '--name', 'Potion', '--console', '--hide-console', 'hide-early', '--noupx',
        '--specpath', 'build', '--distpath', 'build/package', '--workpath', 'build/pyinstaller',
        '--version-file', str(build / 'version-info.txt'), '--icon', str(ROOT / 'assets/potion.ico')]
    if args.clean: command.append('--clean')
    # 以前のビルドの残りやSDK本体を持ち込まないように、対象を4ファイルに限定する。
    for name in WINDOW_FILES:
        command += ['--add-data', str(window / name) + ':window']
    for source, destination in [('potion/web','potion/web'),('potion/native','potion/native'),
                                ('build/defaults/PotionOpen.exe','.'),
                                ('build/defaults/potion_config.py','.'),('licenses','licenses'),('LICENSE','.')]:
        command += ['--add-data', str(ROOT / source) + ':' + destination]
    subprocess.run(command + ['potion.py'], cwd=ROOT, check=True, env=build_environment())
    verify_runtime_sources(build/'pyinstaller/Potion/Analysis-00.toc')
    executable = build / 'package/Potion.exe'
    result = subprocess.run([str(executable),'--version'], capture_output=True, text=True, check=True)
    if result.stdout.strip() != 'Potion ' + __version__:
        raise ValueError('EXEのバージョンが一致しません。')
    if args.full_tests:
        subprocess.run([sys.executable,'scripts/smoke_conversion.py',str(executable)],cwd=ROOT,check=True)
    verification=json.dumps({'version':__version__,
        'python_tests':'passed' if args.unit_tests_passed else 'not_run',
        'edge_browser_tests':'passed' if args.browser_tests_passed else 'not_run',
        'packaged_conversion_tests':'passed' if args.full_tests else 'not_run'},ensure_ascii=False,indent=2).encode('utf-8')
    atomic_write(build/'package/build-verification.json',verification)
    if args.stage_only:
        dist = build / 'package'
    else:
        atomic_write(dist / 'Potion.exe', executable.read_bytes())
    atomic_write(dist / 'build-verification.json', verification)
    atomic_write(dist / 'build-version.txt', (__version__+'\n').encode())
    write_launcher(dist)
    documents = ['README.md', 'LICENSE', 'potion_config.example.py',
                 'docs/architecture.md', 'docs/licenses.md', 'docs/verification.md', 'docs/research.md',
                 'assets/potion-purple-64.png']
    for name in documents:
        source = name
        if inspect_path(ROOT / source)['file']:
            ensure_directories([(dist / name).parent])
            atomic_write(dist / name, (ROOT / source).read_bytes())
    archive = dist / f'Potion-{__version__}.zip'
    with zipfile.ZipFile(archive, 'w' if args.stage_only else 'x', compression=zipfile.ZIP_DEFLATED) as zip:
        for name in ['Potion.exe','Potion_START.cmd','Potion_START.NOTICE.txt','build-verification.json',*documents]:
            if inspect_path(dist / name)['file']: zip.write(dist / name, name)
        for info in list_files(ROOT / 'licenses', '*'):
            zip.write(ROOT / 'licenses' / info['name'], 'licenses/' + info['name'])
        zip.write(ROOT / 'potion/web/THIRD_PARTY_LICENSES.txt', 'licenses/editor.txt')
    if args.mode == 'Release' and not args.stage_only: print('リリース:', publish(dist / 'Potion.exe', config))
    print('検証用作成完了（dist未更新）:' if args.stage_only else '完了:', dist / 'Potion.exe', 'Potion ' + __version__)


if __name__ == '__main__':
    main()
