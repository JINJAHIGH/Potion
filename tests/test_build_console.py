"""実端末に触れず、表示幅・一時行・終了演出のフレームを確認する。"""

import io
import os
import re
import unittest
from unittest.mock import patch

from potion import __version__
from scripts import build_console as display


class Terminal(io.StringIO):
    def isatty(self):
        return True


class BuildConsoleTests(unittest.TestCase):
    def setUp(self):
        self.output = Terminal()
        self.enterContext(patch("sys.stdout", self.output))
        self.enterContext(patch("sys.stdin", Terminal()))
        self.enterContext(patch.dict(os.environ, TERM="xterm"))
        os.environ.pop("NO_COLOR", None)
        self.enterContext(patch.object(display.Console, "enable_vt", return_value=True))
        self.size = self.enterContext(patch.object(display.shutil, "get_terminal_size"))
        self.size.return_value = os.terminal_size((100, 32))

    def test_logo_adapts_to_both_dimensions_and_uses_icon_colors(self):
        for columns, rows, count in ((80, 30, 8), (80, 24, 4), (48, 30, 4),
                                     (46, 30, 1), (80, 8, 1), (5, 8, 1)):
            with self.subTest(columns=columns, rows=rows):
                lines = display.logo(columns - 1, rows)
                self.assertEqual(len(lines), count)
                self.assertLess(max(map(display.width, lines)), columns)
        with display.Console() as screen:
            screen.start("Release")
        output = self.output.getvalue()
        self.assertIn("\033[38;2;223;190;247m", output)
        self.assertIn("\033[38;2;160;120;203m", output)
        self.assertIn(f"  Windows EXE Builder  ·  リリース用  ·  v{__version__}\n\n",
                      display.strip_ansi(output))

    def test_alignment_in_cells_and_in_place_update_after_warning(self):
        with display.Console() as screen:
            screen.progress(2, "Python 環境の確認", running=True)
            screen.notice("警告", "試験中")
            screen.progress(2, "Python 環境の確認", "0.1秒未満")
            screen.progress(15, "ﾌｯｸの処理", "1.2秒")
            screen.progress(100, "成果物の配置", "12.3秒")
            screen.progress(100, "詳細なし")
            screen.result("完了", "1分 2.3秒", {"本体": "dist/a", "EXE の保存先": "dist/b"})
        raw = self.output.getvalue()
        self.assertIn("処理中", raw)
        self.assertIn(display.CLEAR, raw)
        # 同じ行を消去したときに残る最後の表示だけを取り出す。
        lines = [display.strip_ansi(line.split(display.CLEAR)[-1]) for line in raw.split("\n")]
        self.assertIn("試験中", lines[0])
        self.assertIn("0.1秒未満", lines[1])
        self.assertNotIn("処理中", "".join(lines))
        self.assertEqual("".join(lines).count("Python 環境の確認"), 1)
        for line in lines[1:4]:
            self.assertRegex(line, r"^  \d\d:\d\d:\d\d  ·  [ \d]{3}%  ")
            self.assertEqual(display.width(line[:line.rindex("·")]), 51)
        self.assertEqual(lines[4].count("·"), 1)
        self.assertIn("ビルド完了", lines[5])
        self.assertEqual([display.width(line.partition("dist/")[0]) for line in lines if "dist/" in line],
                         [22, 22])

    def test_plain_output_and_disabled_animation(self):
        for output, env in ((io.StringIO(), {}), (Terminal(), {"NO_COLOR": ""}),
                            (Terminal(), {"TERM": "dumb"})):
            with self.subTest(env=env), patch("sys.stdout", output), patch.dict(os.environ, env), \
                    patch.object(display, "read_key") as key, patch.object(display, "shutdown") as crt:
                with display.Console() as screen:
                    screen.start("Development")
                    screen.progress(5, "必須資材", running=True)
                    screen.progress(5, "必須資材", "1.0秒")
                    screen.close(True)
                self.assertNotIn("\033", output.getvalue())
                self.assertNotIn("処理中", output.getvalue())
                self.assertEqual(key.called, output.isatty())
                crt.assert_not_called()

    def test_redirected_input_and_no_pause_skip_key_and_animation(self):
        with display.Console() as screen, patch.object(display, "read_key") as key, \
                patch.object(display, "shutdown") as crt:
            screen.close(False)
            with patch("sys.stdin", io.StringIO()):
                screen.close(True)
        key.assert_not_called()
        crt.assert_not_called()
        self.assertEqual(self.output.getvalue(), "")

    def test_duration_thresholds_and_color_removal(self):
        for value, expected in [(0.099, "0.1秒未満"), (0.1, "0.1秒"), (59.99, "1分 0.0秒"),
                                (72.34, "1分 12.3秒")]:
            self.assertEqual(display.duration(value), expected)
        self.assertEqual(display.width("\033[31mＡbｱか\u3099\033[0m"), 6)
        self.assertEqual(display.strip_ansi("\033]0;title\a\033[?25lEXE\033[0m"), "EXE")

    def test_crt_playback_frames(self):
        # 仮想時計で全フレームを実行し、実時間の待機を避ける。
        elapsed = 0

        def advance(seconds):
            nonlocal elapsed
            elapsed += seconds

        with display.Console() as screen, patch.object(display, "read_key") as key, \
                patch.object(display.time, "sleep", advance), \
                patch.object(display.time, "monotonic", lambda: elapsed):
            screen.close(True)
        key.assert_called_once()
        output = self.output.getvalue()
        self.assertLess(output.index("キーを押す"), output.index("\033[?25l"))
        frames = [display.strip_ansi(frame) for frame in output.split("\033[?2026h")[1:]]
        self.assertAlmostEqual(elapsed, 3.0, delta=0.2)
        self.assertTrue(all("▔" in frame for frame in frames[:8]))
        self.assertIn("CLOSING PROCESSES", frames[8])
        self.assertIn("  0 %", frames[8])
        self.assertIn("100 %", frames[-52])
        self.assertTrue(all("▀" in frame for frame in frames[-51:-35]))
        lengths = [frame.count("━") for frame in frames[-35:-16]]
        self.assertEqual(lengths, sorted(lengths, reverse=True))
        self.assertEqual((lengths[0], lengths[-1]), (99, 2))
        for frame in frames[-16:]:
            self.assertRegex(frame, r"[\u2801-\u28ff]")
        self.assertIn("●", frames[-16])
        self.assertIn("·", frames[-1])
        for y, x in re.findall(r"\033\[(\d+);(\d+)H", output):
            self.assertTrue(1 <= int(y) <= 32 and 1 <= int(x) < 100)
        self.assertTrue(output.endswith("\033[?25h\033[?1049l"))

    def test_interrupted_animation_restores_screen_and_mode(self):
        with patch.object(display, "read_key"), patch.object(display, "shutdown", side_effect=KeyboardInterrupt), \
                self.assertRaises(KeyboardInterrupt), display.Console() as screen:
            screen.restore = unittest.mock.Mock()
            screen.close(True)
        screen.restore.assert_called_once()
        self.assertTrue(self.output.getvalue().endswith("\033[?25h\033[?1049l"))

    def test_resize_repositions_scan_and_stops_if_too_small(self):
        self.size.side_effect = [(100, 32), (100, 32), (48, 24), (22, 8), (21, 8)]
        with patch.object(display, "read_key"), patch.object(display.time, "sleep"), \
                display.Console() as screen:
            screen.close(True)
        output = self.output.getvalue()
        frames = output.split("\033[?2026h")[1:]
        self.assertEqual([frame.count("▔") for frame in frames], [77, 47, 6])
        self.assertTrue(output.endswith("\033[?25h\033[?1049l"))
