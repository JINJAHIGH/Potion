"""図の保存先と形式はネイティブダイアログの選択結果に限定する。"""

import base64
import http.client
import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from potion.diagram_export import DiagramExports, DiagramExportError, export_bytes
from potion.server import Server
from potion.storage import ConflictError, Store, fingerprint


def image_url(kind, size=(4, 3)):
    data = io.BytesIO()
    with Image.new('RGB', size, 'white') as picture:
        picture.save(data, kind)
    return f'data:image/{kind};base64,' + base64.b64encode(data.getvalue()).decode('ascii')


class DiagramExportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        # ファイル検査と原子的な置換は共有先と同じ経路で行う。
        shared = patch('potion.filesystem.is_shared', return_value=True)
        shared.start()
        self.addCleanup(shared.stop)
        self.store = Store(self.root)
        self.exports = DiagramExports(self.store)

    def choose(self, path):
        with patch('potion.export_dialog.choose_diagram', return_value=path):
            return self.exports.dispatch({'client': 'a', 'action': 'choose'})

    def write(self, target, data, client='a'):
        return self.exports.dispatch({'client': client, 'action': 'save', 'ticket': target['ticket'],
                                      'data': data, 'path': str(self.root / 'other.mmd')})

    def test_utf8_bytes_and_images_follow_native_selection_only(self):
        for ext, kind in [('mmd', 'mermaid'), ('Mermaid', 'mermaid'), ('png', 'png'),
                          ('JPG', 'jpeg'), ('jpeg', 'jpeg')]:
            with self.subTest(ext=ext):
                path = self.root / ('申請フロー.' + ext)
                path.write_bytes(b'previous')
                chosen = self.choose(path)
                self.assertEqual(chosen['format'], kind)
                data = 'flowchart TD\n A[受付] --> B[出荷]\n' if kind == 'mermaid' else image_url(kind)
                expected = data.encode('utf-8') if kind == 'mermaid' else base64.b64decode(data.split(',')[1])
                result = self.write(chosen, data)
                self.assertEqual(result['path'], str(path))
                self.assertEqual(path.read_bytes(), expected)
                self.assertEqual(self.store.exported[result['exportId']], (path, fingerprint(expected)))
        self.assertFalse((self.root / 'other.mmd').exists())

    def test_cancel_expiry_other_window_and_replay(self):
        path = self.root / '注文.mmd'
        self.assertEqual(self.choose(None), {'cancelled': True})
        target = self.choose(path)
        with self.assertRaises(DiagramExportError):
            self.write(target, '別画面', 'b')
        self.exports.dispatch({'action': 'cancel', 'ticket': target['ticket'], 'client': 'a'})
        with self.assertRaises(DiagramExportError):
            self.write(target, '取消後')
        pending = self.choose(path)
        with patch('potion.diagram_export.time.monotonic', return_value=float('inf')):
            with self.assertRaises(DiagramExportError):
                self.write(pending, '期限切れ')
        self.assertFalse(path.exists())
        target = self.choose(path)
        self.write(target, 'flowchart TD')
        with self.assertRaises(DiagramExportError):
            self.write(target, '再送')
        self.assertEqual(path.read_text(encoding='utf-8'), 'flowchart TD')

    def test_changed_created_or_removed_destination_is_preserved(self):
        path = self.root / '出荷.png'
        for previous, changed in [(None, b'new'), (b'old', b'changed'), (b'old', None)]:
            if previous:
                path.write_bytes(previous)
            target = self.choose(path)
            if changed:
                path.write_bytes(changed)
            else:
                path.unlink()
            with self.assertRaises(ConflictError):
                self.write(target, image_url('png'))
            self.assertEqual(path.read_bytes() if path.exists() else None, changed)

    def test_reject_mismatched_or_invalid_data_and_unsupported_extensions(self):
        for name in ['run.cmd', 'notes.potion.json', 'notes.md:stream.png']:
            with self.assertRaises(DiagramExportError):
                self.choose(self.root / name)
        for kind, data in [('png', image_url('jpeg')), ('jpeg', image_url('png').replace('png', 'jpeg')),
                           ('png', image_url('png', (8193, 1))), ('png', 'data:image/png;base64,AAAA'),
                           ('mermaid', ' '), ('mermaid', 'x' * 60001)]:
            with self.assertRaises(DiagramExportError):
                export_bytes(kind, data)

    def test_route_requires_authorization_before_showing_the_dialog(self):
        server = Server(self.store)
        worker = threading.Thread(target=server.serve_forever)
        worker.start()
        try:
            with patch('potion.export_dialog.choose_diagram', return_value=None) as choose:
                for token, expected in [('', 403), (server.token, 200)]:
                    connection = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=5)
                    try:
                        connection.request('POST', '/api/diagram-export',
                                           json.dumps({'action': 'choose', 'client': 'test'}),
                                           {'Origin': server.origin, 'X-Potion-Token': token})
                        result = connection.getresponse()
                        self.assertEqual(result.status, expected)
                        result.read()
                    finally:
                        connection.close()
                choose.assert_called_once()
        finally:
            server.shutdown()
            worker.join()
            server.server_close()
