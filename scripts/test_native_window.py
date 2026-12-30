"""隔離した保管庫、プロファイル、WebView2の実画面でタブと保存を検証する。"""
import base64
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.build_webview import ASSEMBLIES, prepare_sdk
from potion.server import Server
from potion.storage import Store


def compile_test(folder):
    prepare_sdk(ROOT, folder)
    target = folder / 'TestPotionWindow.exe'
    compiler = Path(os.environ['SystemRoot']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    subprocess.run([
        str(compiler), '/nologo', '/target:exe', '/main:TestPotionWindow', '/platform:x64', '/codepage:65001',
        '/out:' + str(target), '/win32icon:' + str(ROOT / 'assets/potion.ico'),
        '/resource:' + str(ROOT / 'assets/potion.ico') + ',app.ico',
        '/resource:' + str(ROOT / 'potion/web/potion.png') + ',potion.png',
        '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
        *('/reference:' + str(folder / name) for name in ASSEMBLIES),
        *(str(ROOT / 'scripts' / name) for name in
          ('PotionFrame.cs', 'PotionIntro.cs', 'PotionWindow.cs', 'TestPotionWindow.cs')),
    ], cwd=ROOT, check=True)
    return target


def run(folder):
    exe = compile_test(folder)
    home = folder / 'vault'
    store = Store(home)
    store.acquire()
    server = Server(store, local=folder)
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    try:
        profile = base64.b64encode(str(folder / 'profile').encode('utf-8'))
        launch = (server.origin + '/#' + server.token + '\n').encode('ascii') + profile + b'\n'
        # トークンをプロセス引数やエラー出力に含めない。
        result = subprocess.run([str(exe)], input=launch, stderr=subprocess.DEVNULL, timeout=130,
                                creationflags=subprocess.CREATE_NO_WINDOW, stdout=subprocess.PIPE)
        print(result.stdout.decode('ascii', errors='replace').replace('\r\n', '\n'), end='')
        if result.returncode:
            raise RuntimeError(f'WebView2実画面の試験に失敗しました。終了コード {result.returncode}')
    finally:
        server.shutdown()
        worker.join()
        server.server_close()
        store.close()
    # 画面表示とは別に、サーバーと保管庫を閉じてから正本を読み直す。
    restored = Store(home)
    try:
        restored.acquire()
        pages = [restored.read(item['id'])['document'] for item in restored.names()]
        bodies = [page['content'][1]['content'][0]['text'] for page in pages]
        if sorted(bodies) != [f'本文{n}' for n in range(1, 6)]:
            raise RuntimeError('再度開いた保管庫の本文が一致しません。')
    finally:
        restored.close()
    print('PASS persisted all five pages after reopening the vault')


def main():
    directory = tempfile.TemporaryDirectory(prefix='potion-native-window-')
    try:
        run(Path(directory.name))
    finally:
        # WebView2プロセスの終了直後は一時プロファイルのロックが残る場合がある。
        for attempt in range(30):
            try:
                directory.cleanup()
                break
            except OSError:
                if attempt == 29:
                    raise
                time.sleep(0.2)


if __name__ == '__main__':
    main()
