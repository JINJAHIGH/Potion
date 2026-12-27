"""StageOnlyが配布先の版・EXEを変更しないことを検証する。"""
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
        sys.path.insert(0, str(ROOT/'scripts'))
        self.addCleanup(lambda: sys.path.remove(str(ROOT/'scripts')))
        spec = importlib.util.spec_from_file_location('potion_build_test', ROOT/'scripts/build.py')
        build = importlib.util.module_from_spec(spec); spec.loader.exec_module(build)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ('dist', 'build/package', 'potion/web', 'licenses'):
                (root/name).mkdir(parents=True, exist_ok=True)
            (root/'dist/Potion.exe').write_bytes(b'previous executable')
            (root/'dist/build-version.txt').write_text('0.1.1\n')
            (root/'build/package/Potion.exe').write_bytes(b'staged executable')
            (root/'potion/web/THIRD_PARTY_LICENSES.txt').write_text('notices')
            def launcher(target):
                (target/'Potion_START.cmd').write_text('launcher')
                (target/'Potion_START.NOTICE.txt').write_text('notice')
            def inspect(path):
                return {'exists': path.exists(), 'file': path.is_file()}
            with patch.object(build, 'ROOT', root), patch.object(build, '__version__', '0.1.2'), \
                 patch.object(build, 'load_config', return_value={}), \
                 patch.object(build, 'inspect_path', side_effect=inspect), \
                 patch.object(build, 'ensure_directories', side_effect=lambda paths: [p.mkdir(parents=True, exist_ok=True) for p in paths]), \
                 patch.object(build, 'list_files', return_value=[]), \
                 patch.object(build, 'write_launcher', side_effect=launcher), \
                 patch.object(build, 'build_webview', return_value=root/'build/defaults/window') as window, \
                 patch.object(build, 'verify_runtime_sources'), \
                 patch.object(build, 'verify_sources') as verify_sources, \
                 patch.object(build.subprocess, 'run', return_value=SimpleNamespace(stdout='Potion 0.1.2\n')) as run, \
                 patch.object(sys, 'argv', ['build', '--stage-only']):
                build.main()
                verify_sources.assert_called_once_with(root)
                window.assert_called_once_with(root)
                command = next(call.args[0] for call in run.call_args_list if 'PyInstaller' in call.args[0])
                bundled = {arg for arg in command if arg.endswith(':window')}
                self.assertEqual(bundled, {str(window.return_value/name) + ':window' for name in build.WINDOW_FILES})
            self.assertEqual((root/'dist/Potion.exe').read_bytes(), b'previous executable')
            self.assertEqual((root/'dist/build-version.txt').read_text(), '0.1.1\n')
            self.assertEqual((root/'build/package/build-version.txt').read_text(), '0.1.2\n')
            self.assertTrue((root/'build/package/Potion-0.1.2.zip').is_file())
