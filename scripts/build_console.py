"""ビルダーの端末表示。DIVE 7de9d28 の表示・終了演出を Potion 用に調整。

Copyright (c) 2026 JINJAHIGH (MIT License, see LICENSE)
"""

import math
import os
import re
import shutil
import sys
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

from potion import __version__

JST = timezone(timedelta(hours=9))
# assets/potion.ico の液体色・ハイライト・ガラスの反射（scripts/icon.py）。
PURPLE = (160, 120, 203)
LIGHT = (223, 190, 247)
GLOW = (243, 241, 252)
SHADOW = (66, 42, 91)
WHITE = (255, 255, 255)
GRAY = (139, 147, 158)
YELLOW = (246, 187, 87)
RED = (255, 119, 119)
RESET = "\033[0m"
CLEAR = "\r\033[2K"
ANSI = re.compile(
    r"(?:\033[]PX^_]|[\x90\x98\x9d-\x9f]).*?(?:\a|\033\\|\x9c|$)"  # OSC、DCS 等
    r"|(?:\033\[|\x9b)[0-?]*[ -/]*[@-~]"  # 色・カーソル移動などの CSI
    r"|\033[ -/]*[@-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]"
)


def strip_ansi(text):
    return ANSI.sub("", text)


def width(text):
    return sum(2 if unicodedata.east_asian_width(c) in "WF" else 1
               for c in strip_ansi(text) if not unicodedata.combining(c))


def duration(seconds):
    if seconds < 0.1:
        return "0.1秒未満"
    minutes, seconds = divmod(round(seconds, 1), 60)
    return (f"{int(minutes)}分 " if minutes else "") + f"{seconds:.1f}秒"


def blend(start, end, ratio):
    return tuple(round(a + (b - a) * ratio) for a, b in zip(start, end))


def fg(color):
    return "\033[38;2;%d;%d;%dm" % color


def logo(columns, rows):
    if rows >= 14:
        try:
            art = Path(__file__).with_name("title.txt").read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            return ["Potion"[:columns]]
        for block in art.strip("\n").split("\n\n"):
            lines = block.splitlines()
            if lines and (rows >= 28 or len(lines) == 4) and max(map(width, lines)) <= columns:
                return lines
    return ["Potion"[:columns]]


def gradient(lines, size, flash=0):
    # 左上から右下へ紫を深くする。連続する同色の文字はまとめて描画。
    for y, line in enumerate(lines):
        previous = None
        parts = []
        for x, char in enumerate(line):
            if char != " ":
                ratio = min(1, round(20 * x / size + 4 * y / len(lines)) / 19)
                color = blend(LIGHT, PURPLE, ratio)
                if char == "▒":
                    color = blend(color, SHADOW, 0.65)
                if color != previous:
                    parts.append(fg(blend(color, WHITE, flash)))
                    previous = color
            parts.append(char)
        yield "".join(parts) + RESET


def read_key():
    if os.name == "nt":
        import msvcrt
        if msvcrt.getwch() in ("\x00", "\xe0"):
            msvcrt.getwch()
    else:
        sys.stdin.read(1)


class Console:
    def __init__(self):
        self.tty = sys.stdout.isatty()
        self.color = False
        self.restore = None
        self.active = ""

    def __enter__(self):
        if self.tty and "NO_COLOR" not in os.environ and os.environ.get("TERM") != "dumb":
            self.color = os.name != "nt" or self.enable_vt()
        return self

    def enable_vt(self):
        import ctypes
        import msvcrt
        try:
            kernel = ctypes.WinDLL("kernel32")
            handle = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdout.fileno()))
            mode = ctypes.c_uint32()
            # ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING
            if (kernel.GetConsoleMode(handle, ctypes.byref(mode))
                    and kernel.SetConsoleMode(handle, mode.value | 0x0005)):
                self.restore = lambda: kernel.SetConsoleMode(handle, mode.value)
                return True
        except (OSError, ValueError, AttributeError):
            pass
        return False

    def __exit__(self, *exc):
        if self.restore:
            self.restore()

    def paint(self, text, color):
        return fg(color) + text + RESET if self.color else text

    def start(self, mode):
        columns, rows = shutil.get_terminal_size()
        if self.tty:
            lines = logo(max(1, columns - 1), rows)
            if self.color:
                lines = gradient(lines, max(map(width, lines)))
            print("\n".join(lines))
        title = "Windows EXE Builder" if self.tty else "Potion Windows EXE Builder"
        fields = [self.paint(title, LIGHT),
                  self.paint("リリース用" if mode == "Release" else "開発用", WHITE),
                  self.paint(f"v{__version__}", LIGHT)]
        sep = self.paint("  ·  ", GRAY)
        if self.tty and width(sep.join(fields)) + 2 >= columns:
            print("  " + fields.pop(0))
        print("  " + sep.join(fields) + "\n", flush=True)

    def stamp(self):
        return self.paint(f"  {datetime.now(JST):%H:%M:%S}  ·  ", GRAY)

    def progress(self, percent, name, detail="", *, running=False):
        if running and not self.color:
            return
        line = self.stamp() + self.paint(f"{percent:3}%", LIGHT) + "  " + self.paint(name, WHITE)
        if running:
            detail = "処理中"
        if detail:
            color = {"処理中": WHITE, "失敗": RED, "中止": YELLOW}.get(detail, GRAY)
            line += " " * (28 - width(name)) + self.paint("  ·  ", GRAY) + self.paint(detail, color)
        # 自動折り返しで上書きできなくなる場合は確定行だけを出す。
        if running and width(line) >= shutil.get_terminal_size().columns:
            return
        print((CLEAR if self.active else "") + line, end="" if running else "\n", flush=True)
        self.active = line if running else ""

    def notice(self, kind, message):
        color = YELLOW if kind in ("警告", "中止") else RED
        line = self.stamp() + self.paint(f"{kind}  {message}", color)
        # 処理中の一時行の上に警告を残し、その下で同じ工程の表示を続ける。
        print((CLEAR if self.active else "") + line + "\n" + self.active, end="", flush=True)

    def result(self, status, duration, paths):
        color = {"完了": LIGHT, "失敗": RED, "中止": YELLOW}[status]
        print((CLEAR if self.active else "") + self.stamp() + self.paint("ビルド" + status, color)
              + "  " + self.paint("所要時間 " + duration, GRAY) + "\n")
        self.active = ""
        for label, path in paths.items():
            print("  " + self.paint(label, GRAY) + " " * (20 - width(label)) + str(path), flush=True)

    def close(self, pause):
        if not (pause and self.tty and sys.stdin.isatty()):
            return
        print(self.paint("\n  キーを押すと閉じます", GRAY), end="", flush=True)
        read_key()
        print()
        columns, rows = shutil.get_terminal_size()
        if self.color and columns >= 22 and rows >= 8:
            try:
                # 別画面で再生し、呼び出し元にはビルド結果と履歴を残す。
                print("\033[?1049h\033[?25l\033[2J", end="")
                shutdown(columns - 1, rows, shutil.get_terminal_size)
            finally:
                print("\033[?2026l" + RESET + "\033[?25h\033[?1049l", end="", flush=True)


def at(x, y, text):
    return f"\033[{y + 1};{x + 1}H{text}"


def ripple(columns, rows, t):
    # 点字の1文字を横2×縦4のドットとして、円周に沿って点灯する。
    radius = min(columns - 2, rows * 2 - 2) * (1 - (1 - t) ** 2)
    dots = {}
    for i in range(math.ceil(radius * 10)):
        angle = i / radius * math.pi / 5
        x = columns + round(radius * math.cos(angle))
        y = rows // 2 * 4 + 2 + round(radius * math.sin(angle))
        pos = x // 2, y // 4
        if 0 <= y < rows * 4:
            bit = ((1, 2, 4, 64), (8, 16, 32, 128))[x % 2][y % 4]
            dots[pos] = dots.get(pos, 0) | bit
    color = fg(blend(PURPLE, (0, 0, 0), t))
    ring = "".join(at(x, y, chr(0x2800 + bits)) for (x, y), bits in dots.items())
    point = at(columns // 2, rows // 2, "●" if t < 0.5 else "·")
    return color + ring + fg(blend(WHITE, SHADOW, t)) + point


class Crt:
    """現時点の端末サイズで各演出を描く。寸法が変わったときだけ作り直す。"""

    def __init__(self, columns, rows):
        self.columns, self.rows = columns, rows
        self.mid = rows // 2
        self.lines = logo(columns, rows)
        self.size = max(map(width, self.lines))
        self.left = (columns - self.size) // 2
        self.top = (rows - len(self.lines) - 4) // 2
        self.background = "".join(at(*row) for row in self.logo_rows())

    def logo_rows(self, flash=0):
        return [(self.left, self.top + i, row)
                for i, row in enumerate(gradient(self.lines, self.size, flash))]

    def bar(self, progress, flash=0):
        title = "CLOSING PROCESSES"
        length = min(80, self.columns - 4)
        bar_y = self.top + len(self.lines) + 2
        cells = []
        for i in range(length):
            fill = min(8, max(0, int(progress * length * 8) - i * 8))
            color = blend(PURPLE, GLOW, i / length) if fill else SHADOW
            cells.append(fg(blend(color, WHITE, flash)) + "░▏▎▍▌▋▊▉█"[fill])
        color = fg(blend(LIGHT, WHITE, flash))
        return [
            ((self.columns - len(title)) // 2, bar_y - 1, color + title),
            ((self.columns - length) // 2, bar_y, "".join(cells)),
            ((self.columns - 5) // 2, bar_y + 1, color + f"{int(progress * 100):3} %"),
        ]

    def scan(self, count):
        lines = self.logo_rows()[:count]
        return "".join(at(*row) for row in lines) + at(self.left, self.top + len(lines), fg(GLOW) + "▔" * self.size)

    def fill(self, t):
        return self.background + "".join(at(*row) for row in self.bar(t))

    def flash(self, t):
        return "".join(at(*row) for row in self.logo_rows(t) + self.bar(1, t))

    def compress(self, t):
        scale = 1 - t ** 2.2
        half = round(self.mid * scale)
        content = ""
        for x, y, line in self.logo_rows(t * t) + self.bar(1, t * t):
            content += at(x, self.mid + round((y - self.mid) * scale), line)
        color = fg(blend(SHADOW, WHITE, t))
        content += at(0, self.mid - half, color + "▀" * self.columns)
        if self.mid + half < self.rows:
            content += at(0, self.mid + half, color + "▄" * self.columns)
        return content

    def beam(self, t):
        size = max(2, round(self.columns * (1 - t) ** 2.2))
        line = "".join(fg(blend(WHITE, PURPLE, (2 * x / (size - 1) - 1) ** 2)) + "━" for x in range(size))
        glow = int(size * 0.8)
        content = at((self.columns - size) // 2, self.mid, line) + fg(SHADOW)
        content += at((self.columns - glow) // 2, self.mid - 1, "▁" * glow)
        content += at((self.columns - glow) // 2, self.mid + 1, "▔" * glow)
        return content

    def ripple(self, t):
        return ripple(self.columns, self.rows, t)


def frames(line_count):
    # 走査線でロゴを描き、約1秒でバーを満たして発光。
    for count in range(1, line_count + 1):
        yield Crt.scan, count, 0.025
    start = time.monotonic()
    while True:
        t = min(1.0, time.monotonic() - start)
        yield Crt.fill, t, 0.02
        if t == 1:
            break
    time.sleep(0.2)
    for flash in (0.8, 0.4, 0.0):
        yield Crt.flash, flash, 0.05

    # ブラウン管の消灯。上下から圧縮し、光の線を中心に絞って波紋を残す。
    for i in range(1, 17):
        yield Crt.compress, i / 16, 0.025
    for i in range(19):
        yield Crt.beam, i / 18, 0.018
    for i in range(1, 17):
        yield Crt.ripple, i / 16, 0.035


def shutdown(columns, rows, get_size=None):
    scene = Crt(columns, rows)
    for render, value, seconds in frames(len(scene.lines)):
        if get_size:
            w, h = get_size()
            if w < 22 or h < 8:
                return
            if (w - 1, h) != (scene.columns, scene.rows):
                scene = Crt(w - 1, h)
        frame = render(scene, value)
        print("\033[?2026h\033[2J" + frame + RESET + "\033[?2026l", end="", flush=True)
        time.sleep(seconds)
