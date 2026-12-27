"""共有ページの排他。ロックファイルの存在や更新時刻では所有者を決めない。"""

import msvcrt
import time
from uuid import uuid4

from .filesystem import inspect_path, inspect_paths


class SharedError(ValueError):
    """本文や保存先を含めずに画面へ返せる共有操作のエラー。"""


def _record(path):
    # 先頭の1バイトだけが排他対象。閲覧者は書込み権限を必要としない。
    # Windowsの別ハンドルで先頭を読めれば、残っている名前は過去の記録。
    with path.open('rb', buffering=0) as probe:
        try:
            probe.read(1)
            return None
        except PermissionError:
            probe.seek(1)
            return probe.read(1024)


def _check_file(info):
    if info['reparse'] or not info['file'] or not 1 <= info['length'] <= 1024:
        raise SharedError('編集ロックを確認できません。共有先をご確認ください。')


def editor_name(path):
    _check_file(inspect_path(path))
    record = _record(path)
    if record is None:
        return None
    return record[32:].decode('utf-8', errors='replace')[:160] or '他のユーザー'


def require_idle(paths):
    """フォルダの削除時はロックの属性をまとめて確認する。"""
    for path, info in zip(paths, inspect_paths(paths)):
        _check_file(info)
        if _record(path) is not None:
            raise SharedError('編集中のページがあります。編集終了後にもう一度お試しください。')


class SharedLock:
    """同一ページへの別ウィンドウ・別プロセスからの同時編集を防ぐ。"""

    def __init__(self, path, login, *, index=False):
        self.path = path
        self.record = (uuid4().hex + login).encode('utf-8')
        _check_file(inspect_path(path))
        self.handle = path.open('r+b', buffering=0)
        try:
            # 一覧だけは複数ページのタイトル変更などが重なった場合に少し待つ。
            for delay in (0.1, 0.2, 0.4, 0.8, 1, 1, 1, 1, 1, 1, 0):
                try:
                    msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if not index:
                        owner = editor_name(path) or '他のユーザー'
                        raise SharedError(f'{owner} さんが編集中です。編集終了後にお試しください。') from None
                    if not delay:
                        raise SharedError('一覧を更新中です。少し待ってから再試行してください。') from None
                    time.sleep(delay)
            self.handle.seek(1)
            self.handle.write(self.record)
            self.handle.truncate()
            self.verify()
        except BaseException:
            self.close()
            raise

    def verify(self):
        # 通信断・再接続時は以前のハンドルに加えて、現在のパスから見える
        # OS排他と取得ごとに異なる識別子を照合する。自動で取り直さない。
        if not self.handle.closed:
            self.handle.seek(0)
            if self.handle.read(1024)[1:] == self.record and _record(self.path) == self.record:
                return
        raise SharedError('編集ロックが失われました。共有先には書き込まず、別ページに保護してください。')

    def close(self):
        # ファイルを消すと後続のロックと競合するため、ハンドルだけを閉じる。
        self.handle.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()
