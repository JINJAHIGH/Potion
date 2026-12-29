"""終了の保存確認と配布の事故防止を検証する。実VDIの確認とは区別する。"""
import tempfile
import unittest
import os
import sys
from pathlib import Path
from unittest.mock import patch
from potion.config import DEFAULTS, parse_config, config_text
from potion.release import publish, latest_version, launcher_text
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

    @unittest.skipUnless(os.name == 'nt', 'Windowsのランチャー試験')
    def test_fixed_launcher_uses_distribution_or_adjacent_cmd(self):
        args = SimpleNamespace(data_dir=None, no_tray=False, file='sample.md')
        with tempfile.TemporaryDirectory() as temporary, patch.object(sys, 'frozen', True, create=True):
            root = Path(temporary)
            folder = root / '起動用 & 100% ! %TEMP%'
            folder.mkdir()
            result = root / 'test.txt'
            with patch.dict(os.environ, POTION_TEST_RESULT=str(result)), \
                 patch.object(sys, 'executable', str(root / 'Potion.exe')):
                for path, name in [(root, 'local'), (folder, 'distribution')]:
                    (path / 'Potion_START.cmd').write_text(
                        f'@echo off\n>"%POTION_TEST_RESULT%" echo {name}-%PYINSTALLER_RESET_ENVIRONMENT%-%1\n',
                        encoding='ascii')
                restart_potion(args, str(folder))
                self.assertEqual(result.read_text().strip(), 'distribution-1-')
                restart_potion(args)
                self.assertEqual(result.read_text().strip(), 'local-1-')

    def test_missing_launcher_restarts_current_exe(self):
        args = SimpleNamespace(data_dir=None, no_tray=False)
        with patch('potion.app.subprocess.run', side_effect=FileNotFoundError()), \
             patch('potion.app.subprocess.Popen') as launch, \
             patch.object(sys, 'frozen', True, create=True), \
             self.assertLogs('potion', level='WARNING'):
            restart_potion(args)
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
            with patch('potion.release.__version__','0.1.4'):
                target=publish(exe,config)
                self.assertEqual(target.read_bytes(),b'test EXE')
                launcher=(root/'start/Potion_START.cmd').read_text(encoding='utf-8')
                self.assertIn('Potion_v0.1.4.exe',launcher)
                with self.assertRaises(ValueError): publish(exe,config)
            (root/'release/Potion_v0.1.10.exe').write_bytes(b'x')
            (root/'release/Potion_v0.1.9.exe').write_bytes(b'x')
            (root/'release/Potion_vinvalid.exe').write_bytes(b'x')
            self.assertEqual(latest_version(root/'release','0.1.3'),'0.1.10')

    def test_launcher_is_portable_and_has_no_policy_override(self):
        text=launcher_text()
        self.assertIn('%~dp0Potion.exe',text)
        self.assertEqual(text.splitlines()[-1], 'start "" "%~dp0Potion.exe"')
        self.assertNotIn('powershell',text.lower())
        self.assertNotIn('PotionLauncher',text)
        self.assertEqual(launcher_text(r'\\\\server\\共有 ! & 100%\\Potion.exe').splitlines()[-1],
                         r'start "" "\\\\server\\共有 ! & 100%%\\Potion.exe"')
        with self.assertRaises(ValueError):
            launcher_text('bad" & exit')
        native = Path(__file__).resolve().parents[1] / 'potion/native'
        self.assertNotIn('Intro', (native / 'PotionShell.cs').read_text(encoding='utf-8-sig'))
        self.assertNotIn('POTION_ANIMATION', (native / 'shell.ps1').read_text(encoding='utf-8-sig'))
        self.assertIn('100%%', launcher_text(Path(tempfile.gettempdir())/'100%/Potion.exe'))
