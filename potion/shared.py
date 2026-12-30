"""チーム共有。個人用Storeの保管庫全体の排他や、本文の一括取得は行わない。"""

import getpass
import json
import threading
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from .filesystem import ensure_directories, inspect_path, inspect_paths, move_file, read_file
from .shared_history import History
from .shared_index import Bookmarks, Index, Seen, identifier, login_id, name, parse_code
from .shared_lock import SharedError, SharedLock, editor_name, require_idle
from .storage import (MAX_DOCUMENT, ConflictError, atomic_write, blank,
                      fingerprint, title_of, validate, validate_payload)


def _check_images(node):
    if node['type'] == 'image' and node.get('attrs', {}).get('reference'):
        raise SharedError('参照画像は共有できません。画像を埋め込んでからお試しください。')
    for child in node.get('content', []):
        _check_images(child)


def _encode(document, assets, previous, login):
    # 1秒以内に同じ内容へ戻した場合も履歴上は別の更新とする。
    now = datetime.now(timezone.utc).isoformat(timespec='microseconds')
    metadata = {'createdAt': previous.get('createdAt', now), 'updatedAt': now, 'updatedBy': login}
    payload = {'format': 'potion', 'version': 2, 'document': document, 'assets': assets, 'metadata': metadata}
    raw = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    if len(raw) > MAX_DOCUMENT:
        raise SharedError('共有ページが24MBを超えています。画像を減らしてください。')
    return raw, metadata


def _summary(document):
    return {'name': title_of(document), 'icon': (document.get('attrs', {}).get('icon') or '')[:64]}


def _decode(raw):
    if len(raw) > MAX_DOCUMENT:
        raise SharedError('共有ページが24MBを超えています。')
    payload = json.loads(raw)
    validate_payload(payload)
    _check_images(payload['document'])
    return payload


def _read_page(path):
    raw = read_file(path)
    return raw, _decode(raw)


def _lock_path(folder, key):
    return folder / 'locks' / (key + '.lock')


def _page_path(folder, key):
    return folder / 'pages' / (key + '.potion.json')


class Shared:
    def __init__(self, store, root=None, login=None):
        self.store = store
        self.root = Path(root) if root else store.root.parent / '共有保管庫'
        self.login = login_id(login or getpass.getuser())
        self.bookmarks = Bookmarks(store)
        self.seen = Seen(store)
        self.lock = threading.RLock()
        self.edits = {}

    def close(self, client=None):
        with self.lock:
            for key in list(self.edits):
                if client is None or key[0] == client:
                    self.edits.pop(key).close()

    def _folder(self, workspace):
        folder = self.root / identifier(workspace)
        paths = [self.root, folder, folder / 'pages', folder / 'locks', folder / 'history', folder / 'workspace.json']
        for i, info in enumerate(inspect_paths(paths)):
            if (info['reparse'] or not info['exists'] or info['file'] != (i == len(paths) - 1)
                    or info['length'] > 4_000_000):
                raise SharedError('ワークスペースを開けません。共有コードと保存先をご確認ください。')
        return folder

    def _create(self, title):
        folder = self.root / uuid4().hex
        value = Index(folder, self.login, create=name(title))
        ensure_directories([self.root])
        if inspect_path(folder)['exists']:
            raise SharedError('同じIDの共有先が存在します。もう一度お試しください。')
        ensure_directories([folder, folder / 'pages', folder / 'locks', folder / 'history'])
        path = _lock_path(folder, 'index')
        atomic_write(path, b'1')
        with SharedLock(path, self.login, index=True) as lock:
            value.commit(lock)
        self.bookmarks.remember(value.value)
        return value.result({})

    def _rename_page(self, folder, body, index, index_lock):
        key = body['id']
        node = index.node(key, 'page')
        title = name(body['name'])
        path = _page_path(folder, key)
        # 編集開始と同じ順序で排他を取得し、画面で確認した版のタイトルだけを替える。
        with SharedLock(_lock_path(folder, key), self.login) as lock:
            previous, page = _read_page(path)
            if body.get('revision') != node['revision'] or fingerprint(previous) != node['revision']:
                raise ConflictError('共有ページが変わりました。一覧を更新してから変更してください。')
            if node['name'] == title:
                return
            original = page['document']
            heading = {**original['content'][0], 'content': [{'type': 'text', 'text': title}]}
            document = {**original, 'content': [heading, *original['content'][1:]]}
            validate(document, page['assets'])
            raw, _ = _encode(document, page['assets'], page.get('metadata', {}), self.login)
            History(folder, key).backup(previous, page)
            node.update(revision=fingerprint(raw), **_summary(document))
            index_lock.verify()
            lock.verify()
            if read_file(index.path) != index.raw or read_file(path) != previous:
                raise ConflictError('名前の変更中に共有ページが更新されました。')
            atomic_write(path, raw)
            try:
                index.commit(index_lock)
            except Exception:
                # 応答だけが失われた場合は確定済みの内容を巻き戻さない。
                index_lock.verify()
                lock.verify()
                if read_file(index.path) == index.raw and read_file(path) == raw:
                    atomic_write(path, previous)
                raise
        self.seen.mark(folder.name, key, node['revision'])

    def _change(self, folder, body):
        action = body['action']
        parent = body.get('parent')
        if action == 'create-page':
            document, assets = body.get('document', blank()), body.get('assets', {})
            validate(document, assets)
            _check_images(document)
            raw, _ = _encode(document, assets, {}, self.login)

        with SharedLock(_lock_path(folder, 'index'), self.login, index=True) as lock:
            index = Index(folder, self.login)
            target = None
            if action in ('folder', 'create-page') and parent is not None:
                index.node(parent, 'folder')
            if action == 'rename' and index.node(body['id'])['kind'] == 'page':
                self._rename_page(folder, body, index, lock)
                return index.result(self.seen.read(folder.name), body['id'])
            elif action in ('rename', 'move', 'reorder'):
                target = body['id']
                branch = index.organize(body)
                require_idle([_lock_path(folder, item['id']) for item in branch if item['kind'] == 'page'])
            elif action == 'delete':
                # 編集開始と同じ一覧ロックの内側で、配下の編集有無をまとめて確認する。
                if 'structure' in body and body['structure'] != index.structure():
                    raise ConflictError('一覧が変わりました。削除する項目を確認し直してください。')
                branch = index.delete(body['id'], body.get('revision'))
                require_idle([_lock_path(folder, node['id']) for node in branch if node['kind'] == 'page'])
            elif action == 'restore-trash':
                target = body['id']
                index.restore(target)
            else:
                target = uuid4().hex
                node = {'id': target, 'parent': parent, 'members': []}
                if action == 'folder':
                    node.update(kind='folder', name=name(body['name']))
                else:
                    node.update(kind='page', revision=fingerprint(raw), **_summary(document))
                index.append(node)
                if action == 'create-page':
                    # 本文を先に確定する。途中で通信が切れても壊れたリンクは公開しない。
                    page, sidecar = _page_path(folder, target), _lock_path(folder, target)
                    if any(info['exists'] for info in inspect_paths([page, sidecar])):
                        raise SharedError('同じIDのページが存在します。再度お試しください。')
                    atomic_write(sidecar, b'1')
                    atomic_write(page, raw)
            index.commit(lock)
        if action == 'create-page':
            self.seen.mark(folder.name, target, node['revision'])
        return index.result(self.seen.read(folder.name), target)

    def _open(self, folder, session, edit):
        _, workspace, key = session
        index = Index(folder, self.login)
        index.node(key, 'page')
        sidecar = _lock_path(folder, key)
        lock = self.edits.get(session) if edit else None
        if edit:
            if lock:
                lock.verify()
            else:
                with SharedLock(_lock_path(folder, 'index'), self.login, index=True):
                    index = Index(folder, self.login)
                    index.node(key, 'page')
                    lock = SharedLock(sidecar, self.login)
        try:
            # 先に排他を取得し、閲覧中に他の人が保存した内容も含めて読み直す。
            raw, page = _read_page(_page_path(folder, key))
            editor = self.login if edit else editor_name(sidecar)
            result = {**page, 'id': key, 'revision': fingerprint(raw), 'role': index.role,
                      'code': 'POT-' + workspace + '-' + key, 'editor': editor}
            self.seen.mark(workspace, key, result['revision'])
            if edit:
                self.edits[session] = lock
            return result
        finally:
            if edit and session not in self.edits:
                lock.close()

    def _history(self, folder, key, body):
        index = Index(folder, self.login)
        node = index.node(key, 'page')
        history = History(folder, key)
        if body['action'] == 'history':
            return {'versions': [v for v in history.versions() if v['version'] != node['revision']]}
        raw = history.get(body['version'])
        return {**_decode(raw), 'id': key, 'revision': fingerprint(raw), 'role': index.role,
                'code': 'POT-' + folder.name + '-' + key, 'editor': None}

    def _save(self, session, body):
        client, workspace, key = session
        lock = self.edits.get(session)
        if not lock:
            raise SharedError('閲覧モードでは保存できません。「編集する」を選択してください。')
        restoring = body['action'] == 'restore-version'
        if restoring:
            source = self._history(self._folder(workspace), key, body)
            document, assets = source['document'], source['assets']
        else:
            document, assets = body['document'], body['assets']
        draft = {'document': document, 'assets': assets, 'id': key, 'revision': body['revision']}
        # 個人の保護コピーは共有先が切断されていても先に作成する。
        self.store.draft(client, draft)
        _check_images(document)
        folder = self._folder(workspace)
        index = Index(folder, self.login)
        index.node(key, 'page')
        lock.verify()
        path = _page_path(folder, key)
        previous, page = _read_page(path)
        if not restoring and page['document'] == document and page['assets'] == assets:
            # 正本の置換後、一覧の更新や応答だけが途切れた場合の再試行。
            raw, metadata = previous, page.get('metadata', {})
        else:
            if fingerprint(previous) != body['revision']:
                raise ConflictError('共有ページが変更されました。別ページに保護してください。')
            raw, metadata = _encode(document, assets, page.get('metadata', {}), self.login)
            History(folder, key).backup(previous, page)

        revision = fingerprint(raw)
        # 一覧の排他は準備が済んだ後の反映区間だけ。削除との行き違いを防ぐ。
        with SharedLock(_lock_path(folder, 'index'), self.login, index=True) as index_lock:
            index = Index(folder, self.login)
            node = index.node(key, 'page')
            if read_file(path) != previous:
                raise ConflictError('保存中に共有ページが変更されました。上書きを中止しました。')
            lock.verify()
            if raw != previous:
                atomic_write(path, raw)
            if node['revision'] != revision:
                node.update(revision=revision, **_summary(document))
                index.commit(index_lock)
        self.store.clear_draft(client, key, document, assets)
        self.seen.mark(workspace, key, revision)
        if restoring:
            return self._open(folder, session, True)
        return {'id': key, 'metadata': metadata, 'revision': revision, 'previousRevision': body['revision']}

    def dispatch(self, body):
        try:
            return self._dispatch(body)
        except PermissionError:
            raise SharedError('共有先を操作できません。フォルダのアクセス権をご確認ください。') from None
        except OSError:
            raise SharedError('共有先に接続できません。ネットワークと保存先をご確認ください。') from None

    def _dispatch(self, body):
        action, client = body['action'], body['client']
        if action == 'list':
            return {'workspaces': self.bookmarks.read(), 'login': self.login}
        if action == 'create':
            return self._create(body['name'])
        if action == 'join':
            workspace, target = parse_code(body['code'])
            index = Index(self._folder(workspace), self.login)
            result = index.result(self.seen.read(workspace), target)
            self.bookmarks.remember(index.value)
            return result
        workspace = identifier(body['workspace'])
        if action in ('leave-project', 'delete-project'):
            with self.lock:
                if any(session[1] == workspace for session in self.edits):
                    raise SharedError('このプロジェクトの編集を終了してください。')
                if action == 'delete-project':
                    folder = self._folder(workspace)
                    with SharedLock(_lock_path(folder, 'index'), self.login, index=True) as lock:
                        index = Index(folder, self.login)
                        index.require_owner()
                        if index.structure() != body.get('structure'):
                            raise ConflictError('一覧が変わりました。更新して確認してください。')
                        require_idle([_lock_path(folder, node['id']) for node in index.value['nodes']
                                      if node['kind'] == 'page'])
                        lock.verify()
                        # 一覧だけを退避し、旧版からの参加も止める。本文と履歴は保持する。
                        move_file(index.path, folder / 'workspace.deleted.json')
                self.bookmarks.forget(workspace)
            return {'ok': True}
        if action == 'tree':
            return Index(self._folder(workspace), self.login).result(self.seen.read(workspace))
        if action in ('folder', 'create-page', 'delete', 'restore-trash', 'rename', 'move', 'reorder'):
            return self._change(self._folder(workspace), body)
        session = (client, workspace, identifier(body['id']))
        if action == 'read':
            return self._open(self._folder(workspace), session, False)
        if action in ('history', 'version'):
            return self._history(self._folder(workspace), session[-1], body)
        with self.lock:
            if action == 'edit':
                return self._open(self._folder(workspace), session, True)
            if action in ('save', 'restore-version'):
                return self._save(session, body)
            if action == 'release':
                lock = self.edits.pop(session, None)
                if lock:
                    lock.close()
                return {'ok': True}
            raise SharedError('共有操作の指定が正しくありません。')
