"""共有ページの直前10版。履歴一覧は本文・画像を開かずに表示する。"""

import json
import re

from .filesystem import inspect_path, read_file, remove_file
from .shared_lock import SharedError
from .storage import atomic_write, fingerprint, title_of

LIMIT = 10


class History:
    def __init__(self, folder, key):
        self.folder = folder / 'history'
        self.key = key
        self.path = self.folder / (key + '.json')

    def _path(self, version):
        if not isinstance(version, str) or not re.fullmatch('[0-9a-f]{64}', version):
            raise SharedError('履歴の指定が正しくありません。')
        return self.folder / (self.key + '.' + version + '.potion.json')

    def versions(self):
        info = inspect_path(self.path)
        if not info['exists']:
            return []
        if info['reparse'] or not info['file'] or info['length'] > 65536:
            raise SharedError('履歴一覧を開けません。')
        data = json.loads(read_file(self.path))
        if (not isinstance(data, dict) or set(data) != {'format', 'versions'} or data['format'] != 1
                or not isinstance(data['versions'], list) or len(data['versions']) > LIMIT):
            raise SharedError('未対応の履歴形式です。元の履歴を残しています。')
        for entry in data['versions']:
            if (not isinstance(entry, dict) or set(entry) != {'version', 'updatedBy', 'updatedAt', 'title'}
                    or any(not isinstance(value, str) or len(value) > 200 for value in entry.values())):
                raise SharedError('履歴の形式が正しくありません。')
            self._path(entry['version'])
        return data['versions']

    def get(self, version):
        if not any(item['version'] == version for item in self.versions()):
            raise SharedError('履歴が見つかりません。履歴一覧を更新してください。')
        raw = read_file(self._path(version))
        if fingerprint(raw) != version:
            raise SharedError('履歴の内容が変わっています。復元を中止しました。')
        return raw

    def backup(self, raw, page):
        """同じ版の再試行では重複を作らない。未知の履歴を上書きしない。"""
        version = fingerprint(raw)
        path = self._path(version)
        entries = self.versions()
        if inspect_path(path)['exists']:
            if read_file(path) != raw:
                raise SharedError('既存の履歴と一致しないため保存を中止しました。')
            if entries and entries[0]['version'] == version:
                return
        else:
            atomic_write(path, raw)
        metadata = page.get('metadata', {})
        record = {'version': version, 'title': title_of(page['document']),
                  'updatedBy': metadata.get('updatedBy', ''), 'updatedAt': metadata.get('updatedAt', '')}
        entries = [record] + [item for item in entries if item['version'] != version]
        data = {'format': 1, 'versions': entries[:LIMIT]}
        atomic_write(self.path, json.dumps(data, ensure_ascii=False).encode('utf-8'))
        for old in entries[LIMIT:]:
            # 自分で保存した内容と一致しない場合は外部変更として残す。
            previous = self._path(old['version'])
            if fingerprint(read_file(previous)) == old['version']:
                remove_file(previous)
