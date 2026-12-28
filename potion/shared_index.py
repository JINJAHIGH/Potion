"""共有先の軽量な一覧と、個人保管庫に置く参加先一覧。"""

import json
import re
from datetime import datetime, timezone

from .filesystem import inspect_path, read_file
from .shared_lock import SharedError
from .storage import atomic_write, ConflictError, fingerprint


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch('[0-9a-f]{32}', value):
        raise SharedError('共有先の指定が正しくありません。')
    return value


def parse_code(value):
    if not isinstance(value, str):
        raise SharedError('共有コードをご確認ください。')
    match = re.fullmatch('pot-([0-9a-f]{32})(?:-([0-9a-f]{32}))?', value.strip().lower())
    if not match:
        raise SharedError('共有コードをご確認ください。')
    return match.groups()


def name(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 120 or any(ord(c) < 32 for c in value):
        raise SharedError('名前は1～120文字で入力してください。')
    return value.strip()


def login_id(value):
    if (not isinstance(value, str) or not 1 <= len(value.strip()) <= 160
            or not value.isprintable() or '/' in value or '\\' in value):
        raise SharedError('WindowsのログインIDをご確認ください。')
    return value.strip()


def _check(value):
    if not value:
        raise SharedError('未対応の共有一覧です。元のファイルを残しています。')


def _entries(items, limit):
    _check(isinstance(items, list) and len(items) <= limit and all(isinstance(i, dict) for i in items))
    return items


def _encode(value):
    raw = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(raw) > 4_000_000:
        raise SharedError('共有一覧の容量を超えています。')
    return raw


class Bookmarks:
    """起動時に共有先を開かずに、参加済みの名前とIDだけを返す。"""

    def __init__(self, store):
        self.path = store.root / 'shared.json'
        self.lock = store.lock

    def read(self):
        info = inspect_path(self.path)
        if not info['exists']:
            return []
        _check(info['file'] and not info['reparse'] and info['length'] <= 2_000_000)
        data = json.loads(read_file(self.path))
        _check(isinstance(data, dict) and set(data) == {'version', 'workspaces'} and data['version'] == 1)
        for item in _entries(data['workspaces'], 500):
            _check(set(item) == {'id', 'name'})
            identifier(item['id'])
            name(item['name'])
        return data['workspaces']

    def remember(self, workspace):
        with self.lock:
            previous = self.read()
            items = [item for item in previous if item['id'] != workspace['id']]
            items.append({'id': workspace['id'], 'name': workspace['name']})
            if len(items) > 500:
                raise SharedError('参加できるワークスペースは500件までです。')
            if previous != items:
                atomic_write(self.path, _encode({'version': 1, 'workspaces': items}))


class Seen:
    """既読の版は個人側にだけ記録。既読の再表示では書き込まない。"""

    def __init__(self, store):
        self.store = store
        self.cache = {}
        self.unavailable = set()

    def _path(self, workspace):
        return self.store.root / ('shared-seen-' + identifier(workspace) + '.json')

    def read(self, workspace):
        with self.store.lock:
            if workspace not in self.cache:
                try:
                    path = self._path(workspace)
                    info = inspect_path(path)
                    items = {}
                    if info['exists']:
                        _check(info['file'] and not info['reparse'] and info['length'] <= 2_000_000)
                        data = json.loads(read_file(path))
                        _check(set(data) == {'version', 'seen'} and data['version'] == 1)
                        _check(isinstance(data['seen'], dict) and len(data['seen']) <= 10000)
                        for key, value in data['seen'].items():
                            identifier(key)
                            _check(re.fullmatch('[0-9a-f]{64}', value))
                        items = data['seen']
                except (OSError, ValueError, KeyError, TypeError, RecursionError):
                    # 未知の個人設定を上書きしない。既読記録の障害で本文の利用は止めない。
                    self.unavailable.add(workspace)
                    items = {}
                self.cache[workspace] = items
            return self.cache[workspace]

    def mark(self, workspace, key, revision):
        with self.store.lock:
            items = self.read(workspace)
            if items.get(key) == revision:
                return
            items[key] = revision
            if workspace not in self.unavailable:
                try:
                    atomic_write(self._path(workspace), _encode({'version': 1, 'seen': items}))
                except (OSError, ValueError):
                    self.unavailable.add(workspace)


def _members(items, *, workspace=False):
    logins = set()
    owners = 0
    for member in _entries(items, 1000):
        _check(set(member) == {'login', 'role'} and member['role'] in ('owner', 'editor', 'viewer', 'remove'))
        login = login_id(member['login']).casefold()
        _check(login not in logins and member['login'] == member['login'].strip())
        logins.add(login)
        owners += member['role'] == 'owner'
    _check(owners == int(workspace))


def _nodes(items, seen, *, deleted=False):
    # 親の後に子を登録する。循環・重複や存在しない親を受け付けない。
    folders = {None: 0}
    for i, item in enumerate(_entries(items, 5000)):
        _check(item.get('kind') in ('page', 'folder'))
        folder = item['kind'] == 'folder'
        fields = {'id', 'parent', 'kind', 'name', 'members'}
        _check(set(item) == (fields if folder else fields | {'icon', 'revision'}))
        _check(identifier(item['id']) not in seen and item['parent'] in folders)
        if deleted:
            _check((i == 0) == (item['parent'] is None))
        seen.add(item['id'])
        _members(item['members'])
        if folder:
            name(item['name'])
            depth = folders[item['parent']] + 1
            if depth > 16:
                raise SharedError('共有フォルダは16階層までです。')
            folders[item['id']] = depth
        else:
            _check(isinstance(item['name'], str) and len(item['name']) <= 200)
            _check(isinstance(item['icon'], str) and len(item['icon']) <= 64)
            _check(re.fullmatch('[0-9a-f]{64}', item['revision']))


def validate_index(value, workspace_id):
    fields = {'version', 'id', 'name', 'members', 'nodes', 'trash', 'defaultRole'}
    _check(isinstance(value, dict) and set(value) == fields and value['defaultRole'] in ('viewer', 'remove'))
    _check(value['version'] == 1 and value['id'] == workspace_id)
    name(value['name'])
    _members(value['members'], workspace=True)
    seen = set()
    _nodes(value['nodes'], seen)
    for entry in _entries(value['trash'], 5000):
        _check(set(entry) == {'parent', 'restricted', 'deletedAt', 'nodes'})
        if entry['parent'] is not None:
            identifier(entry['parent'])
        _check(isinstance(entry['restricted'], bool) and isinstance(entry['deletedAt'], str))
        _nodes(entry['nodes'], seen, deleted=True)
        _check(entry['nodes'])
    _check(len(seen) <= 10000)


class Index:
    """メンバーとページ見出しをひとつのファイルで管理する。本文は開かない。"""

    def __init__(self, folder, login, *, create=None):
        self.path = folder / 'workspace.json'
        self.login = login
        self.raw = None
        if create is not None:
            self.value = {'version': 1, 'id': folder.name, 'name': name(create), 'nodes': [],
                          'defaultRole': 'viewer', 'trash': [], 'members': [{'login': login, 'role': 'owner'}]}
        else:
            self.raw = read_file(self.path)
            _check(len(self.raw) <= 4_000_000)
            self.value = json.loads(self.raw)
        validate_index(self.value, folder.name)
        self.role = self._role(self.value, self.value['defaultRole'])
        if self.role == 'remove':
            raise SharedError('このワークスペースへのアクセス権がありません。')
        self.lookup = {item['id']: item for item in self.value['nodes']}
        self.roles = {None: self.role}
        for item in self.value['nodes']:
            self.roles[item['id']] = self._role(item, self.roles[item['parent']])

    def _role(self, item, inherited):
        # 管理者は常に全体を管理できる。上位のアクセス禁止は子で解除しない。
        if inherited in ('owner', 'remove') and item is not self.value:
            return inherited
        return next((m['role'] for m in item['members'] if m['login'].casefold() == self.login.casefold()),
                    inherited)

    def require_owner(self):
        if self.role != 'owner':
            raise SharedError('この操作は管理者だけが行えます。')

    def require_editor(self, key=None):
        if self.roles.get(key) not in ('owner', 'editor'):
            raise SharedError('閲覧専用です。管理者に編集権限をご確認ください。')

    def set_member(self, login, role, key=None):
        self.require_owner()
        if role not in ('editor', 'viewer', 'remove', 'inherit'):
            raise SharedError('アクセス権の指定が正しくありません。')
        login = login_id(login)
        if login.casefold() == self.login.casefold():
            raise SharedError('管理者自身の権限は変更できません。')
        members = (self.value if key is None else self.node(key))['members']
        members[:] = [m for m in members if m['login'].casefold() != login.casefold()]
        if role != 'inherit':
            members.append({'login': login, 'role': role})

    def node(self, key, kind=None):
        item = self.lookup.get(identifier(key))
        if not item or self.roles[key] == 'remove' or (kind and item['kind'] != kind):
            raise SharedError('対象が存在しないか、アクセス権がありません。')
        return item

    def append(self, node):
        self.value['nodes'].append(node)
        self.lookup[node['id']] = node
        self.roles[node['id']] = self._role(node, self.roles[node['parent']])

    def _restricted(self, parent):
        # 子を先に削除した後、親のアクセス権が変わってから親も削除された場合を含む。
        ancestors = {key: (node['parent'], node['members']) for key, node in self.lookup.items()}
        for entry in self.value['trash']:
            for node in entry['nodes']:
                ancestors[node['id']] = (node['parent'] or entry['parent'], node['members'])
        seen = set()
        while parent:
            if parent not in ancestors or parent in seen:
                return True
            seen.add(parent)
            parent, members = ancestors[parent]
            if members:
                return True
        return False

    def structure(self):
        # ページの本文更新だけで整理操作を止めない。親・権限・順序の変更は再確認する。
        items = [{k: v for k, v in node.items() if k not in ('revision', 'icon') and (k != 'name' or node['kind'] == 'folder')}
                 for node in self.value['nodes']]
        return fingerprint(_encode([self.value['members'], self.value['defaultRole'], items]))

    def organize(self, body):
        self.require_owner()
        if body.get('structure') != self.structure():
            raise ConflictError('共有一覧が変わりました。一覧を更新してからもう一度お試しください。')
        action = body['action']
        root = self.node(body['id'])
        if action == 'rename':
            self.node(root['id'], 'folder')['name'] = name(body['name'])
            return []
        nodes = self.value['nodes']
        ids = {root['id']}
        branch = []
        for item in nodes:
            if item is root or item['parent'] in ids:
                ids.add(item['id'])
                branch.append(item)
        keep = [item for item in nodes if item['id'] not in ids]
        if action == 'move':
            parent = body['parent']
            if parent is not None:
                self.node(parent, 'folder')
            if parent in ids or parent == root['parent']:
                raise SharedError('現在の親や自分の配下には移動できません。')
            root['parent'] = parent
            self.value['nodes'] = keep + branch
            return branch
        siblings = [item for item in nodes if item['parent'] == root['parent']]
        offset = body.get('direction')
        if type(offset) is not int or offset not in (-1, 1):
            raise SharedError('移動方向が不正です。')
        index = siblings.index(root) + offset
        if not 0 <= index < len(siblings):
            raise SharedError('これ以上移動できません。')
        at = keep.index(siblings[index]) + int(offset == 1)
        self.value['nodes'] = keep[:at] + branch + keep[at:]
        return []

    def delete(self, key, revision):
        self.require_owner()
        root = self.node(key)
        if revision is not None and root.get('revision') != revision:
            raise ConflictError('このページは更新されました。一覧を読み直してから削除してください。')
        restricted = self._restricted(root['parent'])
        branch, keep, ids = [], [], {key}
        for node in self.value['nodes']:
            if node['id'] == key or node['parent'] in ids:
                branch.append(node)
                ids.add(node['id'])
            else:
                keep.append(node)
        self.value['trash'].append({'parent': root['parent'], 'restricted': restricted, 'nodes': branch,
                                    'deletedAt': datetime.now(timezone.utc).isoformat(timespec='seconds')})
        root['parent'] = None
        self.value['nodes'] = keep
        return branch

    def restore(self, key):
        self.require_owner()
        for entry in self.value['trash']:
            root = entry['nodes'][0]
            if root['id'] != identifier(key):
                continue
            parent = entry['parent']
            if parent and parent not in self.lookup:
                if entry['restricted'] or self._restricted(parent):
                    raise SharedError('アクセス権を維持するため、先に元の親フォルダを復元してください。')
                parent = None
            root['parent'] = parent
            for node in entry['nodes']:
                self.append(node)
            self.value['trash'].remove(entry)
            return
        raise SharedError('ごみ箱に対象がありません。')

    def commit(self, lock):
        validate_index(self.value, self.path.parent.name)
        raw = _encode(self.value)
        if self.raw is None:
            changed = inspect_path(self.path)['exists']
        else:
            changed = read_file(self.path) != self.raw
        if changed:
            raise ConflictError('共有一覧が外部で更新されました。再読み込みしてください。')
        lock.verify()
        atomic_write(self.path, raw)

    def result(self, seen, target=None):
        if target:
            self.node(target)
        code = 'POT-' + self.value['id']
        owner = self.role == 'owner'
        nodes, trash = [], []
        for item in self.value['nodes']:
            role = self.roles[item['id']]
            if role != 'remove':
                nodes.append({**item, 'code': code + '-' + item['id'], 'role': role,
                              'members': item['members'] if owner else [],
                              'unread': item['kind'] == 'page' and seen.get(item['id']) != item['revision']})
        if owner:
            for entry in reversed(self.value['trash']):
                root = entry['nodes'][0]
                trash.append({'id': root['id'], 'kind': root['kind'], 'name': root['name'],
                              'deletedAt': entry['deletedAt']})
        return {'id': self.value['id'], 'name': self.value['name'], 'code': code, 'role': self.role,
                'structure': self.structure() if owner else None,
                'members': self.value['members'] if owner else [], 'target': target, 'nodes': nodes,
                'defaultRole': self.value['defaultRole'], 'trash': trash}
