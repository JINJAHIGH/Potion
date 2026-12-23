"""共有経路を一時領域で模擬し、保存の失敗と復元を検証する。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from potion import filesystem as fs
from potion.storage import Store, blank, ConflictError

class SharedFilesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        remote = patch.object(fs, 'is_shared', return_value=True)
        remote.start(); self.addCleanup(remote.stop)
        shell = patch.object(fs, '_request', side_effect=AssertionError('PowerShell起動'))
        shell.start(); self.addCleanup(shell.stop)

    def test_roundtrip_and_failed_replace(self):
        path = self.root / '日本語.json'
        fs.write_file(path, b'original')
        with patch.object(fs.os, 'replace', side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                fs.write_file(path, b'changed')
        self.assertEqual(fs.read_file(path), b'original')
        self.assertEqual(list(self.root.glob('.potion-*')), [])
        self.assertEqual(fs.list_names(self.root, '*.json'), [{'name':path.name}])
        target = self.root / 'moved.json'
        fs.move_file(path, target)
        fs.write_file(path, b'other')
        with self.assertRaises(FileExistsError): fs.move_file(path, target)
        fs.remove_file(target)
        self.assertFalse(fs.inspect_path(target)['exists'])

    def test_store_restart_and_conflict(self):
        store = Store(self.root)
        page = store.create()
        doc = blank()
        doc['content'][0]['content'] = [{'type':'text', 'text':'共有保存試験'}]
        saved = store.save(page['id'], page['revision'], doc, {})
        self.assertEqual(Store(self.root).read(page['id'])['document'], doc)
        with self.assertRaises(ConflictError): store.save(page['id'], page['revision'], blank(), {})
        self.assertEqual(store.read(page['id'])['revision'], saved['revision'])

    def test_local_write_uses_shell(self):
        with patch.object(fs, 'is_shared', return_value=False), patch.object(fs, '_request') as shell:
            fs.write_file(self.root / 'local', b'test')
            self.assertEqual(shell.call_args.args[0]['mode'], 'write')

    def test_mixed_inspection_order(self):
        path = self.root / 'a'; path.write_bytes(b'a')
        local = dict(exists=False, file=False, length=0, reparse=False)
        with patch.object(fs, 'is_shared', side_effect=[True,False]), patch.object(fs, '_request', return_value=[local]):
            result = fs.inspect_paths([path, self.root / 'b'])
        self.assertTrue(result[0]['file']); self.assertEqual(result[1],local)

class DriveRoutingTests(unittest.TestCase):
    def test_unc_mapped_local_and_unknown(self):
        for path, kind, expected in [(r'\\server\share\vault',4,True), (r'Z:\vault',4,True), (r'C:\vault',3,False), (r'Z:\vault',1,False)]:
            with self.subTest(path=path,kind=kind), patch.object(fs.ctypes, 'windll') as dll:
                dll.kernel32.GetDriveTypeW.return_value = kind
                self.assertEqual(fs.is_shared(path),expected)
                self.assertTrue(dll.kernel32.GetDriveTypeW.call_args.args[0].endswith('\\'))

class ReadBoundaryTests(unittest.TestCase):
    def test_shared_read_rejects_reparse_and_oversize(self):
        for info in [dict(file=True,reparse=True,length=1),dict(file=True,reparse=False,length=50331649),dict(file=False,reparse=False,length=0)]:
            with patch.object(fs,'is_shared',return_value=True), patch.object(fs,'_inspect',return_value=info):
                with self.assertRaises(fs.FileCheckError): fs.read_file('unused')

    def test_access_denied_is_not_missing(self):
        with patch.object(fs,'is_shared',return_value=True), patch.object(fs.os,'lstat',side_effect=PermissionError):
            with self.assertRaises(PermissionError): fs.inspect_path('unused')
