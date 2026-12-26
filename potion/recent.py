"""外部ファイルのパスは端末内に置き、保管庫の履歴とはIDだけで結び付ける。"""

import json
import re
import threading
from pathlib import Path
from uuid import uuid4

from .filesystem import ensure_directories, inspect_path, read_file, write_file
from .importing import ImportFailure
from .storage import fingerprint


class RecentFiles:
    def __init__(self, root, local=None):
        vault = fingerprint(str(Path(root).absolute()).casefold().encode())
        self.path = Path(local) / 'recent' / (vault + '.json') if local else None
        self.lock = threading.RLock()
        self.entries = None

    def load(self):
        if self.entries is not None:
            return
        entries = {}
        if self.path and inspect_path(self.path)['exists']:
            entries = json.loads(read_file(self.path))
            if not isinstance(entries, dict) or len(entries) > 50:
                raise ValueError('外部ファイルの履歴が不正です。')
            for key, value in entries.items():
                if not re.fullmatch(r'file:[a-f0-9]{32}', key) or not isinstance(value, str):
                    raise ValueError('外部ファイルの履歴が不正です。')
                path = Path(value)
                if not path.name or (not path.is_absolute() and value != path.name) or ':' in value[len(path.drive):]:
                    raise ValueError('外部ファイルの履歴が不正です。')
        self.entries = entries

    def items(self):
        with self.lock:
            self.load()
            return {key: {'filename': Path(value).name, 'dropped': not Path(value).is_absolute()}
                    for key, value in self.entries.items()}

    def resolve(self, key):
        with self.lock:
            self.load()
            path = Path(self.entries.get(key, ''))
            if not path.is_absolute():
                raise ImportFailure('この履歴から開けません。ファイルを選び直してください。')
            return path

    def remember(self, path, name, previous=None):
        # ブラウザーから受け取った名前をローカルのパスとして扱わない。
        if not path and (Path(name).name != name or ':' in name or name in ('.', '..')):
            raise ImportFailure('ファイル名が不正です。')
        with self.lock:
            self.load()
            value = str(path) if path else name
            key = next((k for k, v in self.entries.items() if path and Path(v) == path), None)
            if not path and self.entries.get(previous) == name:
                key = previous
            key = key or 'file:' + uuid4().hex
            updated = {key: value}
            updated.update((k, v) for k, v in self.entries.items() if k != key)
            updated = dict(list(updated.items())[:50])
            if self.path and list(updated.items()) != list(self.entries.items()):
                ensure_directories([self.path.parent])
                write_file(self.path, json.dumps(updated, ensure_ascii=False).encode())
            self.entries = updated
            return key
