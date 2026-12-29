"""終了の保存確認と配布の事故防止を検証する。実VDIの確認とは区別する。"""
import tempfile
import unittest
import os
import sys
from pathlib import Path
from unittest.mock import patch
from potion.config import DEFAULTS, parse_config, config_text
from potion.release import publish, latest_version, launcher_path
from potion.server import Lifecycle
from potion.server import Server
from potion.app import main, restart_potion
from types import SimpleNamespace


class ExitTests(unittest.TestCase):
    def test_restart_releases_tray_and_store_before_launch(self):
        with tempfile.TemporaryDirectory() as folder, \
             patch.dict(os.environ, {'LOCALAPPDATA': folder}), \
             patch.object(sys, 'argv', ['potion', '--data-dir', folder]), \
             patch('potion.app.load_runtime_config', return_value=DEFAULTS), \
             patch('potion.app.open_host', return_value=None), \
             patch('potion.app.find_edge', return_value='edge'), \
             patch('potion.app.launch_edge'), patch('potion.app.Desktop') as desktop, \
             patch('potion.app.Store') as store, patch('potion.app.Server') as server, \
             patch('potion.app.restart_potion') as restart:
            server.return_value.life = Lifecycle()
            desktop.return_value.poll.side_effect = ['restart']
            def check_closed(args, distribution):
                self.assertEqual(distribution, DEFAULTS['配布用フォルダ'])
                desktop.return_value.close.assert_called_once()
                store.return_value.close.assert_called_once()
                server.return_value.server_close.assert_called_once()
            restart.side_effect = check_closed
            self.assertEqual(main(), 0)
            restart.assert_called_once()

    def test_restart_command_preserves_options_without_reopening_file(self):
        args = SimpleNamespace(data_dir=Path('試験 領域'), no_tray=True, file='sample.md')
        with patch('potion.app.subprocess.Popen') as launch, \
             patch.dict(os.environ, {'POTION_READY_EVENT': 'old'}), \
             patch.object(sys, 'frozen', True, create=True):
            restart_potion(args)
            options = ['--data-dir', str(args.data_dir.absolute()), '--no-tray']
            self.assertEqual(launch.call_args.args[0], [sys.executable, *options])
            env = launch.call_args.kwargs['env']
            self.assertEqual(env['PYINSTALLER_RESET_ENVIRONMENT'], '1')
            self.assertNotIn('POTION_READY_EVENT', env)
            sys.frozen = False
            restart_potion(args)
            source = Path(__file__).resolve().parents[1] / 'potion.py'
            self.assertEqual(launch.call_args.args[0], [sys.executable, str(source), *options])

    def test_fixed_launcher_uses_distribution_or_current_exe(self):
        args = SimpleNamespace(data_dir=None, no_tray=False, file='sample.md')
        with tempfile.TemporaryDirectory() as temporary, patch.object(sys, 'frozen', True, create=True), \
             patch('potion.app.subprocess.Popen') as launch:
            root = Path(temporary)
            folder = root / '起動用 & 100% ! %TEMP%'
            with patch.object(sys, 'executable', str(root / 'Potion_v0.1.4.exe')):
                restart_potion(args, str(folder))
                self.assertEqual(launch.call_args.args[0], [str(folder / 'Potion.exe')])
                self.assertEqual(launch.call_args.kwargs['env']['PYINSTALLER_RESET_ENVIRONMENT'], '1')
                restart_potion(args)
                self.assertEqual(launch.call_args.args[0], [sys.executable])

    def test_missing_launcher_restarts_current_exe(self):
        args = SimpleNamespace(data_dir=None, no_tray=False)
        with patch('potion.app.subprocess.Popen', side_effect=[FileNotFoundError(), None]) as launch, \
             patch.object(sys, 'frozen', True, create=True), \
             self.assertLogs('potion', level='WARNING'):
            restart_potion(args, 'unavailable')
            self.assertEqual(launch.call_args.args[0], [sys.executable])

    def test_second_exit_requests_confirmation_before_forced_exit(self):
        def server(store, **options):
            instance = Server(store, **options)
            instance.life.touch('unresponsive')
            return instance
        with tempfile.TemporaryDirectory() as temporary, \
             patch.dict(os.environ, {'LOCALAPPDATA':temporary}), \
             patch.object(sys,'argv',['potion','--data-dir',temporary]), \
             patch('potion.app.open_host', return_value=None), \
             patch('potion.app.find_edge',return_value='edge'), \
             patch('potion.app.launch_edge'), \
             patch('potion.app.Server',side_effect=server), \
             patch('potion.app.Desktop') as desktop:
            desktop.return_value.poll.side_effect=['quit','quit','force-quit']
            self.assertEqual(main(),0)
            commands=[call.args[0] for call in desktop.return_value.send.call_args_list]
            self.assertEqual([c for c in commands if c in ('waiting','confirm-exit')],['waiting','confirm-exit'])
            desktop.return_value.close.assert_called_once()

    def test_all_windows_must_acknowledge_and_cancel_preserves_running(self):
        life = Lifecycle()
        life.touch('a'); life.touch('b')
        life.request_exit(); request = life.exit_id
        life.acknowledge_exit('a', request)
        self.assertFalse(life.can_exit())
        life.acknowledge_exit('b', request, cancel=True)
        self.assertFalse(life.can_exit())
        self.assertIsNone(life.exit_id)
        life.request_exit()
        with self.assertRaises(ValueError): life.acknowledge_exit('b', request)
        life.acknowledge_exit('a', life.exit_id)
        life.acknowledge_exit('b', life.exit_id)
        self.assertTrue(life.can_exit())

    def test_no_window_can_exit_but_silent_window_cannot(self):
        life = Lifecycle(); life.request_exit()
        self.assertTrue(life.can_exit())
        life.touch('silent')
        self.assertFalse(life.can_exit())
        life.touch('silent', True)
        self.assertTrue(life.can_exit())


class ReleaseTests(unittest.TestCase):
    def test_retired_intro_is_ignored_only_for_legacy_boolean_settings(self):
        self.assertNotIn('起動アニメーション', DEFAULTS)
        self.assertNotIn('端末作業フォルダ', DEFAULTS)
        self.assertEqual(parse_config(r'端末作業フォルダ = r"D:\PotionWork"'), {})
        for old in (True,False):
            self.assertEqual(parse_config(f'起動アニメーション = {old!r}\n通知領域に常駐 = True'),
                             {'通知領域に常駐': True})
        with self.assertRaises(ValueError):
            parse_config('起動アニメーション = "false"')

    def test_literal_config_rejects_execution_unknown_keys_and_bad_types(self):
        self.assertEqual(parse_config(config_text(DEFAULTS)), DEFAULTS)
        for source in ['import os', '通知領域に常駐 = 1', '保存先フォルダ = "relative"',
                       '更新確認間隔秒 = 0', '秘密 = "x"', '保存先フォルダ = str(1)']:
            with self.subTest(source=source), self.assertRaises(ValueError): parse_config(source)

    def test_publish_version_is_immutable_and_launcher_is_written_last(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary); exe=root/'input.exe'; exe.write_bytes(b'test EXE')
            config={**DEFAULTS,'リリース先フォルダ':str(root/'release'), '配布用フォルダ':str(root/'start')}
            for version in ('0.1.4', '0.1.9'):
                folder = root / f'Potion_v{version}' / 'nested'
                folder.mkdir(parents=True)
                (folder/'runtime.dll').write_text(version)
            with patch('potion.release.__version__','0.1.4'):
                target=publish(exe,config)
                self.assertEqual(target.read_bytes(),b'test EXE')
                self.assertEqual((root/'release/Potion_v0.1.4/nested/runtime.dll').read_text(), '0.1.4')
                launcher = root / 'start/Potion.exe'
                self.assertEqual(launcher.read_bytes()[:2], b'MZ')
                with self.assertRaises(ValueError): publish(exe,config)
            launcher.write_bytes(b'existing launcher')
            with patch('potion.release.__version__','0.1.9'), patch('potion.release.build_launcher') as compile_exe:
                publish(exe, config)
                compile_exe.assert_not_called()
                self.assertEqual(launcher.read_bytes(), b'existing launcher')
                self.assertEqual((root/'release/Potion_v0.1.9/nested/runtime.dll').read_text(), '0.1.9')
            (root/'release/Potion_v0.1.10.exe').write_bytes(b'x')
            (root/'release/Potion_vinvalid.exe').write_bytes(b'x')
            self.assertEqual(latest_version(root/'release','0.1.3'),'0.1.10')

    def test_launcher_path_is_shared_with_restart(self):
        path = Path(tempfile.gettempdir()) / '配布 & % !' / 'Potion.exe'
        args = SimpleNamespace(data_dir=None, no_tray=False)
        with patch.dict(os.environ, POTION_LAUNCHER=str(path), POTION_READY_EVENT='old'), \
             patch.object(sys, 'frozen', True, create=True), patch('potion.app.subprocess.Popen') as launch:
            self.assertEqual(launcher_path(), path)
            restart_potion(args)
            self.assertEqual(launch.call_args.args[0], [str(path)])
            self.assertNotIn('POTION_READY_EVENT', launch.call_args.kwargs['env'])
            self.assertNotIn('POTION_LAUNCHER', launch.call_args.kwargs['env'])
