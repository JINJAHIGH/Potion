"""外部文書とタブの対応を管理する。HTTPからファイルパスは受け取らない。"""

import base64
import csv
import io
import json
import os
import re
import threading
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

from .filesystem import ensure_directories, FileCheckError, read_file, write_file
from .importing import ImportFailure, MAX_IMPORT, convert_request
from .markdown import markdown, plain
from .recent import RecentFiles
from .storage import ConflictError, encode_page, fingerprint, validate, validate_payload

TEXT = {'.txt', '.log', '.xml', '.json', '.yaml', '.yml'}
MERMAID = {'.mmd', '.mermaid'}
TABLE = {'.csv': ',', '.tsv': '\t'}
HTML = {'.html', '.htm'}
MARKDOWN = {'.md', '.markdown'}
MAX_TEXT = 1024 * 1024


def read_original(path):
    # 事前検査と読込みを1回の要求にまとめ、VDIのPowerShell起動回数も抑える。
    try:
        return read_file(path, limit=MAX_IMPORT)
    except (FileCheckError, OSError):
        raise ImportFailure('元のファイルを確認できません。16MB以下の通常のファイルを選んでください。') from None


def decode(raw):
    if b'\x00' in raw or raw.startswith((b'%PDF-', b'PK\x03\x04')):
        raise ImportFailure('テキスト形式とファイルの内容が一致しません。')
    for encoding in ('utf-8-sig' if raw.startswith(b'\xef\xbb\xbf') else 'utf-8', 'cp932'):
        try:
            text = raw.decode(encoding)
            if text.encode(encoding) == raw:
                return text, encoding
        except UnicodeError:
            pass
    raise ImportFailure('元の文字コードを維持できません。UTF-8 または Shift_JIS を選んでください。')


def table_rows(text, delimiter):
    rows = []
    width = 0
    extra_lines = 0
    for row in csv.reader(io.StringIO(text, newline=''), delimiter=delimiter, strict=True):
        width = max(width, len(row))
        extra_lines += sum(cell.count('\n') for cell in row)
        # 空セルの補完後も、保存形式のノード数制限を超えないようにする。
        if width > 100 or (len(rows) + 1) * (1 + 3 * width) + 2 * extra_lines > 29000:
            raise csv.Error()
        rows.append(row)
    if not width:
        raise csv.Error()
    return [row + [''] * (width - len(row)) for row in rows]


def convert_local(name, raw):
    """元ファイルへの書き戻しを伴わない形式を、開き方によらず同じ内容に変換する。"""
    suffix = Path(name).suffix.lower()
    if suffix not in HTML and suffix not in TABLE and suffix not in TEXT:
        return convert_request({'mode': 'file', 'name': name, 'data': base64.b64encode(raw).decode()})
    text, _ = decode(raw)
    if len(text.encode()) > MAX_TEXT:
        raise ImportFailure('本文は1MB以下にしてください。')
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    fallback = {'name': Path(name).stem, 'kind': 'text', 'text': text}
    if suffix in TABLE:
        try:
            return {'name': Path(name).stem, 'kind': 'table', 'rows': table_rows(text, TABLE[suffix])}
        except csv.Error:
            return {**fallback, 'warning': '表に変換できないため、行ごとに文字として取り込みます。'}
    if suffix in HTML:
        try:
            result = convert_request({'mode': 'html', 'name': name, 'data': base64.b64encode(raw).decode()})
        except ImportFailure:
            return {**fallback, 'warning': '本文を抽出できないため、HTMLを文字として取り込みます。'}
        if re.search(r'<\s*(?:script|iframe|object|embed|img|video|audio)\b', text, re.I):
            result['warning'] = 'スクリプトや埋め込みコンテンツを実行せず、本文を取り込みます。'
        return result
    return fallback


def potion_file(raw):
    payload = json.loads(raw)
    if isinstance(payload, dict) and payload.get('format') == 'potion-locked':
        raise ImportFailure('保護されたページは保管庫のページ一覧から開いてください。')
    validate_payload(payload)
    return payload


@dataclass
class External:
    client: str
    name: str
    path: Path | None
    encoding: str
    newline: str
    kind: str
    has_title: bool
    trailing: bool
    original: bytes | None
    metadata: dict = field(default_factory=dict)
    key: str = field(default_factory=lambda: uuid4().hex)

    def serialize(self, document, assets):
        title, *blocks = document['content']
        if self.kind == 'markdown':
            if not self.has_title and plain(title) == Path(self.name).stem:
                document = {**document, 'content': blocks}
            text = markdown(document, assets, anchors=False).removesuffix('\n')
            if self.trailing:
                text += '\n'
        else:
            if plain(title) != Path(self.name).stem:
                raise ImportFailure('ファイル名は本文に含まれません。タイトルを元に戻すか、別ページに保護してください。')
            if any(b['type'] not in {'paragraph', 'codeBlock', 'rawBlock'} or
                   any(c['type'] not in {'text', 'hardBreak'} or c.get('marks')
                       for c in b.get('content', [])) for b in blocks):
                raise ImportFailure('元の形式では画像や書式を保存できません。別ページに保護してください。')
            text = '\n'.join(''.join('\n' if c['type'] == 'hardBreak' else c['text']
                                     for c in b.get('content', [])) for b in blocks)
        if len(text.encode()) > MAX_TEXT:
            raise ImportFailure('保存後も開けるように、本文は1MB以下にしてください。')
        try:
            return text.replace('\n', self.newline).encode(self.encoding)
        except UnicodeEncodeError:
            raise ImportFailure('元ファイルの文字コードで表せない文字があります。別ページに保護してください。') from None


class ExternalFiles:
    def __init__(self, root, author='この端末', local=None, *, shared_root=None):
        self.shared_root = shared_root
        self.recent = RecentFiles(root, local)
        self.pending_recent = {}
        self.pending_excel = {}
        self.backups = root / 'external-backups'
        self.author = author
        self.queue = deque()
        self.tabs = {}
        self.lock = threading.RLock()

    def enqueue(self, path):
        path = Path(path)
        if not path.is_absolute() or ':' in str(path)[len(path.drive):]:
            raise ValueError('ファイルのパスが不正です。')
        with self.lock:
            if len(self.queue) >= 100:
                raise ValueError('開くファイルが多すぎます。')
            self.queue.append(path)

    def open(self, body):
        if 'excelTicket' in body:
            ticket = body['excelTicket']
            with self.lock:
                pending = self.pending_recent.get(ticket)
                if not pending or pending[0] != body['client'] or ticket not in self.pending_excel:
                    raise ImportFailure('ファイルを開き直してください。')
                raw = self.pending_excel.pop(ticket)
            result = convert_request({'mode':'file', 'name':pending[2], 'data':base64.b64encode(raw).decode(),
                                      'sheets':body.get('sheets', [])})
            return {**result, 'ticket':ticket, 'filename':pending[2], 'converted':True}
        if 'recent' in body:
            path = self.recent.resolve(body['recent'])
        elif body.get('queued') is True:
            with self.lock:
                if not self.queue:
                    return {}
                path = self.queue.popleft()
            if isinstance(path, str):
                return {'code': path}
        else:
            path = None
            name = Path(body['name']).name
            raw = base64.b64decode(body['data'], validate=True)
        if path is not None:
            # 外部ファイルとしての上書きで共有ページのロックを迂回しない。
            if self.shared_root and Path(os.path.abspath(path)).is_relative_to(self.shared_root):
                raise ImportFailure('共有保管庫のファイルは「共有ページ」または起動リンクから開いてください。')
            name, raw = path.name, read_original(path)
        if not name or len(raw) > MAX_IMPORT:
            raise ImportFailure('16MB以下のファイルを選んでください。')
        selectable = body.get('chooseSheets') and name.lower().endswith(('.xlsx', '.xls', '.docx', '.pptx'))
        if selectable:
            result = convert_request({'mode':'choose', 'name':name, 'data':base64.b64encode(raw).decode()})
            if 'sheetNames' not in result:
                result['converted'] = True
        else:
            result = self.convert(body, path, name, raw)
        result['filename'] = name
        # 安全な読み込みを取り消したファイルを履歴に残さない。
        ticket = uuid4().hex
        with self.lock:
            if len(self.pending_recent) >= 128:
                expired = next(iter(self.pending_recent))
                self.pending_recent.pop(expired)
                self.pending_excel.pop(expired, None)
            if selectable and 'sheetNames' in result:
                if len(self.pending_excel) >= 4:
                    raise ImportFailure('先に取り込む範囲の選択を完了してください。')
                self.pending_excel[ticket] = raw
            self.pending_recent[ticket] = (body['client'], path, name, body.get('previous'))
        result['ticket'] = ticket
        return result

    def remember(self, body):
        with self.lock:
            ticket = body['ticket']
            pending = self.pending_recent.get(ticket)
            if not pending or pending[0] != body['client']:
                raise ImportFailure('履歴に追加できませんでした。')
            del self.pending_recent[ticket]
            self.pending_excel.pop(ticket, None)
        if body.get('cancel'):
            return {}
        return {'recentId': self.recent.remember(*pending[1:])}

    def convert(self, body, path, name, raw):
        suffix = Path(name).suffix.lower()
        if name.lower().endswith('.potion.json'):
            payload = potion_file(raw)
            tab = External(body['client'], name, path, 'utf-8', '\n', 'potion', True, False, raw,
                           payload.get('metadata', {}))
            return self.register(tab, payload)
        if suffix not in MARKDOWN | TEXT | MERMAID:
            result = convert_local(name, raw)
            return {**result, 'converted': True}
        text, encoding = decode(raw)
        if len(text.encode()) > MAX_TEXT:
            raise ImportFailure('本文は1MB以下にしてください。')
        newline = re.search(r'\r\n?|\n', text)
        text = text.replace('\r\n', '\n').replace('\r', '\n')
        kind = 'text'
        if suffix in MARKDOWN:
            kind = 'markdown'
        elif suffix in MERMAID:
            kind = 'mermaid'
        has_title = bool(re.match(r'^\s*#\s+', text))
        tab = External(body['client'], name, path, encoding, newline[0] if newline else '\n',
                       kind, has_title, text.endswith('\n'), raw)
        return self.register(tab, {'text': text})

    def register(self, tab, payload):
        with self.lock:
            if len(self.tabs) >= 128 or sum(len(t.original or b'') for t in self.tabs.values()) + len(tab.original) > 48 * MAX_TEXT:
                raise ImportFailure('開いている外部ファイルが多すぎます。タブを閉じてください。')
            self.tabs[tab.key] = tab
        return {**payload, 'id': tab.key, 'name': Path(tab.name).stem, 'filename': tab.name,
                'kind': tab.kind, 'revision': fingerprint(tab.original)}

    def close(self, client, key=None):
        with self.lock:
            if key is None:
                self.pending_recent = {k: v for k, v in self.pending_recent.items() if v[0] != client}
                self.pending_excel = {k: v for k,v in self.pending_excel.items() if k in self.pending_recent}
            for tab in list(self.tabs.values()):
                if tab.client == client and (key is None or key == tab.key):
                    del self.tabs[tab.key]

    def save(self, body):
        with self.lock:
            tab = self.tabs[body['id']]
            if tab.client != body['client']:
                raise ImportFailure('この画面からは保存できません。')
            validate(body['document'], body['assets'])
            result = {}
            if tab.kind == 'potion':
                raw, result['metadata'] = encode_page(body['document'], body['assets'], tab.metadata, self.author)
                if len(raw) > MAX_IMPORT:
                    raise ImportFailure('外部ファイルは16MB以下にしてください。')
                tab.metadata = result['metadata']
            else:
                raw = tab.serialize(body['document'], body['assets'])
            result['revision'] = fingerprint(raw)
            if tab.path is not None:
                previous = read_original(tab.path)
                if previous == raw:
                    return result
                if fingerprint(previous) != body['revision']:
                    raise ConflictError('元ファイルが外部で変更されました。上書きを中止しました。')
            # 初回の上書きに先立ち、開いた時点の原本を別名で保護する。
            if tab.original is not None:
                ensure_directories([self.backups])
                backup = self.backups / (tab.key + Path(tab.name).suffix + '.bak')
                write_file(backup, tab.original)
                tab.original = None
            if tab.path is None:
                # ドロップ先のハンドルを持つ画面だけが書き込める。画面が完了確認を担う。
                result['data'] = base64.b64encode(raw).decode()
            else:
                if read_original(tab.path) != previous:
                    raise ConflictError('保存中に元ファイルが変更されました。上書きを中止しました。')
                write_file(tab.path, raw)
                if read_original(tab.path) != raw:
                    raise ConflictError('保存結果が一致しません。元ファイルを確認してください。')
            return result
