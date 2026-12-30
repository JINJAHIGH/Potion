"""一時保管庫で共有経路を模擬。排他は実際のWindowsのファイルロックで試す。"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from potion import filesystem as fs
from potion.shared import Shared, SharedError
from potion.storage import ConflictError, Store, blank


def document(title, text=''):
    value = blank()
    value['content'][0]['content'] = [{'type': 'text', 'text': title}]
    if text:
        value['content'][1]['content'] = [{'type': 'text', 'text': text}]
    return value


class SharedTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        remote = patch.object(fs, 'is_shared', return_value=True)
        remote.start()
        self.addCleanup(remote.stop)
        self.owner = Shared(Store(self.root / 'A'), login='A')
        self.other = Shared(Store(self.root / 'B'), login='B')
        self.addCleanup(self.owner.close)
        self.addCleanup(self.other.close)
        self.team = self.owner.dispatch({'action': 'create', 'name': '開発部', 'client': 'a'})
        self.address = {'workspace': self.team['id'], 'client': 'a'}
        self.folder = self.owner.root / self.team['id']
        self.page = self.run_action('create-page', document=document('設計書'))
        self.key = self.page['target']
        self.path = self.folder / 'pages' / (self.key + '.potion.json')

    def run_action(self, action, user=None, **values):
        return (user or self.owner).dispatch({**self.address, 'action': action, **values})

    def legacy_role(self, role, key=None):
        path = self.folder / 'workspace.json'
        data = json.loads(path.read_bytes())
        data['defaultRole'] = 'viewer'
        item = data if not key else next(n for n in data['nodes'] if n['id'] == key)
        item['members'].append({'login': 'B', 'role': role})
        path.write_text(json.dumps(data), encoding='utf8')

    def save(self, revision, value, user=None):
        return self.run_action('save', user, id=self.key, revision=revision, document=value, assets={})

    def test_project_leave_and_delete(self):
        self.run_action('join', self.other, code=self.team['code'])
        with self.assertRaises(SharedError):
            self.run_action('delete-project', self.other, structure=self.page['structure'])
        self.run_action('leave-project', self.other)
        self.assertEqual(self.run_action('list', self.other)['workspaces'], [])
        self.run_action('edit', self.other, id=self.key)
        with self.assertRaises(SharedError):
            self.run_action('delete-project', structure=self.page['structure'])
        self.run_action('release', self.other, id=self.key)
        self.run_action('delete-project', structure=self.page['structure'])
        self.assertEqual(self.run_action('list')['workspaces'], [])
        with self.assertRaises(SharedError):
            self.run_action('join', self.other, code=self.team['code'])
        self.assertTrue(self.path.exists())

    def test_rename_shared_title(self):
        node = self.page['nodes'][0]
        args = dict(id=self.key, name='新版', revision=node['revision'])
        before = self.path.read_bytes()
        self.run_action('edit', id=self.key)
        with self.assertRaises(SharedError):
            self.run_action('rename', self.other, **args)
        self.run_action('release', id=self.key)
        with patch('potion.shared.Index.commit', side_effect=OSError()):
            with self.assertRaises(SharedError):
                self.run_action('rename', **args)
        self.assertEqual(self.path.read_bytes(), before)
        tree = self.run_action('rename', self.other, **args)
        self.assertEqual(tree['nodes'][0]['code'], node['code'])
        self.assertEqual(tree['nodes'][0]['name'], '新版')
        page = self.run_action('read', id=self.key)
        self.assertEqual(page['document'], document('新版'))
        self.assertEqual(page['revision'], tree['nodes'][0]['revision'])
        with self.assertRaises(ConflictError):
            self.run_action('rename', **args)
        self.assertEqual(self.run_action('version', id=self.key, version=node['revision'])['document'], document('設計書'))
        self.run_action('folder', name='新規')
        with self.assertRaises(ConflictError):
            self.run_action('delete', id=self.key, structure=self.page['structure'])

    def test_organize_folders(self):
        first = self.run_action('folder', name='元')
        key = first['target']
        args = dict(id=key, structure=first['structure'])
        joined = self.run_action('join', self.other, code=first['code'])
        self.assertEqual(joined['structure'], first['structure'])
        renamed = self.run_action('rename', self.other, **args, name='資料')
        self.assertEqual(renamed['nodes'][-1]['name'], '資料')
        self.assertEqual(renamed['nodes'][-1]['code'], first['nodes'][-1]['code'])
        with self.assertRaises(ConflictError):
            self.run_action('rename', **args, name='古い一覧')
        top = self.run_action('reorder', id=key, direction=-1, structure=renamed['structure'])
        self.assertEqual(top['nodes'][0]['id'], key)
        nested = self.run_action('folder', parent=key, name='下位')
        with self.assertRaises(SharedError):
            self.run_action('move', id=key, parent=nested['target'], structure=nested['structure'])
        moved = self.run_action('move', id=self.key, parent=key, structure=nested['structure'])
        self.assertEqual(moved['nodes'][-1]['parent'], key)
        self.run_action('edit', id=self.key)
        other = self.run_action('folder', name='別の階層')
        with self.assertRaises(SharedError):
            self.run_action('move', id=key, parent=other['target'], structure=other['structure'])
        self.assertEqual(self.run_action('tree')['structure'], other['structure'])

    def test_lightweight_list_and_read_only_join(self):
        parent = self.run_action('folder', name='仕様')
        target = self.run_action('create-page', parent=parent['target'], document=document('受入条件'))
        folder, page = target['nodes'][-2:]
        self.assertEqual(page['parent'], folder['id'])
        self.assertEqual(self.run_action('list', self.other)['workspaces'], [])
        with patch('potion.shared._read_page', side_effect=AssertionError('本文を走査しました')), \
                patch('potion.shared.SharedLock', side_effect=AssertionError('閲覧時に排他を取得しました')):
            for item in (self.team, folder, page):
                joined = self.run_action('join', self.other, code=item['code'].lower())
                self.assertEqual(joined['target'], None if item is self.team else item['id'])
                self.assertEqual(joined['role'], 'editor')
                self.assertEqual(joined['members'], [])
            listing = self.run_action('tree', self.other)['nodes']
            self.assertEqual([n['id'] for n in listing], [n['id'] for n in target['nodes']])
            self.assertTrue(all(n['role'] == 'editor' for n in listing))
        # 個人の参加先一覧は共有先の停止中にも利用できる。
        with patch('potion.shared.Index', side_effect=AssertionError('共有先を開きました')):
            listing = self.run_action('list', self.other)
            self.assertEqual(listing['workspaces'], [{'id': self.team['id'], 'name': '開発部'}])
        self.assertEqual(self.other.store.names(), [])
        self.assertIsNone(self.run_action('read', self.other, id=self.key)['editor'])

    def test_joined_editor_can_delete_page_but_not_reorder(self):
        joined = self.run_action('join', self.other, code=self.team['code'])
        args = dict(id=self.key, structure=joined['structure'])
        self.run_action('folder', name='追加')
        with self.assertRaises(ConflictError):
            self.run_action('delete', self.other, **args)
        args['structure'] = self.run_action('tree', self.other)['structure']
        with self.assertRaises(SharedError):
            self.run_action('reorder', self.other, direction=1, **args)
        self.run_action('delete', self.other, **args)
        self.assertEqual(self.run_action('tree')['trash'][0]['id'], self.key)

    def test_independent_editors_and_exact_client_release(self):
        second = self.run_action('create-page', self.other)['target']
        first = self.run_action('edit', id=self.key)
        self.assertEqual(self.run_action('read', self.other, id=self.key)['editor'], 'A')
        self.run_action('edit', self.other, id=second)
        self.owner.close('another-window')
        self.run_action('release', self.other, id=self.key)
        for user in (self.owner, self.other):
            with self.assertRaisesRegex(SharedError, 'A さんが編集中'):
                self.run_action('edit', user, id=self.key, client='another-window')
        with self.assertRaises(SharedError):
            self.save(first['revision'], document('無断変更'), self.other)
        saved = self.save(first['revision'], document('設計書', '一回目'))
        self.assertEqual(self.run_action('read', self.other, id=self.key)['revision'], saved['revision'])
        self.save(saved['revision'], document('設計書', '二回目'))
        previous = self.run_action('version', id=self.key, version=saved['revision'])
        self.assertEqual(previous['document'], document('設計書', '一回目'))
        self.owner.close('a')
        self.assertIsNone(self.run_action('read', self.other, id=self.key)['editor'])
        opened = self.run_action('edit', self.other, id=self.key)
        self.assertEqual(opened['document'], document('設計書', '二回目'))
        self.assertEqual(self.owner.store.recoveries(), [])
        self.run_action('release', self.other, id=self.key)
        self.run_action('edit', id=self.key)

    def test_lock_spans_processes_and_expires_on_process_exit(self):
        program = """
import sys
from pathlib import Path
from potion import filesystem
from potion.shared_lock import SharedLock, SharedError
filesystem.is_shared = lambda p: True
try:
    hold = SharedLock(Path(sys.argv[1]), '別プロセス')
except SharedError:
    sys.exit(2)
"""
        command = [sys.executable, '-c', program, str(self.folder / 'locks' / (self.key + '.lock'))]
        self.run_action('edit', id=self.key)
        self.assertEqual(subprocess.run(command, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW).returncode, 2)
        self.owner.close()
        self.assertEqual(subprocess.run(command, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW).returncode, 0)
        self.assertIsNone(self.run_action('read', id=self.key)['editor'])
        self.run_action('edit', id=self.key)

    def test_lost_lock_preserves_private_recovery(self):
        opened = self.run_action('edit', self.other, id=self.key)
        original = self.path.read_bytes()
        # 通信断で旧ハンドルの排他が失われ、別の端末が取得済みの状況を模擬。
        next(iter(self.other.edits.values())).close()
        self.run_action('edit', id=self.key)
        with self.assertRaises(SharedError):
            self.save(opened['revision'], document('退避する変更'), self.other)
        self.assertEqual(self.path.read_bytes(), original)
        recovery, = self.other.store.recoveries()
        restored = self.other.store.restore(recovery['id'])
        self.assertEqual(self.other.store.read(restored['id'])['document'], document('退避する変更'))
        self.assertEqual(self.owner.store.recoveries(), [])

    def test_conflict_and_failed_replace_do_not_overwrite(self):
        opened = self.run_action('edit', id=self.key)
        original = self.path.read_bytes()
        with patch('potion.shared.atomic_write', side_effect=OSError), self.assertRaises(SharedError):
            self.save(opened['revision'], document('書込み失敗'))
        self.assertEqual(self.path.read_bytes(), original)
        changed = json.loads(original)
        changed['document'] = document('外部での更新')
        self.path.write_text(json.dumps(changed), encoding='utf-8')
        with self.assertRaises(ConflictError):
            self.save(opened['revision'], document('競合'))
        self.assertEqual(json.loads(self.path.read_bytes()), changed)
        self.assertEqual(self.owner.store.recoveries()[0]['title'], '競合')

    def test_index_failure_is_retryable_and_body_only_change_updates_revision(self):
        opened = self.run_action('edit', id=self.key)
        value = document('新タイトル')
        with patch('potion.shared_index.atomic_write', side_effect=PermissionError), self.assertRaises(SharedError):
            self.save(opened['revision'], value)
        self.assertEqual(self.run_action('read', id=self.key)['document'], value)
        self.assertEqual(len(self.owner.store.recoveries()), 1)
        saved = self.save(opened['revision'], value)
        self.assertEqual(self.run_action('tree')['nodes'][0]['name'], '新タイトル')
        self.assertEqual(self.owner.store.recoveries(), [])
        updated = self.save(saved['revision'], document('新タイトル', '続き'))
        self.assertEqual(self.run_action('tree')['nodes'][0]['revision'], updated['revision'])

    def test_history_limit_preview_restore_and_unread_are_per_user(self):
        initial = self.run_action('edit', id=self.key)
        revision = initial['revision']
        for i in range(12):
            revision = self.save(revision, document(f'版{i}'))['revision']
        versions = self.run_action('history', self.other, id=self.key)['versions']
        self.assertEqual(len(versions), 10)
        self.assertEqual(len(list((self.folder / 'history').glob('*.potion.json'))), 10)
        self.assertEqual([v['title'] for v in versions], [f'版{i}' for i in range(10, 0, -1)])
        selected = versions[0]['version']
        preview = self.run_action('version', self.other, id=self.key, version=selected)
        self.assertEqual(preview['document'], document('版10'))
        self.assertTrue(self.run_action('tree', self.other)['nodes'][0]['unread'])
        self.assertFalse(self.run_action('tree')['nodes'][0]['unread'])
        self.run_action('read', self.other, id=self.key)
        reopened = Shared(self.other.store, login='B')
        self.assertFalse(self.run_action('tree', reopened)['nodes'][0]['unread'])
        with self.assertRaises(SharedError):
            self.run_action('restore-version', self.other, id=self.key, version=selected, revision=revision)
        with self.assertRaises(ConflictError):
            self.run_action('restore-version', id=self.key, version=selected, revision=initial['revision'])
        restored = self.run_action('restore-version', id=self.key, version=selected, revision=revision)
        self.assertEqual(restored['document'], preview['document'])
        self.assertNotIn(restored['revision'], (selected, revision))
        self.assertEqual(restored['editor'], 'A')
        self.assertTrue(self.run_action('tree', reopened)['nodes'][0]['unread'])
        current_history = self.run_action('history', id=self.key)['versions']
        self.assertEqual(current_history[0]['version'], revision)

    def test_legacy_permissions_do_not_restrict_invitees(self):
        self.legacy_role('viewer')
        self.legacy_role('remove', self.key)
        path = self.folder / 'workspace.json'
        before = path.read_bytes()
        joined = self.run_action('join', self.other, code=self.page['nodes'][0]['code'])
        self.assertEqual(joined['nodes'][0]['role'], 'editor')
        self.assertEqual(path.read_bytes(), before)
        opened = self.run_action('edit', self.other, id=self.key)
        self.save(opened['revision'], document('参加者による編集'), self.other)
        self.assertEqual(self.run_action('read', id=self.key)['document'], document('参加者による編集'))

    def test_trash_restores_whole_branch_with_history_and_no_live_edits(self):
        parent = self.run_action('folder', name='営業')['target']
        child = self.run_action('create-page', parent=parent)['target']
        opened = self.run_action('edit', id=child)
        self.run_action('save', id=child, revision=opened['revision'], document=document('営業資料'), assets={})
        with self.assertRaises(SharedError):
            self.run_action('delete', self.other, id=parent)
        self.run_action('release', id=child)
        with self.assertRaises(ConflictError):
            self.run_action('delete', id=child, revision=opened['revision'])
        self.run_action('delete', self.other, id=parent)
        trashed = self.run_action('tree')
        self.assertEqual(trashed['trash'][0]['id'], parent)
        self.assertEqual(self.run_action('tree', self.other)['trash'], [])
        for action in ('read', 'edit', 'history'):
            with self.subTest(action=action), self.assertRaises(SharedError):
                self.run_action(action, id=child)
        with self.assertRaises(SharedError):
            self.run_action('restore-trash', self.other, id=parent)
        restored = self.run_action('restore-trash', id=parent)
        self.assertEqual(restored['trash'], [])
        self.assertEqual(restored['nodes'][-1]['parent'], parent)
        self.assertEqual(self.run_action('read', id=child)['document'], document('営業資料'))
        self.assertEqual(self.run_action('history', id=child)['versions'][0]['version'], opened['revision'])

    def test_trash_missing_parent_only_falls_back_when_unrestricted(self):
        for restricted in ('before', 'after', None):
            with self.subTest(restricted=restricted):
                parent = self.run_action('folder', name='資料')['target']
                child = self.run_action('create-page', parent=parent)['target']
                if restricted == 'before':
                    self.legacy_role('remove', parent)
                self.run_action('delete', id=child)
                if restricted == 'after':
                    self.legacy_role('remove', parent)
                self.run_action('delete', id=parent)
                if restricted:
                    with self.assertRaises(SharedError):
                        self.run_action('restore-trash', id=child)
                    self.run_action('restore-trash', id=parent)
                result = self.run_action('restore-trash', id=child)
                self.assertEqual(result['nodes'][-1]['parent'], parent if restricted else None)
                if restricted:
                    self.assertEqual(self.run_action('read', self.other, id=child)['role'], 'editor')

    def test_unknown_history_and_corrupt_backup_cannot_replace_page(self):
        original = self.run_action('edit', id=self.key)
        saved = self.save(original['revision'], document('新しい版'))
        current = self.path.read_bytes()
        backup, = (self.folder / 'history').glob('*.potion.json')
        backup.write_bytes(b'{}')
        with self.assertRaises(SharedError):
            self.run_action('restore-version', id=self.key, revision=saved['revision'],
                            version=original['revision'])
        manifest = self.folder / 'history' / (self.key + '.json')
        manifest.write_bytes(b'{"format":2}')
        with self.assertRaises(SharedError):
            self.save(saved['revision'], document('保存しない変更'))
        self.assertEqual(manifest.read_bytes(), b'{"format":2}')
        self.assertEqual(self.path.read_bytes(), current)
        self.assertEqual(backup.read_bytes(), b'{}')

    def test_blocked_parent_path_is_rejected_before_read(self):
        inspect = fs.inspect_paths

        def reparse(paths):
            details = inspect(paths)
            details[1]['reparse'] = True
            return details

        with patch('potion.shared.inspect_paths', side_effect=reparse), \
                patch('potion.shared._read_page', side_effect=AssertionError('リンク先を読みました')), \
                self.assertRaises(SharedError):
            self.run_action('read', id=self.key)

    def test_paths_references_and_unknown_formats_are_rejected(self):
        with self.assertRaises(SharedError):
            self.run_action('read', workspace='..', id=self.key)
        with self.assertRaises(SharedError):
            self.run_action('edit', id='../危険')
        with self.assertRaises(SharedError):
            self.run_action('join', code='POT-../')
        with self.assertRaises(SharedError):
            self.run_action('folder', name='循環', parent=self.key)
        value = blank()
        value['content'][1] = {'type': 'image', 'attrs': {
            'src': 'potion-file:' + 'a' * 32, 'reference': str(self.root / '個人画像.png')}}
        with self.assertRaisesRegex(SharedError, '参照画像'):
            self.run_action('create-page', document=value)
        index = self.folder / 'workspace.json'
        index.write_bytes(b'{"version":999}')
        with self.assertRaises(SharedError):
            self.run_action('create-page')
        self.assertEqual(index.read_bytes(), b'{"version":999}')
