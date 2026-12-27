"""Windowsのファイル起動経路。実際のエクスプローラー設定には触れない。"""
import logging
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import call, patch

from potion import explorer
from potion.app import main
from potion.config import DEFAULTS
from potion.file_requests import FileRequests
from potion.server import Lifecycle

ROOT = Path(__file__).absolute().parents[1]


@unittest.skipUnless(os.name == "nt", "Windowsの通知領域と共有メモリ")
class OpenFileTests(unittest.TestCase):
    def test_registration_command_works_without_tray_and_only_removes_this_exe(self):
        for flag, status, expected in [('register', 'add', 'add'), ('register', 'remove', None),
                                       ('unregister', 'update', None), ('unregister', 'remove', 'remove')]:
            with patch.object(sys, 'argv', ['Potion.exe', '--' + flag + '-open-with']), \
                    patch.object(explorer, 'status', return_value=status), patch.object(explorer, 'change') as change:
                self.assertEqual(main(), 0)
                self.assertEqual(change.call_args_list, [call(expected)] if expected else [])

    def test_handoff_keeps_paths_in_order_and_separates_workspaces(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            receiver = FileRequests(root)
            sender = FileRequests(root)
            other = FileRequests(root / "other")
            first = root / "手順 & 100%.md"
            second = root / "別のファイル.txt"
            try:
                self.assertFalse(sender.forward(first))
                receiver.start()
                self.assertFalse(other.forward(first))
                self.assertTrue(sender.forward(first))
                # 実際に別のプロセスから渡す。Edgeの起動や保存は行わない。
                script = (
                    "import sys\nfrom pathlib import Path\n"
                    "from potion.file_requests import FileRequests\n"
                    "sender = FileRequests(Path(sys.argv[1]))\n"
                    "assert sender.forward(Path(sys.argv[2]))\n"
                    "sender.close()\n"
                )
                subprocess.run([sys.executable, "-c", script, root, second], cwd=ROOT,
                               check=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
                self.assertEqual(receiver.take(), [first, second])
                self.assertEqual(receiver.take(), [])
                with self.assertRaises(ValueError):
                    sender.forward(root / "invalid\nname.txt")
                for _ in range(32):
                    sender.forward(first)
                with self.assertRaises(ValueError):
                    sender.forward(second)
                self.assertEqual(receiver.take(), [first] * 32)
            finally:
                receiver.close()
                try:
                    self.assertFalse(sender.forward(first))
                finally:
                    sender.close()
                    other.close()

    def test_launch_and_tray_use_the_same_queue_then_reveal_existing_window(self):
        with tempfile.TemporaryDirectory() as folder, \
                patch.dict(os.environ, {"LOCALAPPDATA": folder}), \
                patch("potion.app.setup_log", return_value=logging.NullHandler()), \
                patch("potion.app.load_runtime_config", return_value=DEFAULTS), \
                patch("potion.app.Store"), patch("potion.app.Server") as server, \
                patch("potion.app.open_host", return_value=None), \
                patch("potion.app.find_edge", return_value="edge"), \
                patch("potion.app.launch_edge") as launch, \
                patch("potion.app.Desktop") as desktop, \
                patch("potion.app.explorer.status", return_value="add"):
            root = Path(folder)
            first = root / "手順書.md"
            second = root / "画面 02.txt"
            forwarded = root / "追加.md"
            server.return_value.life = Lifecycle()
            server.return_value.life.touch("active")

            def another_launch(*args):
                with patch.object(sys, "argv", ["Potion.exe", "--data-dir", folder, "--", str(forwarded)]):
                    self.assertEqual(main(), 0)

            launch.side_effect = another_launch
            desktop.return_value.poll.side_effect = ["file:" + str(second), "force-quit"]
            with patch.object(sys, "argv", ["Potion.exe", "--data-dir", folder, "--", str(first)]):
                self.assertEqual(main(), 0)
            self.assertEqual(server.return_value.open_external.call_args_list,
                             [call(first), call(forwarded), call(second)])
            launch.assert_called_once()
            desktop.return_value.send.assert_any_call("show")

    def test_registration_is_per_user_and_quotes_the_exe_and_argument(self):
        import winreg
        exe = r"C:\Apps & Tools\手順書 Potion\Potion.exe"
        with patch.object(sys, "frozen", True, create=True), patch.object(sys, "executable", exe), \
                patch.object(winreg, "OpenKey", side_effect=FileNotFoundError), \
                patch.object(winreg, "CreateKey") as create, \
                patch.object(winreg, "SetValueEx") as set_value, \
                patch("ctypes.windll.shell32.SHChangeNotify"):
            explorer.change("add")
            self.assertEqual(create.call_args_list[0], call(winreg.HKEY_CURRENT_USER, explorer.VERB))
            self.assertEqual(set_value.call_args.args[-1], f'"{exe}" -- "%1"')
            self.assertIn("Potionで開く", [c.args[-1] for c in set_value.call_args_list])

    def test_remove_checks_the_owner_and_never_removes_sibling_keys(self):
        import winreg
        with patch.object(winreg, "OpenKey"), patch.object(winreg, "QueryValueEx") as read, \
                patch.object(winreg, "DeleteKey") as delete, \
                patch("ctypes.windll.shell32.SHChangeNotify"):
            read.return_value = ("other", winreg.REG_SZ)
            with self.assertRaises(ValueError):
                explorer.change("remove")
            delete.assert_not_called()
            read.side_effect = [(explorer.OWNER, winreg.REG_SZ), (explorer.targets()[0], winreg.REG_SZ)]
            explorer.change("remove")
            self.assertEqual(delete.call_args_list, [
                call(winreg.HKEY_CURRENT_USER, explorer.VERB + r"\command"),
                call(winreg.HKEY_CURRENT_USER, explorer.VERB),
            ])
