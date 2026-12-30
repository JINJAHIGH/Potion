"""保存境界・認可・寿命管理を、実Edge試験と分けて検証する。"""

import copy
import base64
import io
import http.client
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image

from potion.server import Lifecycle, Server
from potion.storage import ConflictError, Store, blank, image_info, fingerprint
from potion.app import main
from potion.filesystem import inspect_path, ensure_directories, FileCheckError


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Store(self.temp.name)

    def test_save_restart_and_backup(self):
        page = self.store.create()
        document = blank()
        document['content'][1]['content'] = [{'type': 'text', 'text': '日本語の保存'}]
        saved = self.store.save(page['id'], page['revision'], document, {})
        self.assertNotEqual(saved['revision'], page['revision'])
        self.assertEqual(Store(self.temp.name).read(page['id'])['document'], document)
        self.assertTrue(self.store.path(page['id']).with_suffix('.json.bak').exists())

    def test_external_change_and_two_windows(self):
        page = self.store.create()
        document = blank()
        document['content'][0]['content'] = [{'type': 'text', 'text': '先に保存'}]
        self.store.save(page['id'], page['revision'], document, {})
        with self.assertRaises(ConflictError):
            self.store.save(page['id'], page['revision'], blank(), {})
        self.store.path(page['id']).write_bytes(b'unknown')
        with self.assertRaises(ConflictError):
            self.store.save(page['id'], page['revision'], blank(), {})
        self.assertEqual(self.store.path(page['id']).read_bytes(), b'unknown')

    def test_replace_failure_preserves_original(self):
        page = self.store.create()
        path = self.store.path(page['id'])
        original = path.read_bytes()
        with patch('potion.storage.write_file', side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                document=blank();document['content'][1]['content']=[{'type':'text','text':'変更'}]
                self.store.save(page['id'], page['revision'], document, {})
        self.assertEqual(path.read_bytes(), original)
        self.assertFalse(list(path.parent.glob('*.tmp')))

    def test_unknown_format_path_and_node_rejected(self):
        with self.assertRaises(ValueError):
            self.store.read('../outside')
        document = blank()
        document['content'].append({'type': 'unknown'})
        with self.assertRaises(ValueError):
            self.store.create(document)
        page = self.store.create()
        path = self.store.path(page['id'])
        raw = path.read_text(encoding='utf-8').replace('"version": 2', '"version": 999')
        path.write_text(raw,encoding='utf-8')
        with self.assertRaises(ValueError):
            self.store.read(page['id'])
        self.assertEqual(path.read_text(encoding='utf-8'), raw)

    def test_workspace_lock(self):
        self.store.acquire()
        self.addCleanup(self.store.close)
        other = Store(self.temp.name)
        with self.assertRaises(ValueError):
            other.acquire()

    def test_image_validation_and_roundtrip(self):
        for fmt, mime in [('PNG', 'png'), ('JPEG', 'jpeg')]:
            stream = io.BytesIO()
            Image.new('RGB', (4, 4), '#9b73be').save(stream, format=fmt)
            uri = 'data:image/' + mime + ';base64,' + base64.b64encode(stream.getvalue()).decode()
            data, size = image_info(uri)
            self.assertEqual(size, (4, 4))
            key = 'potion-asset:' + fingerprint(data)
            document = blank()
            document['content'].append({'type': 'image', 'attrs': {'src': key, 'width': 120}})
            page = self.store.create(document, {key: uri})
            self.assertEqual(self.store.read(page['id'])['assets'][key], uri)
        for uri in ['https://example.invalid/pic.png', 'data:image/png;base64,AAAA', 'data:image/svg+xml;base64,AAAA']:
            with self.assertRaises(ValueError):
                image_info(uri)
        with patch('potion.storage.MAX_PIXELS', 3):
            with self.assertRaises(ValueError):
                image_info('data:image/png;base64,' + base64.b64encode((Path(__file__).parents[1] / 'assets/potion-purple-16.png').read_bytes()).decode())

    def test_unknown_attributes_preserve_file(self):
        page = self.store.create()
        path = self.store.path(page['id'])
        value = json.loads(path.read_bytes())
        value['document']['content'][1]['attrs'] = {'future-feature': True}
        raw = json.dumps(value).encode()
        path.write_bytes(raw)
        with self.assertRaises(ValueError):
            self.store.read(page['id'])
        with self.assertRaises(ValueError):
            self.store.save(page['id'], fingerprint(raw), blank(), {})
        self.assertEqual(path.read_bytes(), raw)

    def test_recovery_survives_restart(self):
        page = self.store.create()
        payload = {**page, 'document': blank(), 'assets': {}}
        payload['document']['content'][1]['content'] = [{'type': 'text', 'text': '保護した本文'}]
        self.store.draft('window', payload)
        restarted = Store(self.temp.name)
        recovery = restarted.recoveries()
        self.assertEqual(len(recovery), 1)
        restored = restarted.restore(recovery[0]['id'])
        self.assertNotEqual(restored['id'], page['id'])
        self.assertEqual(restarted.read(restored['id'])['document'], payload['document'])
        self.assertEqual(restarted.read(page['id'])['document'], blank())
        self.assertEqual(restarted.recoveries(), [])

    def test_recovery_preview_overwrite_and_expiry(self):
        page = self.store.create()
        doc = blank()
        doc['content'][1]['content'] = [{'type':'text', 'text':'復元内容'}]
        for client in ('one', 'two', 'three'):
            self.store.draft(client, {**page, 'document':doc, 'assets':{}})
        store = Store(self.temp.name)
        a, b, _ = store.recoveries(startup=True)
        preview = store.preview_copy(a['id'], a['digest'])
        store.preview_copy(b['id'], b['digest'])
        self.assertEqual(store.read(page['id'])['document'], blank())
        store.recoveries(startup=True)
        store.draft('new', {**page, 'document':doc, 'assets':{}})
        store.discard_unopened()
        self.assertEqual(len(store.recoveries()), 3)
        result = store.apply_copy(a['id'], a['digest'], preview['revision'])
        self.assertEqual(result['id'], page['id'])
        self.assertEqual(store.read(page['id'])['document'], doc)
        self.assertEqual(len(store.recoveries()), 2)

    def test_recovery_after_external_change(self):
        with patch('potion.filesystem.is_shared', return_value=True):
            page = self.store.create()
            doc = blank()
            doc['content'][1]['content'] = [{'type':'text', 'text':'復元候補'}]
            self.store.draft('previous', {**page, 'document':doc, 'assets':{}})
            store = Store(self.temp.name)
            item, = store.recoveries(startup=True)
            copy = item['id'], item['digest']
            preview = store.preview_copy(*copy)
            doc['content'][1]['content'][0]['text'] = '外部の変更'
            store.save(page['id'], preview['revision'], doc, {})
            with self.assertRaises(ConflictError):
                store.apply_copy(*copy, preview['revision'])
            self.assertEqual(store.read(page['id'])['document'], doc)
            self.assertEqual(store.recoveries(), [item])
            self.store.draft('previous', {**page, 'document':doc, 'assets':{}})
            with self.assertRaises(ConflictError):
                store.discard_copy(*copy)
            self.assertEqual(len(store.recoveries()), 1)

    def test_main_replace_failure_has_backup_and_recovery(self):
        page = self.store.create()
        original = self.store.path(page['id']).read_bytes()
        from potion.filesystem import write_file
        replace = write_file
        def fail_page(destination, source):
            if destination == self.store.path(page['id']):
                raise PermissionError()
            return replace(destination, source)
        with patch('potion.storage.write_file', side_effect=fail_page):
            with self.assertRaises(PermissionError):
                document=blank();document['content'][1]['content']=[{'type':'text','text':'変更'}]
                self.store.save(page['id'], page['revision'], document, {})
        self.assertEqual(self.store.path(page['id']).read_bytes(), original)
        self.assertEqual(self.store.path(page['id']).with_suffix('.json.bak').read_bytes(), original)


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.server = Server(Store(self.temp.name))
        self.thread = threading.Thread(target=self.server.serve_forever)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()
        self.temp.cleanup()

    def request(self, path, data, **headers):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            conn.request('POST', path, json.dumps({'client': 'test', **data}), {
                'Origin': self.server.origin, 'X-Potion-Token': self.server.token, **headers})
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def test_window_controls_require_authorization_and_belong_to_one_client(self):
        self.assertEqual(self.request('/api/window', {'action': 'prepare'}), (200, {'enabled': False}))
        with patch.object(self.server, 'window_bars') as bars:
            bars.dispatch.return_value = {'enabled': True}
            for headers in [{'X-Potion-Token': ''}, {'Origin': 'http://example.invalid'}, {'Host': 'evil.invalid'}]:
                self.assertEqual(self.request('/api/window', {'action': 'close'}, **headers)[0], 403)
            bars.dispatch.assert_not_called()
            self.assertEqual(self.request('/api/window', {'action': 'toggle', 'hwnd': 123})[0], 200)
            bars.dispatch.assert_called_once_with('test', 'toggle')
            self.assertIsNone(self.server.life.exit_id)
            self.request('/api/leave', {'token': self.server.token})
            bars.release.assert_called_once_with('test')

    def test_settings_reflect_automatic_and_manual_update_checks(self):
        self.server.update_folder = self.temp.name
        self.server.update_version = '2.3.4'
        self.assertEqual(self.request('/api/settings', {})[1]['update'], '2.3.4')
        for version in ('2.3.5', None):
            with patch('potion.release.latest_version', return_value=version):
                status, checked = self.request('/api/settings', {'action': 'check-update'})
                self.assertEqual(status, 200)
                self.assertEqual(checked['update'], version)
                self.assertEqual(self.request('/api/settings', {})[1]['update'], version)

    def test_cancel_only_stops_matching_import_worker(self):
        data = {'mode': 'file', 'name': 'test.xlsx', 'data': '', 'importId': 'reading'}
        cancel = {'importId': data['importId']}
        started = threading.Event()
        popen, workers, replies = subprocess.Popen, [], []

        def slow_worker(command, **kwargs):
            self.assertEqual(command[-1], '--convert-worker')
            proc = popen([sys.executable, '-c', 'import time;time.sleep(10)'], **kwargs)
            workers.append(proc)
            started.set()
            return proc

        with patch('potion.importing.subprocess.Popen', side_effect=slow_worker):
            reader = threading.Thread(target=lambda: replies.append(self.request('/api/import', data)))
            reader.start()
            try:
                self.assertTrue(started.wait(3))
                self.assertEqual(self.request('/api/import-cancel', cancel, **{'X-Potion-Token':''})[0], 403)
                self.request('/api/import-cancel', {**cancel, 'client':'another'})
                self.request('/api/import-cancel', {'importId':'other'})
                self.assertIsNone(workers[0].poll())
                self.assertEqual(self.request('/api/import-cancel', cancel)[0], 200)
                reader.join(3)
                self.assertFalse(reader.is_alive())
                self.assertIsNotNone(workers[0].poll())
                self.assertEqual(replies, [(400, {'error':'読み込みを中止しました。'})])
            finally:
                if workers and workers[0].poll() is None:
                    workers[0].kill()
                reader.join()
            self.request('/api/import-cancel', cancel)
            self.assertEqual(self.request('/api/import', data)[1], {'error':'読み込みを中止しました。'})
            self.assertEqual(len(workers), 1)
        self.assertFalse(self.server.import_jobs.active)

    def test_restart_requires_authorization_and_all_windows(self):
        for headers in [{'X-Potion-Token': ''}, {'Origin': 'http://example.invalid'}, {'Host': 'evil.invalid'}]:
            self.assertEqual(self.request('/api/restart', {}, **headers)[0], 403)
        life = self.server.life
        self.assertIsNone(life.exit_id)
        self.request('/api/ping', {'client': 'second'})
        status, requested = self.request('/api/restart', {})
        self.assertEqual(status, 200)
        self.assertEqual(requested['exit'], life.exit_id)
        _, state = self.request('/api/ping', {})
        self.assertTrue(state['restart'])
        ack = {'request': state['exit']}
        self.assertEqual(self.request('/api/exit-ready', ack)[0], 200)
        self.assertFalse(life.can_exit())
        self.assertEqual(self.request('/api/restart', {'client': 'second'})[0], 200)
        self.assertEqual(self.request('/api/exit', {'client': 'second'})[0], 400)
        self.assertEqual(life.exit_id, ack['request'])
        self.request('/api/exit-ready', {**ack, 'client': 'second', 'cancel': True})
        self.assertFalse(life.can_exit())
        self.assertFalse(life.restart)
        self.assertIsNone(life.exit_id)
        self.assertNotEqual(self.request('/api/restart', {})[1]['exit'], requested['exit'])
        for client in ('test', 'second'):
            self.request('/api/exit-ready', {'request': life.exit_id, 'client': client})
        self.assertTrue(life.can_exit())
        self.assertTrue(life.restart)

    def test_authorized_roundtrip(self):
        status, page = self.request('/api/create', {})
        self.assertEqual(status, 200)
        status, read = self.request('/api/read', {'id': page['id']})
        self.assertEqual(status, 200)
        self.assertEqual(read['document'], blank())

    def test_read_requires_token_and_origin_host(self):
        for headers in [{'X-Potion-Token': ''}, {'Origin': 'http://example.invalid'}, {'Host': 'evil.invalid'}]:
            self.assertEqual(self.request('/api/list', {}, **headers)[0], 403)
        self.assertEqual(self.request('/api/list', {}, **{'Content-Length': '999999999'})[0], 413)

    def test_connection_slots_released(self):
        for _ in range(5):
            self.assertEqual(self.request('/api/ping', {})[0], 200)

    def test_beacon_token_and_conflict_recovery(self):
        self.assertEqual(self.request('/api/leave', {'token': 'wrong'})[0], 403)
        _, page = self.request('/api/create', {})
        _, data = self.request('/api/read', {'id': page['id']})
        self.server.store.path(page['id']).write_bytes(b'external')
        self.assertEqual(self.request('/api/save', data)[0], 409)
        self.assertEqual(len(self.server.store.recoveries()), 1)

    def test_request_concurrency_is_bounded(self):
        slots = self.server.upload_slots
        for _ in range(4):
            self.assertTrue(slots.acquire(blocking=False))
        try:
            self.assertEqual(self.request('/api/ping', {})[0], 503)
        finally:
            for _ in range(4):
                slots.release()
        self.assertEqual(self.request('/api/ping', {})[0], 200)


class LifecycleTests(unittest.TestCase):
    def test_reload_sleep_and_closed_window(self):
        life = Lifecycle()
        life.touch('old', True)
        life.touch('new')
        start = life.previous
        for tick in range(1, 30):
            self.assertFalse(life.expired(start + tick))
        self.assertFalse(life.expired(start + 3600))
        life.touch('new', True)
        # 別の時計へ進めず、閉鎖後の期限だけを模擬する。
        now = time.monotonic()
        life.clients = {'only': (now, True)}
        life.previous = now
        for tick in range(1, 20):
            self.assertFalse(life.expired(now + tick))
        self.assertTrue(life.expired(now + 21))


class AppTests(unittest.TestCase):
    def test_launch_failure_releases_workspace_before_dialog(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'notes'
            def dialog(*args):
                other = Store(root)
                other.acquire()
                other.close()
                return 1
            with patch.dict(os.environ, {'LOCALAPPDATA': folder}), \
                 patch.object(sys, 'argv', ['potion', '--data-dir', str(root), '--no-tray']), \
                 patch('potion.app.open_host', side_effect=OSError), \
                 patch('potion.app.find_edge', return_value='test-edge.exe'), \
                 patch('potion.app.launch_edge', side_effect=OSError), \
                 patch('potion.app.ctypes.windll.user32.MessageBoxW', side_effect=dialog) as message:
                self.assertEqual(main(), 1)
                message.assert_called_once()


class PowerShellFilesTests(unittest.TestCase):
    def test_literal_japanese_path_and_python_probes_unavailable(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / "日本語 [ノート] ' $(not-a-command)"
            with patch.object(Path, 'exists', side_effect=AssertionError('Python probe')), \
                 patch.object(Path, 'is_file', side_effect=AssertionError('Python probe')), \
                 patch.object(Path, 'is_dir', side_effect=AssertionError('Python probe')), \
                 patch.object(Path, 'stat', side_effect=AssertionError('Python probe')):
                store = Store(root)
                store.acquire()
                try:
                    page = store.create()
                    self.assertEqual(store.read(page['id'])['document'], blank())
                    self.assertEqual(len(store.list()), 1)
                    self.assertTrue(inspect_path(store.path(page['id']))['file'])
                finally:
                    store.close()

    def test_probe_failure_is_not_treated_as_missing(self):
        with tempfile.TemporaryDirectory() as folder:
            store = Store(folder)
            page = store.create()
            original = store.path(page['id']).read_bytes()
            with patch('potion.filesystem.subprocess.run', side_effect=OSError):
                with self.assertRaises(FileCheckError):
                    store.save(page['id'], page['revision'], blank(), {})
            self.assertEqual(store.path(page['id']).read_bytes(), original)


if __name__ == '__main__':
    unittest.main()
