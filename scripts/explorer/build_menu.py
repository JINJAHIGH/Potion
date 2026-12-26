"""Windows 11用のメニューだけをビルドする。通常のPotion本体とは別に配布できる。"""
import argparse
from importlib.metadata import version
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile
from xml.sax.saxutils import quoteattr

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--sdk', type=Path, required=True, help='Windows SDKのx64ツールフォルダー')
    parser.add_argument('--publisher', help='社内のコード署名証明書のSubject')
    parser.add_argument('--thumbprint', help='証明書ストアの署名証明書の拇印')
    args = parser.parse_args()
    if args.thumbprint and not args.publisher:
        parser.error('署名時は発行者を指定してください。')
    if version('ziglang') != '0.14.1':
        parser.error('ziglang==0.14.1 が必要です。')
    import ziglang
    zig = Path(ziglang.__file__).parent
    out = ROOT / 'build/explorer'
    out.mkdir(parents=True, exist_ok=True)
    compiler = [sys.executable, '-m', 'ziglang', 'cc', '-target', 'x86_64-windows-gnu',
                '-Os', '-s', str(SOURCE/'command.c'), '-lole32', '-lshlwapi', '-ladvapi32', '-luuid']
    subprocess.run([*compiler, '-shared', str(SOURCE/'command.def'), '-o', 'PotionMenu.dll'], cwd=out, check=True)
    subprocess.run([*compiler, '-DMENU_LAUNCHER', '-mwindows', '-o', 'PotionMenu.exe'], cwd=out, check=True)
    subprocess.run([sys.executable, '-m', 'ziglang', 'cc', '-target', 'x86_64-windows-gnu',
                    '-Os', '-s', str(SOURCE/'test_menu.c'), '-lole32', '-lshell32', '-luuid',
                    '-o', 'MenuTest.exe'], cwd=out, check=True)
    subprocess.run([out/'MenuTest.exe'], cwd=out, check=True)
    package = out / ('PotionMenu.msix' if args.thumbprint else 'PotionMenu-unsigned.msix')
    bundle = ROOT / 'dist/PotionMenu-0.1.27.zip'
    bundle.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as folder:
        layout = Path(folder)
        manifest = (SOURCE/'AppxManifest.xml').read_text('utf-8')
        publisher = args.publisher or 'CN=Jinjahigh.Potion'
        manifest = manifest.replace('"CN=Jinjahigh.Potion"', quoteattr(publisher))
        (layout/'AppxManifest.xml').write_text(manifest, 'utf-8')
        for dest, size in [('Logo',64),('Tile',256),('Icon',48)]:
            shutil.copyfile(ROOT/f'assets/potion-purple-{size}.png', layout/f'{dest}.png')
        for name in ['PotionMenu.dll','PotionMenu.exe']:
            shutil.copyfile(out/name, layout/name)
        shutil.copyfile(zig/'lib/libc/mingw/COPYING', layout/'MinGW-LICENSE.txt')
        shutil.copyfile(zig/'LICENSE', layout/'Zig-LICENSE.txt')
        shutil.copyfile(ROOT/'LICENSE', layout/'LICENSE.txt')
        subprocess.run([args.sdk/'makeappx.exe','pack','/o','/d',layout,'/p',package], check=True)
    if args.thumbprint:
        subprocess.run([args.sdk/'signtool.exe','sign','/fd','SHA256','/sha1',args.thumbprint,package], check=True)
        subprocess.run([args.sdk/'signtool.exe','verify','/pa',package], check=True)
    with zipfile.ZipFile(bundle, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(package, package.name)
        archive.write(SOURCE/'README.md', 'README.md')
        for name in ['AppxManifest.xml', 'command.c', 'command.def', 'test_menu.c', 'build_menu.py', 'requirements.txt']:
            archive.write(SOURCE/name, 'source/' + name)
    print(bundle)


if __name__ == '__main__':
    main()
