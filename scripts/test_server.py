"""ブラウザ試験専用。認可情報は親テストのパイプだけへ渡す。"""

import json
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).absolute().parents[1]))
from potion.server import Server
from potion.storage import Store
from potion import export_dialog

with tempfile.TemporaryDirectory(prefix='potion-test-') as folder:
    store = Store(folder)
    store.acquire()
    server = Server(store)
    # OSのダイアログだけを置き換え、利用者の保存先には書き込まない。
    export_dialog.choose_export = lambda name: str(store.root / 'exports' / name)
    if '--external' in sys.argv:
        example = store.root / '引継ぎ.md'
        example.write_bytes('# 確認事項\r\n\r\n未処理\r\n'.encode('utf-8-sig'))
        server.open_external(example)
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    print(json.dumps({'url': server.origin + '/#' + server.token, 'root': folder}), flush=True)
    try:
        sys.stdin.readline()
    finally:
        server.shutdown()
        worker.join()
        server.server_close()
        store.close()
