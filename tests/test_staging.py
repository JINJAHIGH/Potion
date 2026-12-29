"""ビルド出力を確認し、StageOnlyでは既存の配布先も保護する。"""
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).absolute().parents[1]


class StagingTests(unittest.TestCase):
    def test_staging_creates_reviewable_package_without_touching_dist(self):
        self.check_build(stage_only=True)

    def test_release_publishes_executable_with_resources(self):
        self.check_build(stage_only=False)

    def check_build(self, stage_only):
        sys.path.insert(0, str(ROOT/'scripts'))
        self.addCleanup(lambda: sys.path.remove(str(ROOT/'scripts')))
        spec = importlib.util.spec_from_file_location('potion_build_test', ROOT/'scripts/build.py')
        build = importlib.util.module_from_spec(spec); spec.loader.exec_module(build)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ('dist', 'build/package', 'build/frozen', 'build/defaults/window', 'potion/web'):
                (root/name).mkdir(parents=True, exist_ok=True)
            (root/'dist/Potion.exe').write_bytes(b'previous executable')
            (root/'dist/build-version.txt').write_text('0.1.1\n')
            package = root/'build/frozen'
            (root/'build/defaults/window/WebView2Loader.dll').write_bytes(b'loader')
            if stage_only:
                package = package/'Potion'
                (package/'Potion_v0.1.2').mkdir(parents=True)
                (package/'Potion_v0.1.2/WebView2Loader.dll').write_bytes(b'loader')
                (package/'Potion_v0.1.2/base_library.zip').write_bytes(b'python')
            (package/'Potion.exe').write_bytes(b'staged executable')
            for name in ('README.md', 'potion_config.example.py', 'LICENSE', 'potion/web/THIRD_PARTY_LICENSES.txt'):
                (root/name).write_text('separate')
            external_zip = root/'dist/Potion-0.1.2.zip'
            external_zip.write_bytes(b'external')
            args = ['build', '--stage-only'] if stage_only else ['build', '--mode', 'Release']
            def inspect(path):
                self.assertEqual(path, root/'dist/build-version.txt')
                return {'exists': path.exists(), 'file': path.is_file()}
            with patch.object(build, 'ROOT', root), patch.object(build, '__version__', '0.1.2'), \
                 patch.object(build, 'load_config', return_value={}), \
                 patch.object(build, 'inspect_path', side_effect=inspect), \
                 patch.object(build, 'ensure_directories', side_effect=lambda paths: [p.mkdir(parents=True, exist_ok=True) for p in paths]), \
                 patch.object(build, 'check_release'), \
                 patch.object(build, 'publish') as publish, \
                 patch.object(build, 'build_webview', return_value=root/'build/defaults/window') as window, \
                 patch.object(build, 'verify_runtime_sources'), \
                 patch.object(build, 'verify_sources') as verify_sources, \
                 patch.object(build.subprocess, 'run', return_value=SimpleNamespace(stdout='Potion 0.1.2\n')) as run, \
                 patch.object(sys, 'argv', args):
                build.main()
                verify_sources.assert_called_once_with(root)
                window.assert_called_once_with(root)
                command = next(call.args[0] for call in run.call_args_list if 'PyInstaller' in call.args[0])
                bundled = {arg for arg in command if arg.endswith(':_MEIHost/window')}
                self.assertEqual(bundled, {str(window.return_value/name) + ':_MEIHost/window'
                                           for name in build.WINDOW_FILES if name != build.LOADER})
                if stage_only:
                    self.assertIn('--onedir', command)
                    self.assertEqual(command[command.index('--contents-directory') + 1], 'Potion_v0.1.2')
                else:
                    self.assertIn('--onefile', command)
                    self.assertFalse(any('WebView2Loader.dll' in item for item in command))
                self.assertIn(str(root/'potion/excel_presets.json') + ':potion', command)
                self.assertIn(str(root/'potion/web/*.js') + ':potion/web', command)
                self.assertNotIn(str(root/'potion/web') + ':potion/web', command)
                data = [command[i+1].rsplit(':', 1)[0] for i, arg in enumerate(command) if arg == '--add-data']
                self.assertFalse(any('license' in Path(path).name.lower() for path in data))
                self.assertNotIn(str(root/'build/defaults/potion_config.py') + ':.', command)
                self.assertEqual(run.call_args.args[0], [str(package/'Potion.exe'), '--version'])
            self.assertEqual(external_zip.read_bytes(), b'external')
            outputs = {'Potion.exe', 'Potion_v0.1.2', 'build-version.txt'}
            output = root/('build/package' if stage_only else 'dist')
            self.assertEqual((output/'Potion_v0.1.2/WebView2Loader.dll').read_bytes(), b'loader')
            if stage_only:
                self.assertEqual((output/'Potion_v0.1.2/base_library.zip').read_bytes(), b'python')
                publish.assert_not_called()
                self.assertEqual((root/'dist/Potion.exe').read_bytes(), b'previous executable')
                self.assertEqual((root/'dist/build-version.txt').read_text(), '0.1.1\n')
                self.assertEqual({p.name for p in (root/'dist').iterdir()},
                                 {'Potion.exe', 'build-version.txt', external_zip.name})
                self.assertEqual({p.name for p in (root/'build/package').iterdir()}, outputs)
                self.assertEqual((root/'build/package/build-version.txt').read_text(), '0.1.2\n')
            else:
                self.assertEqual([p.name for p in (output/'Potion_v0.1.2').iterdir()], ['WebView2Loader.dll'])
                publish.assert_called_once_with(root/'dist/Potion.exe', {})
                self.assertEqual((root/'dist/Potion.exe').read_bytes(), b'staged executable')
                self.assertEqual((root/'dist/build-version.txt').read_text(), '0.1.2\n')
                self.assertEqual({p.name for p in (root/'dist').iterdir()}, outputs | {external_zip.name})
                self.assertEqual(list((root/'build/package').iterdir()), [])
