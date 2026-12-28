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


def window_geometry(bars, reset=False):
    """隔離Edgeの試験専用。アプリ画面とOSが認識している領域を照合する。"""
    import ctypes as ct
    from ctypes import wintypes
    from potion.window_bar import bounds

    with bars.lock, bars._pixels():
        if len(bars.frames) != 1:
            return {}
        frame, = bars.frames.values()
        if not bars._owned(frame):
            return {}
        if reset:
            # 復元時にブラウザが領域を作り直した場合を、この試験画面だけで再現する。
            if not bars.user.SetWindowRgn(frame.hwnd, None, True):
                raise RuntimeError('試験画面の表示領域を初期化できません。')
        box = wintypes.RECT()
        kind = bars.user.GetWindowRgnBox(frame.hwnd, ct.byref(box))
        enabled = bars.user.IsWindowEnabled
        enabled.argtypes, enabled.restype = [wintypes.HWND], wintypes.BOOL
        geometry = bars._view(frame.hwnd)
        hit = None
        if geometry and kind:
            # 試験ウィンドウがほかのアプリに覆われていても、その表示領域だけを検査する。
            copy_region = bars.user.GetWindowRgn
            copy_region.argtypes, copy_region.restype = [wintypes.HWND, wintypes.HANDLE], ct.c_int
            inside = bars.gdi.PtInRegion
            inside.argtypes, inside.restype = [wintypes.HANDLE, ct.c_int, ct.c_int], wintypes.BOOL
            window, view = geometry
            x, y = (view[0]+view[2])//2-window[0], view[1]-window[1]
            area = bars.gdi.CreateRectRgn(0, 0, 0, 0)
            try:
                if copy_region(frame.hwnd, area):
                    hit = [bool(inside(area, x, row)) for row in (y-1, y, y+1)]
            finally:
                bars.gdi.DeleteObject(area)
        return {'region': bounds(box), 'kind': kind, 'inset': frame.inset,
                'enabled': bool(enabled(frame.hwnd)),
                'bounds': geometry, 'hit': hit, 'maximized': bool(frame.fitted)}


def opening_targets(server):
    """最初の1件は起動時、残りはテスト側から指示された時点でキューへ入れる。"""
    from potion.storage import blank

    folder = server.store.root
    startup, file = folder / '起動時.md', folder / '追加分.md'
    startup.write_text('# 起動時の文書\n\n本文\n', encoding='utf-8')
    file.write_text('# 常駐中の文書\n\n追記\n', encoding='utf-8')
    team = server.shared.dispatch({'client': 'setup', 'action': 'create', 'name': '試験チーム'})
    document = blank()
    document['content'][0]['content'] = [{'type': 'text', 'text': 'リンク先のページ'}]
    tree = server.shared.dispatch({'client': 'setup', 'action': 'create-page',
                                   'workspace': team['id'], 'document': document})
    server.open_external(startup)
    return {'file': file, 'link': 'potion://open/' + tree['nodes'][0]['code']}


def run(folder):
    store = Store(folder)
    store.acquire()
    server = Server(store, local=folder)
    if '--intro' in sys.argv:
        tabs = [store.create()['id'] for _ in range(2)]
        server.preferences.update({'tabs': tabs, 'activeTab': tabs[1]})
    if '--window' in sys.argv:
        from potion.app import find_edge
        from potion.window_bar import WindowBars
        server.window_bars = WindowBars(find_edge())
    # OSのダイアログだけを置き換え、利用者の保存先には書き込まない。
    export_dialog.choose_export = lambda name: str(store.root / 'exports' / name)
    # 書き出し完了時に、試験用のフォルダを利用者のデスクトップに表示しない。
    store.open_export = lambda export_id, target: {'ok': True}
    if '--diagram-exports' in sys.argv:
        # OSのダイアログのみを固定の選択結果に置き換え、画像変換と保存は本番経路を通す。
        names = iter((None, '受付.mmd', '判定.png', '集計.jpeg', '大規模.png', '失敗.png'))
        def choose_diagram():
            name = next(names, None)
            return str(store.root / 'exports' / name) if name else None
        export_dialog.choose_diagram = choose_diagram
    if '--external' in sys.argv and not (store.root / '引継ぎ.md').exists():
        example = store.root / '引継ぎ.md'
        example.write_bytes('# 確認事項\r\n\r\n未処理\r\n'.encode('utf-8-sig'))
        server.open_external(example)
    if '--readme' in sys.argv:
        example = store.root / 'README.md'
        example.write_text("""# **引継ぎ**

#### 今週

- [x] 集計
- [ ] 確認

---

|項目|値|
|---|---|
|担当|A|

[手順](./docs/guide.md) と ![構成](https://example.invalid/test.png)

<script>window.badImport=true</script>

[外部資料](https://example.invalid/help)

~~~python
print('test')
~~~

追記欄
""", encoding='utf-8')
        # 1回目は取り消し、同じ文書の2回目は安全な読み込みを選ぶ。
        server.open_external(example)
        server.open_external(example)
    targets = opening_targets(server) if '--opening' in sys.argv else {}
    worker = threading.Thread(target=server.serve_forever)
    worker.start()
    print(json.dumps({'url': server.origin + '/#' + server.token, 'root': folder}), flush=True)
    try:
        while True:
            command = sys.stdin.readline().strip()
            if command in ('geometry', 'reset-region') and server.window_bars:
                print(json.dumps(window_geometry(server.window_bars, command == 'reset-region')), flush=True)
                continue
            if command not in targets:
                return command == 'restart'
            server.open_external(targets[command])
    finally:
        server.shutdown()
        worker.join()
        server.server_close()
        store.close()


def run_shared(folder):
    """同じ一時共有先を使う2人を別の保管庫・サーバー・認可情報で試す。"""
    from contextlib import ExitStack
    from unittest.mock import patch
    from potion.shared import Shared

    urls = {}
    with ExitStack() as cleanup:
        if '--simulate-nas' in sys.argv:
            # 一時ディレクトリ内で共有用の読み書きだけを選ぶ。実NASには接続しない。
            cleanup.enter_context(patch('potion.filesystem.is_shared', return_value=True))
        for login in ('user1', 'user2'):
            home = Path(folder) / login
            store = Store(home, login)
            store.acquire()
            cleanup.callback(store.close)
            server = Server(store, local=home)
            cleanup.callback(server.server_close)
            server.shared = Shared(store, root=Path(folder) / '共有保管庫', login=login)
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            cleanup.callback(worker.join)
            cleanup.callback(server.shutdown)
            urls[login] = server.origin + '/#' + server.token
        print(json.dumps(urls), flush=True)
        sys.stdin.readline()


with tempfile.TemporaryDirectory(prefix='potion-test-') as folder:
    if '--shared' in sys.argv:
        run_shared(folder)
    elif '--intro' in sys.argv and '--simulate-nas' in sys.argv:
        from unittest.mock import patch
        with patch('potion.filesystem.is_shared', return_value=True):
            run(folder)
    elif '--opening' in sys.argv:
        # 個人保管庫と、その隣の共有保管庫を同じ一時領域で破棄する。
        run(str(Path(folder) / 'user1'))
    elif run(folder):
        # 保管庫だけを残し、サーバーとストアを作り直して保存後の復元を調べる。
        run(folder)
