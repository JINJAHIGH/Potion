"""固定版のWebView2 SDKで、Windows x64用の表示ホストを作成する。"""
import hashlib
import io
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).absolute().parents[1]
VERSION = '1.0.4402.50'
PACKAGE = f'microsoft.web.webview2.{VERSION}.nupkg'
URL = f'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{VERSION}/{PACKAGE}'
SHA256 = 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
ASSEMBLIES = ('Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll')
LOADER = 'WebView2Loader.dll'
WINDOW_FILES = ('PotionWindow.exe', *ASSEMBLIES, LOADER)


def sdk_bytes(root):
    """NuGetからの初回取得と、オフラインでの再利用のどちらも同じ指紋で検証する。"""
    cache = root / 'build/nuget' / PACKAGE
    cached = cache.is_file()
    if cached:
        with cache.open('rb') as stream:
            data = stream.read(16 * 1024 * 1024)
    else:
        print(f'NuGetからWebView2 SDK {VERSION} を取得しています。', flush=True)
        try:
            with urllib.request.urlopen(URL, timeout=60) as response:
                data = response.read(16 * 1024 * 1024)
        except OSError as exc:
            raise ValueError(f'WebView2 SDKを取得できません。オフラインの場合は {URL} を {cache} に配置してください。') from exc
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError(f'WebView2 SDKのSHA-256が一致しません。{cache} の取得元と版を確認してください。')
    if not cached:
        cache.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=cache.parent) as folder:
            download = Path(folder) / PACKAGE
            download.write_bytes(data)
            download.replace(cache)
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
