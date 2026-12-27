"""SDKの検証、同梱対象、再ビルドをネットワーク接続なしで確認する。"""
import hashlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from scripts import build_webview as host


class WebViewBuildTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.cache = self.root / 'build/nuget' / host.PACKAGE
        (self.root / 'licenses').mkdir()
        payload = io.BytesIO()
        with zipfile.ZipFile(payload, 'w') as package:
            for name in ('LICENSE.txt', 'NOTICE.txt'):
                package.writestr(name, name + ' \r\n')
                (self.root / 'licenses' / ('WebView2-' + name)).write_bytes((name + '\n').encode())
            for name in host.ASSEMBLIES:
                package.writestr('lib/net462/' + name, name)
            package.writestr('runtimes/win-x64/native/WebView2Loader.dll', b'x64')
            package.writestr('runtimes/win-x86/native/WebView2Loader.dll', b'x86')
            package.writestr('unneeded.dll', b'not distributed')
        self.package = payload.getvalue()

    def test_rejects_unverified_download_and_cache(self):
        with patch.object(host.urllib.request, 'urlopen', return_value=io.BytesIO(self.package)) as download:
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                host.sdk_bytes(self.root)
            self.assertFalse(self.cache.exists())
            self.cache.parent.mkdir(parents=True)
            self.cache.write_bytes(self.package)
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                host.sdk_bytes(self.root)
            download.assert_called_once_with(host.URL, timeout=60)

    def test_cache_builds_x64_host_and_checks_notices(self):
        def compile_host(args, cwd, check):
            self.assertEqual(cwd, self.root)
            self.assertTrue(check)
            self.assertIn('/target:winexe', args)
            self.assertIn('/platform:x64', args)
            self.assertIn(str(self.root / 'scripts/PotionWindow.cs'), args)
            self.assertIn(str(self.root / 'scripts/PotionFrame.cs'), args)
            executable = Path(next(arg[5:] for arg in args if arg.startswith('/out:')))
            for name in host.ASSEMBLIES:
                self.assertIn('/reference:' + str(executable.parent / name), args)
                self.assertEqual((executable.parent / name).read_bytes(), name.encode())
            executable.write_bytes(b'host')

        with patch.object(host, 'SHA256', hashlib.sha256(self.package).hexdigest()), \
             patch.object(host.urllib.request, 'urlopen', return_value=io.BytesIO(self.package)) as download, \
             patch.object(host.subprocess, 'run', side_effect=compile_host) as compiler:
            output = host.build_webview(self.root)
            self.assertEqual(output, self.root / 'build/defaults/window')
            self.assertEqual({path.name for path in output.iterdir()}, set(host.WINDOW_FILES))
            self.assertEqual((output / host.LOADER).read_bytes(), b'x64')
            self.assertEqual(self.cache.read_bytes(), self.package)
            self.assertEqual(host.sdk_bytes(self.root), self.package)
            (self.root / 'licenses/WebView2-NOTICE.txt').write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'WebView2-NOTICE'):
                host.build_webview(self.root)
            download.assert_called_once()
            compiler.assert_called_once()
