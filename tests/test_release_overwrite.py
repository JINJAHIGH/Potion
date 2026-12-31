"""一時フォルダで同一版の公開と失敗時の保護を確認する。"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from potion import release


class ReleaseOverwriteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.exe = root / 'input.exe'
        self.exe.write_bytes(b'new')
        self.target = root / 'release' / f'Potion_v{release.__version__}.exe'
        self.launcher = root / 'start' / 'Potion.exe'
        self.config = {'リリース先フォルダ': str(self.target.parent), '配布用フォルダ': str(self.launcher.parent)}
        self.target.parent.mkdir()
        self.launcher.parent.mkdir()
        self.target.write_bytes(b'previous')
        # 共有先用の直接操作を、一時領域で模擬する。
        self.enterContext(patch('potion.filesystem.is_shared', return_value=True))

    def compile_launcher(self, command, *, cwd, check):
        self.assertTrue(check)
        self.assertIn('/out:' + str(cwd / 'Potion.exe'), command)
        (cwd / 'Potion.exe').write_bytes(b'launcher')

    def assert_unchanged(self):
        self.assertEqual(self.target.read_bytes(), b'previous')
        self.assertEqual(list(self.target.parent.iterdir()), [self.target])
        self.assertEqual(list(self.launcher.parent.iterdir()), [])

    def test_existing_sibling_and_settings_remain(self):
        legacy = self.target.with_suffix('')
        legacy.mkdir()
        settings = legacy / 'settings.txt'
        settings.write_bytes(b'keep')
        release.publish(self.exe, self.config, run=self.compile_launcher)
        self.assertEqual(self.target.read_bytes(), b'new')
        self.assertEqual(self.launcher.read_bytes(), b'launcher')
        self.assertEqual(settings.read_bytes(), b'keep')

    def test_replace_failure_preserves_release_and_discards_only_new_launcher(self):
        with patch('potion.release.os.replace', side_effect=PermissionError), self.assertRaises(PermissionError):
            release.publish(self.exe, self.config, run=self.compile_launcher)
        self.assert_unchanged()
        self.launcher.write_bytes(b'existing')
        with patch('potion.release.os.replace', side_effect=PermissionError), self.assertRaises(PermissionError):
            release.publish(self.exe, self.config)
        self.assertEqual(self.launcher.read_bytes(), b'existing')
        self.assertEqual(self.target.read_bytes(), b'previous')

    def test_launcher_failure_leaves_previous_release(self):
        with patch('potion.release.os.rename', side_effect=PermissionError), self.assertRaises(PermissionError):
            release.publish(self.exe, self.config, run=self.compile_launcher)
        self.assert_unchanged()

    def test_empty_executable_is_not_published(self):
        self.exe.write_bytes(b'')
        with self.assertRaises(ValueError):
            release.publish(self.exe, self.config, run=self.compile_launcher)
        self.assert_unchanged()

    def test_reparse_points_and_directories_are_not_replaced(self):
        for path in (self.target, self.launcher):
            for file, reparse in ((False, False), (True, True)):
                def inspect(name):
                    if name == path:
                        return dict(exists=True, file=file, reparse=reparse)
                    return dict(exists=True, file=True, reparse=False)

                with self.subTest(path=path, reparse=reparse), patch('potion.release.inspect_path', inspect):
                    with self.assertRaises(ValueError):
                        release.publish(self.exe, self.config, run=self.compile_launcher)
                    self.assert_unchanged()
