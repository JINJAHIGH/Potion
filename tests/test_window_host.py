"""配布用の画面呼び出しを模擬する。実WebView2の表示はデスクトップ試験で確認する。"""
import base64
import io
import logging
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock, call

from potion.app import main
from potion.config import DEFAULTS
from potion.server import Lifecycle
from potion.window_host import WindowHost


class WindowHostTests(unittest.TestCase):
    def test_launcher_uses_only_parent_pipe(self):
        process = Mock(stdout=io.StringIO("ready\n"), stdin=io.StringIO())
        exe = Path("window") / "PotionWindow.exe"
        url = "http://127.0.0.1:19080/#sample-token"
        profile = Path("利用者のフォルダ")
        with patch("potion.window_host.subprocess.Popen", return_value=process) as start:
            host = WindowHost(exe, url, profile)
            self.assertEqual(start.call_args.args[0], [str(exe)])
            self.assertNotIn(url, str(start.call_args))
            host.send("show")
            host.send("open")
            with self.assertRaises(ValueError):
                host.send("show\nopen")
            lines = process.stdin.getvalue().splitlines()
            self.assertEqual(lines[0], url)
            self.assertEqual(base64.b64decode(lines[1]).decode("utf8"), str(profile))
            self.assertEqual(lines[2:], ["show", "open"])
            host.close()
            self.assertTrue(process.stdin.closed)
            self.assertTrue(process.stdout.closed)

    def test_failed_initialization_releases_pipes(self):
        process = Mock(stdout=io.StringIO("failed\n"), stdin=io.StringIO())
        with patch("potion.window_host.subprocess.Popen", return_value=process):
            with self.assertRaises(OSError):
                WindowHost(Path("PotionWindow.exe"), "test", Path("profile"))
        self.assertTrue(process.stdin.closed and process.stdout.closed)

    def test_native_window_handles_reveal_new_window_and_quit(self):
        with tempfile.TemporaryDirectory() as folder, \
                patch.dict(os.environ, {"LOCALAPPDATA": folder}), \
                patch.object(sys, "argv", ["Potion.exe", "--data-dir", folder]), \
                patch("potion.app.load_runtime_config", return_value=DEFAULTS), \
                patch("potion.app.Store"), patch("potion.app.Server") as server, \
                patch("potion.app.Desktop") as tray, patch("potion.app.open_host") as launch, \
                patch("potion.app.find_edge") as find_edge, patch("potion.app.setup_log", return_value=logging.NullHandler()):
            server.return_value.life = Lifecycle()
            server.return_value.life.touch("test")
            tray.return_value.poll.side_effect = ["show", "open", "force-quit"]
            self.assertEqual(main(), 0)
            find_edge.assert_not_called()
            launch.assert_called_once()
            tray.return_value.send.assert_any_call("native")
            self.assertEqual(launch.return_value.send.call_args_list, [call("show"), call("open")])
            launch.return_value.close.assert_called_once()
