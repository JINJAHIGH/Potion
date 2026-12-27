"""個人の保管庫内に保存するページテンプレート。一覧では本文や画像を読まない。"""
import json
import re
import uuid

from .filesystem import FileCheckError, ensure_directories, inspect_path, read_file, remove_file
from .protection import PasswordRequired
from .storage import MAX_DOCUMENT, ConflictError, atomic_write, fingerprint, validate


class TemplateError(ValueError):
    pass


def check_name(name):
    if (not isinstance(name, str) or not 1 <= len(name) <= 80 or name.strip() != name
            or any(not c.isprintable() and c not in '　\u200d' for c in name)):
        raise TemplateError('テンプレート名を1〜80文字で入力してください。')
    return name


def check_images(node):
    if node['type'] == 'image' and node['attrs'].get('reference'):
        raise TemplateError('参照先のある画像を埋め込み画像に変更してから保存してください。')
    for child in node.get('content', []):
        check_images(child)


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


class Templates:
    def __init__(self, store):
        self.store = store
        self.folder = store.root / 'templates'
        self.index = self.folder / 'index.json'

    def _index_bytes(self):
        info = inspect_path(self.index)
        if not info['exists']:
            return None
        if info['reparse'] or not info['file']:
            raise TemplateError('テンプレート一覧を開けません。')
        return read_file(self.index, 512 * 1024)

    def _load(self, raw):
        if raw is None:
            return {}
        value = json.loads(raw)
        if (not isinstance(value, dict) or set(value) != {'version', 'items'}
                or value['version'] != 1 or not isinstance(value['items'], dict)
                or len(value['items']) > 500):
            raise TemplateError('未知のテンプレート一覧です。元のファイルを残しています。')
        for key, item in value['items'].items():
            if (not re.fullmatch('[0-9a-f]{32}', key) or not isinstance(item, dict)
                    or set(item) != {'name', 'hash'} or not re.fullmatch('[0-9a-f]{64}', item['hash'])):
                raise TemplateError('テンプレート一覧に不明な情報があります。')
            check_name(item['name'])
        return value['items']

    def _write(self, items, previous):
        if self._index_bytes() != previous:
            raise ConflictError('テンプレート一覧が変更されました。もう一度開いてください。')
        raw = encode({'version': 1, 'items': items})
        atomic_write(self.index, raw)
        return raw

    def _read(self, path, item):
        raw = read_file(path, MAX_DOCUMENT)
        if fingerprint(raw) != item['hash']:
            raise ConflictError('テンプレートが外部で変更されました。元のファイルを残しています。')
        value = json.loads(raw)
        if (not isinstance(value, dict) or set(value) != {'version', 'document', 'assets'}
                or value['version'] != 1):
            raise TemplateError('未知のテンプレートです。元のファイルを残しています。')
        validate(value['document'], value['assets'])
        check_images(value['document'])
        return {'document': value['document'], 'assets': value['assets']}

    def _save(self, body, items, raw, name):
        if len(items) >= 500:
            raise TemplateError('テンプレートは500件まで登録できます。')
        # 画面が保存を確認した版からだけ複製する。解除中でも保護ページは複製しない。
        try:
            page = self.store.read(body['page'], skip_protected=True)
        except PasswordRequired:
            raise TemplateError('保護されたページはテンプレートにできません。') from None
        if body.get('revision') != page['revision']:
            raise ConflictError('元のページが変更されました。保存状態を確認してください。')
        check_images(page['document'])
        data = encode({'version': 1, 'document': page['document'], 'assets': page['assets']})
        if len(data) > MAX_DOCUMENT:
            raise TemplateError('テンプレートのサイズが大きすぎます。画像を減らしてください。')
        key = uuid.uuid4().hex
        path = self.folder / (key + '.json')
        if inspect_path(path)['exists']:
            raise ConflictError('テンプレートを追加できません。もう一度お試しください。')
        atomic_write(path, data)
        items[key] = {'name': name, 'hash': fingerprint(data)}
        try:
            self._write(items, raw)
        except (OSError, ValueError):
            # 書込み応答を失った場合を考慮し、一覧が変更前のままなら今回の本文だけを回収する。
            if self._index_bytes() == raw and read_file(path, MAX_DOCUMENT) == data:
                remove_file(path)
            raise
        return {'id': key}

    def dispatch(self, body):
        action = body.get('action')
        with self.store.lock:
            ensure_directories([self.folder])
            raw = self._index_bytes()
            items = self._load(raw)
            revision = fingerprint(raw or b'')
            if action == 'list':
                return {'items': [{'id': k, 'name': v['name']} for k, v in items.items()],
                        'revision': revision}
            key = body.get('id')
            if action in ('save', 'rename'):
                name = check_name(body.get('name'))
                if any((action == 'save' or k != key) and v['name'].casefold() == name.casefold()
                       for k, v in items.items()):
                    raise TemplateError('同じ名前のテンプレートがあります。別の名前を指定してください。')
                if action == 'save':
                    return self._save(body, items, raw, name)
            if action not in ('read', 'rename', 'delete') or key not in items:
                raise TemplateError('テンプレートが見つかりません。もう一度開いてください。')
            if body.get('revision') != revision:
                raise ConflictError('テンプレート一覧が変更されました。もう一度開いてください。')
            path = self.folder / (key + '.json')
            item = items[key]
            snapshot = self._read(path, item)
            if action == 'read':
                return snapshot
            if action == 'rename':
                items[key]['name'] = name
            else:
                del items[key]
            updated = self._write(items, raw)
            if action == 'delete':
                try:
                    if fingerprint(read_file(path, MAX_DOCUMENT)) != item['hash']:
                        raise ConflictError('変更されたテンプレートの削除を中止しました。')
                    remove_file(path)
                except (OSError, ConflictError, FileCheckError):
                    if inspect_path(path)['exists'] and self._index_bytes() == updated:
                        atomic_write(self.index, raw)
                    raise
            return {'revision': fingerprint(updated)}
