"""固定依存でEXEとランチャーを作る。リリース時だけ指定先へ配置する。"""

import argparse
import json
import os
import sys
import time
from contextlib import suppress
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.build_console import Console, duration
from scripts.build_install import install_package
from scripts.build_log import Build, BuildError
from scripts.build_runtime import build_environment, verify_runtime_sources
from scripts.build_webview import LOADER, WINDOW_FILES, build_webview
from scripts.check_build_sources import verify_sources
from potion import __version__
from potion.config import load_config, config_text
from potion.filesystem import ensure_directories
from potion.release import LAUNCHER, check_release, publish
from potion.window_host import HOST_DIR


def install_dependencies(job, yes):
    pip = [sys.executable, '-m', 'pip', '--disable-pip-version-check', '--no-input', 'install']
    job.step(6, '依存ライブラリの導入計画')
    # pipの導入計画には取得元URLが含まれるため、詳細ログの外で読み捨てる。
    with TemporaryDirectory() as folder:
        report = Path(folder) / 'plan.json'
        job.run([*pip, '--dry-run', '--quiet', '--report', str(report), '-r', 'requirements-build.txt'])
        plan = json.loads(report.read_text(encoding='utf-8'))
    packages = ['{name}=={version}'.format(**item['metadata']) for item in plan['install']]
    job.finish()
    if not packages:
        return
    if not yes:
        if not (sys.stdin.isatty() and sys.stdout.isatty()):
            raise BuildError('固定依存の導入には -Yes を指定してください。', 130)
        print('  ' + '\n  '.join(packages))
        if input('  上記の固定依存を導入しますか？ [y/N] ').strip().lower() != 'y':
            raise BuildError('固定依存の導入を見送りました。', 130)
    job.step(7, '固定依存の導入')
    job.run([*pip, '--no-deps', *packages])


def prepare(job, args):
    job.step(1, 'ビルド環境の確認')
    if args.in_use:
        raise BuildError('dist/Potion.exe が起動中です。保存してメニューから終了するか、-StageOnly を指定してください。')
    if str(ROOT).startswith('\\\\'):
        raise BuildError('共有フォルダーではビルド実行_開発用.bat またはビルド実行_リリース用.bat を使用してください。')
    check = [sys.executable, 'scripts/check_dependencies.py']
    python = job.run([*check, '--environment-only'])
    job.finish(python.stdout.removeprefix('Python '))
    job.step(2, '必須資材の確認')
    job.run([sys.executable, 'scripts/check_build_sources.py'])
    job.step(4, '依存ライブラリの確認')
    if job.run(check, check=False).returncode:
        install_dependencies(job, args.yes)
    job.step(8, '固定依存の検証')
    checked = job.run(check)
    job.finish(checked.stdout.removeprefix('固定依存を確認しました。'))
    job.step(10, '依存関係の整合性確認')
    job.run([sys.executable, '-m', 'pip', 'check'])
    job.step(12, '画面資材の作成')
    job.run([sys.executable, 'scripts/build_assets.py'])
    if args.full_tests:
        job.step(15, 'Python 全件試験')
        job.run([sys.executable, 'scripts/test_unit.py'])


def build_opener(target, run):
    """常駐プロセスへ転送する小さな起動用EXEを同梱する。"""
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    run([str(compiler), '/nologo', '/target:winexe', '/optimize+', '/codepage:65001', '/utf8output',
         '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
         '/reference:System.Windows.Forms.dll', str(ROOT / 'scripts/PotionOpen.cs')], check=True)


def package(job, args):
    job.step(18, 'ビルド設定の確認')
    verify_sources(ROOT)
    config = load_config()
    release = args.mode == 'Release'
    if release:
        if not args.stage_only:
            check_release(config)
    else:
        config = {**config, '配布用フォルダ': '', 'リリース先フォルダ': ''}
    build = ROOT / 'build'
    dist = build / 'package' if args.stage_only else ROOT / 'dist'
    ensure_directories([build, dist, build / 'defaults'])
    # 設定は検査した定数だけをEXEに取り込み、版別フォルダに設定ファイルを置かない。
    (build / 'defaults/_potion_defaults.py').write_text(f'SETTINGS = {config_text(config)!r}\n', encoding='utf-8')
    job.step(21, '起動ツールと画面の作成')
    build_opener(build / 'defaults/PotionOpen.exe', job.run)
    window = build_webview(ROOT, run=job.run, report=job.log.write)
    number = tuple(map(int, __version__.split('.'))) + (0,)
    version = f"""VSVersionInfo(ffi=FixedFileInfo(filevers={number}, prodvers={number}, mask=0x3f, flags=0, OS=0x40004, fileType=1, subtype=0, date=(0,0)), kids=[StringFileInfo([StringTable('041104B0',[StringStruct('FileDescription','Potion'),StringStruct('ProductName','Potion'),StringStruct('FileVersion','{__version__}'),StringStruct('ProductVersion','{__version__}'),StringStruct('OriginalFilename','Potion.exe')])]),VarFileInfo([VarStruct('Translation',[1041,1200])])])"""
    (build / 'version-info.txt').write_text(version, encoding='utf-8')
    resources = 'Potion_v' + __version__
    # リリース用はローダーも一時展開先の直下に含める。
    layout = ['--onefile'] if release else ['--onedir', '--contents-directory', resources]
    command = [sys.executable, '-m', 'PyInstaller', '--noconfirm', *layout, '--paths', str(build / 'defaults'),
        '--name', 'Potion', '--console', '--hide-console', 'hide-early', '--noupx',
        '--specpath', 'build', '--distpath', 'build/frozen', '--workpath', 'build/pyinstaller',
        '--version-file', str(build / 'version-info.txt'), '--icon', str(ROOT / 'assets/potion.ico')]
    if args.clean: command.append('--clean')
    for name in WINDOW_FILES:
        if name != LOADER:
            command += ['--add-data', str(window / name) + ':' + HOST_DIR + '/window']
    command += ['--add-data', str(window / LOADER) + ':.']
    # 通知領域は上のホストにコンパイル済み。PowerShell用のソースは開発時だけ使う。
    for folder, patterns in (
        ('potion/web', ('*.js', '*.css', 'index.html', 'emoji-*.json', 'potion.png', 'favicon.ico')),
        ('potion', ('excel_presets.json',)),
    ):
        for pattern in patterns:
            command += ['--add-data', str(ROOT / folder / pattern) + ':' + folder]
    command += ['--add-data', str(build / 'defaults/PotionOpen.exe') + ':.']
    job.step(24, 'PyInstaller の準備')
    job.run(command + ['potion.py'], env=build_environment(), freeze=True)
    job.step(94, '実行時 DLL の検査')
    verify_runtime_sources(build / 'pyinstaller/Potion/Analysis-00.toc', report=job.log.write)
    job.step(96, 'EXE の起動確認')
    executable = build / ('frozen/Potion.exe' if release else 'frozen/Potion/Potion.exe')
    result = job.run([str(executable), '--version'], capture=True)
    if result.stdout.strip() != 'Potion ' + __version__:
        raise ValueError('EXEのバージョンが一致しません。')
    job.step(98, '検証用成果物の配置' if args.stage_only else '成果物の配置')
    with install_package(executable, dist, resources, release=release, version=__version__,
                         warn=job.warn) as installed:
        job.artifacts['検証用本体' if args.stage_only else '本体'] = installed
        if not release:
            job.artifacts['版別資材'] = dist / resources
        elif not args.stage_only:
            job.artifacts['リリース先'] = publish(installed, config, run=job.run)
            job.artifacts['配布用ランチャー'] = Path(config['配布用フォルダ']) / LAUNCHER


def execute(job, args):
    started = time.monotonic()
    job.log.write(f'Potion Windows EXE Builder  {args.mode}  v{__version__}')
    job.log.write('起動  ' + ' '.join(sys.argv))
    try:
        if args.prepare:
            prepare(job, args)
        package(job, args)
        code, reason = 0, ''
    except (KeyboardInterrupt, EOFError):
        code, reason = 130, '操作を中止しました。'
    except BuildError as error:
        code, reason = error.code, str(error)
    except Exception as error:
        code, reason = 1, str(error) or type(error).__name__
    status = '完了' if code == 0 else '中止' if code == 130 else '失敗'
    job.result(status, duration(time.monotonic() - started), reason)
    return code


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=['Development', 'Release'], default='Development')
    parser.add_argument('--stage-only', action='store_true', help='実行中EXEを置換せず、検証済みEXEをbuild/packageへ作成する')
    parser.add_argument('--clean', action='store_true')
    parser.add_argument('--prepare', action='store_true', help='PowerShell から環境確認・資材作成を含めて実行')
    parser.add_argument('--full-tests', action='store_true')
    parser.add_argument('--yes', action='store_true')
    parser.add_argument('--pause', action='store_true')
    parser.add_argument('--in-use', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    with Console() as console:
        console.start(args.mode)
        job = Build(ROOT, console)
        try:
            code = execute(job, args)
        finally:
            job.log.close()
        # 端末の切断や演出の中断では、ビルドそのものの終了コードを変えない。
        with suppress(KeyboardInterrupt, OSError, ValueError):
            console.close(args.pause)
        return code


if __name__ == '__main__':
    if not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding='utf-8')
    raise SystemExit(main())
