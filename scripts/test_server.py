"""ブラウザ試験専用。認可情報は親テストのパイプだけへ渡す。"""

import json
import sys
import tempfile
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).absolute().parents[1]))
from potion.server import Server
from potion.storage import Store

with tempfile.TemporaryDirectory(prefix='potion-test-') as folder:
    store = Store(folder)
    store.acquire()
    server = Server(store)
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
