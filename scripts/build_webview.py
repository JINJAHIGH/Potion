"""固定版のWebView2 SDKで、Windows x64用の表示ホストを作成する。"""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).absolute().parents[1]
VERSION = '1.0.4402.50'
PACKAGE = f'microsoft.web.webview2.{VERSION}.nupkg'
SHA256 = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
ASSEMBLIES = ('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')
LOADER = 'WebView2Loader.dll'
WINDOW_FILES = ('PotionWindow.exe', *ASSEMBLIES, LOADER)


def sdk_bytes(root):
    """開発ソース同梱版を優先し、旧ビルドのキャッシュも同じ指紋で検証する。"""
    bundled = root / 'scripts/nuget' / PACKAGE
    cache = root / 'build/nuget' / PACKAGE
    path = bundled if bundled.is_file() else cache
    if not path.is_file():
        raise ValueError(f'WebView2 SDKがありません。開発ソースから {bundled} を復元してください。')
    with path.open('rb') as stream:
        data = stream.read(16 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError(f'WebView2 SDKのSHA-256が一致しません。{path} の取得元と版を確認してください。')
    print(f'WebView2 SDK {VERSION} を確認しました（{path.relative_to(root)}）。', flush=True)
    return data


def prepare_sdk(root, output):
    def lines(data):
        return [line.rstrip() for line in data.decode('utf-8-sig').splitlines()]

    with zipfile.ZipFile(io.BytesIO(sdk_bytes(root))) as package:
        for notice in ('LICENSE.txt', 'NOTICE.txt'):
            path = root / 'licenses' / ('WebView2-' + notice)
            if lines(path.read_bytes()) != lines(package.read(notice)):
                raise ValueError(f'{path.name} がWebView2 SDKの通知文と一致しません。')
        for name in ASSEMBLIES:
            (output / name).write_bytes(package.read('lib/net462/' + name))
        (output / LOADER).write_bytes(package.read('runtimes/win-x64/native/' + LOADER))


def build_webview(root=ROOT):
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    output = root / 'build/defaults/window'
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        stage = Path(folder)
        prepare_sdk(root, stage)
        subprocess.run([
            str(compiler), '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
            '/out:' + str(stage / 'PotionWindow.exe'), '/win32icon:' + str(root / 'assets/potion.ico'),
            '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
            *('/reference:' + str(stage / name) for name in ASSEMBLIES),
            str(root / 'scripts/PotionWindow.cs'), str(root / 'scripts/PotionFrame.cs'),
        ], cwd=root, check=True)
        for name in WINDOW_FILES:
            (stage / name).replace(output / name)
    return output


if __name__ == '__main__':
    print('WebView2ホストを作成しました。', build_webview() / 'PotionWindow.exe')
