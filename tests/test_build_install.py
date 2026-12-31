"""開発用・検証用・リリース用の配置を隔離した一時フォルダで検証する。"""

import os
from pathlib import Path
import stat
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from scripts import build_install


class InstallTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='potion install ')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.dist = self.root / 'dist'
        self.executable = self.root / 'frozen/Potion.exe'
        self.target = self.dist / 'Potion.exe'
        self.stamp = self.dist / 'build-version.txt'
        self.runtime = self.dist / 'Potion_v1.2.3'
        for exe, value in [(self.target, b'old'), (self.executable, b'new')]:
            folder = exe.parent / self.runtime.name
            (folder / 'potion/web').mkdir(parents=True)
            exe.write_bytes(value)
            for name in ('WebView2Loader.dll', 'base_library.zip', 'potion/web/app.js'):
                (folder / name).write_bytes(value)
        self.stamp.write_bytes(b'1.2.3\n')
        (self.dist / 'Potion.zip').write_bytes(b'archive')
        (self.runtime / 'potion/web/settings.json').write_bytes(b'local')
        (self.runtime / 'extra').mkdir()
        (self.runtime / 'extra/user.txt').write_bytes(b'user')

    def install(self, *, release=False):
        return build_install.install_package(self.executable, self.dist, self.runtime.name,
                                             release=release, version='1.2.3')

    def contents(self):
        return {path.relative_to(self.root): path.read_bytes() if path.is_file() else None
                for path in self.root.rglob('*')}

    def test_same_version_keeps_unrelated_files_and_nested_settings(self):
        expected = self.contents()
        expected = {path: value if value != b'old' else b'new' for path, value in expected.items()
                    if path.parts[0] != 'frozen' or len(path.parts) == 1}
        with self.install() as installed:
            self.assertEqual(installed, self.target)
        self.assertEqual(self.contents(), expected)

    def test_release_does_not_replace_development_runtime(self):
        with self.install(release=True):
            self.assertEqual(self.target.read_bytes(), b'new')
        self.assertEqual((self.runtime / 'WebView2Loader.dll').read_bytes(), b'old')
        self.assertEqual((self.runtime / 'extra/user.txt').read_bytes(), b'user')

    def test_failed_publication_restores_previous_exe_and_exact_stamp(self):
        self.stamp.write_bytes(b'1.2.2\r\n')
        before = self.contents()
        for release in (True, False):
            with self.subTest(release=release):
                with self.assertRaisesRegex(OSError, 'publish'), self.install(release=release):
                    self.assertEqual(self.target.read_bytes(), b'new')
                    self.assertEqual(self.stamp.read_bytes(), b'1.2.3\n')
                    raise OSError('publish')
                self.assertEqual(self.contents(), before)

    def test_interrupted_stage_without_previous_stamp(self):
        self.stamp.unlink()
        before = self.contents()
        with self.assertRaises(KeyboardInterrupt), self.install():
            raise KeyboardInterrupt
        self.assertEqual(self.contents(), before)

    def test_failed_rollback_retains_backups_and_keeps_settings_out_of_frozen(self):
        original = Path.rename
        settings = self.runtime / 'potion/web/settings.json'

        def locked(path, target):
            if path == settings:
                raise PermissionError('locked')
            return original(path, target)

        with patch.object(Path, 'rename', locked), self.assertRaisesRegex(OSError, '退避先'), self.install():
            raise OSError('publish')
        backup, = self.dist.glob('.potion-install-*')
        self.assertEqual((backup / 'Potion.exe').read_bytes(), b'old')
        self.assertEqual((backup / self.runtime.name / 'base_library.zip').read_bytes(), b'old')
        self.assertEqual(settings.read_bytes(), b'local')
        self.assertFalse(list(self.executable.parent.rglob('settings.json')))

    def test_stamp_write_failure_restores_exe_and_files(self):
        before = self.contents()
        with patch.object(build_install, 'atomic_write', side_effect=PermissionError), \
                self.assertRaises(PermissionError), self.install():
            self.fail('版番号の書き込み失敗後は配布しない')
        self.assertEqual(self.contents(), before)

    @unittest.skipUnless(os.name == 'nt', 'Windows の共有モードを使用')
    def test_open_target_blocks_replacement(self):
        before = self.contents()
        with self.target.open('rb'), self.assertRaises(PermissionError), self.install():
            self.fail('使用中の本体を変更しない')
        self.assertEqual(self.contents(), before)

    def test_unknown_directory_and_file_collisions_are_preserved(self):
        (self.runtime / 'potion/web/app.js').unlink()
        (self.runtime / 'potion/web/app.js').mkdir()
        for conflict in ('type', 'unknown'):
            with self.subTest(conflict=conflict):
                if conflict == 'unknown':
                    (self.runtime / 'WebView2Loader.dll').unlink()
                before = self.contents()
                with self.assertRaises(ValueError), self.install():
                    self.fail('既存フォルダの内容を破棄しない')
                self.assertEqual(self.contents(), before)

    def test_reparse_point_is_rejected_before_replacement(self):
        original = Path.lstat

        def lstat(path):
            data = original(path)
            if path == self.runtime:
                return SimpleNamespace(st_mode=data.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return data

        before = self.contents()
        with patch.object(Path, 'lstat', lstat), self.assertRaises(ValueError), self.install():
            self.fail('ジャンクションを使用しない')
        self.assertEqual(self.contents(), before)
