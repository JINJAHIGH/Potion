"""図の書き出し。保存先はWindowsで選び、画面には使い切りの受付番号だけを渡す。"""

import secrets
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from . import export_dialog
from .filesystem import inspect_path, read_file
from .storage import MAX_DOCUMENT, ConflictError, fingerprint, image_info

FORMATS = {'.mmd': 'mermaid', '.mermaid': 'mermaid', '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg'}


class DiagramExportError(ValueError):
    pass


def revision(path):
    info = inspect_path(path)
    if not info['exists']:
        return None
    if info['reparse'] or not info['file'] or info['length'] > MAX_DOCUMENT * 2:
        raise DiagramExportError('このファイルは上書きできません。別の名前を選んでください。')
    return fingerprint(read_file(path))


def export_bytes(kind, value):
    if kind == 'mermaid':
        if not isinstance(value, str) or not value.strip() or len(value) > 60000 or '\0' in value:
            raise DiagramExportError('図のコードを1〜60,000文字で入力してください。')
        return value.encode('utf-8')
    if not isinstance(value, str) or not value.startswith(f'data:image/{kind};base64,'):
        raise DiagramExportError('画像と書き出し先の形式が一致しません。')
    try:
        data, size = image_info(value)
    except ValueError as exc:
        raise DiagramExportError('画像を読み取れません。8MB・1600万画素以下の図にしてください。') from exc
    if max(size) > 8192:
        raise DiagramExportError('画像の縦横はそれぞれ8192ピクセル以下にしてください。')
    return data


@dataclass(frozen=True)
class Destination:
    ticket: str
    path: Path
    previous: str | None
    expires: float


class DiagramExports:
    def __init__(self, store):
        self.store = store
        self.pending = {}
        self.lock = threading.Lock()
        self.write_lock = threading.Lock()

    def forget(self, client):
        with self.lock:
            self.pending.pop(client, None)

    def choose(self, client):
        self.forget(client)
        try:
            selected = export_dialog.choose_diagram()
        except ValueError as exc:
            raise DiagramExportError(str(exc)) from exc
        if not selected:
            return {'cancelled': True}
        path = Path(selected)
        kind = FORMATS.get(path.suffix.lower())
        if not kind or not path.is_absolute() or ':' in str(path)[len(path.drive):]:
            raise DiagramExportError('保存先とファイル形式を確認してください。')
        target = Destination(secrets.token_urlsafe(24), path, revision(path), time.monotonic() + 180)
        with self.lock:
            self.pending[client] = target
        return {'ticket': target.ticket, 'format': kind}

    def dispatch(self, body):
        client, action = body['client'], body['action']
        if action == 'choose':
            return self.choose(client)
        with self.lock:
            target = self.pending.get(client)
            if target is None or body.get('ticket') != target.ticket:
                raise DiagramExportError('書き出し先を選び直してください。')
            del self.pending[client]
        if action == 'cancel':
            return {'cancelled': True}
        if action != 'save' or time.monotonic() > target.expires:
            raise DiagramExportError('書き出し先を選び直してください。')
        data = export_bytes(FORMATS[target.path.suffix.lower()], body.get('data'))
        # 図同士の書き込みを直列化する。共有先の応答待ちで本文の保存を止めない。
        with self.write_lock:
            if revision(target.path) != target.previous:
                raise ConflictError('選択後にファイルが変更されました。上書きを中止しました。')
            return self.store.write_export(target.path, data)
