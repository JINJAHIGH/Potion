"""Windowsの起動リンクと既定アプリ候補。実際の既定アプリを変更しない。"""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from potion import explorer
from potion.filesystem import FileCheckError, LocalReader, local_reader, read_file
from potion.external import ExternalFiles
from potion.file_requests import FileRequests, link_code
from potion.importing import ImportFailure
from potion.server import Server
from potion.storage import Store


class HandlersTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.code = 'POT-' + 'a' * 32 + '-' + 'b' * 32
        self.link = 'potion://open/' + self.code

    def test_only_potion_ids_accepted(self):
        self.assertEqual(link_code(self.link.upper()), self.code)
        for value in ['https://open/' + self.code, 'potion://open/C:/private.md',
                      self.link + '?action=edit', self.link + '/../', self.link + '\n',
                      'potion://open/%2e%2e', 'potion://open/--data-dir']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                link_code(value)

    def test_reuse_local_reader_and_recover_after_failed_request(self):
        reader = LocalReader()
        self.addCleanup(reader.close)
        context = local_reader.set(reader)
        self.addCleanup(local_reader.reset, context)
        path = self.root / '資料 [$1] & 読込み.md'
        path.write_bytes(b'first')
        self.assertEqual(read_file(path), b'first')
        started = reader.process
        path.write_bytes(b'second')
        self.assertEqual(read_file(path), b'second')
        self.assertIs(reader.process, started)
        with self.assertRaises(FileCheckError):
            read_file(path, limit=5)
        self.assertIsNotNone(started.poll())
        self.assertEqual(read_file(path), b'second')
        self.assertIsNot(reader.process, started)

    def test_link_handoff_and_queue(self):
        receiver = FileRequests(self.root)
        self.addCleanup(receiver.close)
        sender = FileRequests(self.root)
        self.addCleanup(sender.close)
        receiver.start()
        self.assertTrue(sender.forward(self.link))
        self.assertTrue(sender.forward(self.root / '引継.md'))
        link, path = receiver.take()
        self.assertEqual((link, path), (self.link, self.root / '引継.md'))
        with patch('potion.filesystem.is_shared', return_value=True):
            server = Server(Store(self.root))
            self.addCleanup(server.server_close)
            server.open_external(link)
            self.assertTrue(server.incoming.is_set())
            self.assertEqual(server.external.open({'queued': True}), {'code': self.code})

    def test_shared_store_is_not_an_external_overwrite_target(self):
        files = ExternalFiles(self.root / 'personal', shared_root=self.root / 'shared')
        files.enqueue(self.root / 'personal' / '..' / 'shared' / 'workspace.json')
        with self.assertRaisesRegex(ImportFailure, '共有保管庫'):
            files.open({'queued': True})

    def test_only_registers_user_handlers(self):
        import winreg
        (self.root / 'PotionOpen.exe').write_bytes(b'launcher')
        with patch.object(sys, 'frozen', True, create=True), patch.object(sys, '_MEIPASS', self.root, create=True), \
                patch('potion.config.user_root', return_value=self.root), \
                patch('potion.filesystem.is_shared', return_value=True), \
                patch.object(winreg, 'OpenKey', side_effect=FileNotFoundError), \
                patch.object(winreg, 'CreateKey') as create, patch.object(winreg, 'SetValueEx') as write, \
                patch('ctypes.windll.shell32.SHChangeNotify'), patch('os.startfile') as settings:
            explorer.register_handlers(self.root, settings=True)
            self.assertTrue(all(call.args[0] == winreg.HKEY_CURRENT_USER for call in create.call_args_list))
            self.assertFalse(any('UserChoice' in call.args[1] for call in create.call_args_list))
            values = [call.args[-1] for call in write.call_args_list]
            self.assertIn(explorer.MARKDOWN, values)
            self.assertIn(explorer.LINK, values)
            for kind in ('md', 'link'):
                self.assertIn(f'"{self.root / "handlers/PotionOpen.exe"}" {kind} "%1"', values)
            settings.assert_called_once_with('ms-settings:defaultapps?registeredAppUser=Jinjahigh.Potion')
