"""同梱のWinForms画面を起動する。起動URLをコマンドラインに出さない。"""
import base64
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path

from . import __version__
from .config import user_root

# 0.1.53の固定ランチャーはホストの親フォルダ名の先頭に _MEI を要求する。
# 版別フォルダに常設し、起動時には作成もコピーもしない。
HOST_DIR = '_MEIHost'


def frozen_window():
    return Path(sys._MEIPASS) / HOST_DIR / 'window/PotionWindow.exe'


def host_command(executable):
    """配布時は画面と通知領域を同じ固定パスのプロセスで動かす。"""
    launcher = os.environ.get("POTION_LAUNCHER")
    if launcher and getattr(sys, "frozen", False):
        return [launcher, "--host"], {**os.environ, "POTION_HOST_ROOT": str(executable.parent.parent)}
    return [str(executable)], None


class WindowHost:
    def __init__(self, executable, url, profile):
        self.events = queue.Queue()
        command, env = host_command(executable)
        if getattr(sys, "frozen", False):
            # 本体のファイル名は開発用・版付きで異なる。DLLはどちらも同じ版のフォルダに置く。
            folder = Path(sys.executable).parent / f'Potion_v{__version__}'
            env = {**(env or os.environ), "POTION_WEBVIEW2_LOADER": str(folder)}
        self.process = subprocess.Popen(
            command, cwd=executable.parent, creationflags=subprocess.CREATE_NO_WINDOW, env=env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="ascii")
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        try:
            self._write(url)
            self._write(base64.b64encode(str(profile).encode("utf-8")).decode("ascii"))
            if self.events.get(timeout=30) != "ready":
                raise OSError("アプリ画面を初期化できません。")
        except (OSError, queue.Empty, ValueError):
            self.close()
            raise OSError("WebView2を開始できません。") from None

    def _read(self):
        try:
            for line in self.process.stdout:
                if line.strip() in ("failed", "ready", "open-failed"):
                    self.events.put(line.strip())
        finally:
            self.events.put("failed")

    def _write(self, line):
        self.process.stdin.write(line + "\n")
        self.process.stdin.flush()

    def send(self, command):
        if command not in ("show", "open"):
            raise ValueError("画面の操作が不正です。")
        try:
            self._write(command)
        except (OSError, ValueError):
            self.events.put("failed")

    def poll(self):
        try:
            return self.events.get_nowait()
        except queue.Empty:
            return None

    def close(self):
        try:
            self.process.stdin.close()
        except OSError:
            pass
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            # 起動失敗または本体の終了確定後に、当該の補助プロセスだけを回収する。
            self.process.terminate()
            self.process.wait(timeout=5)
        self.reader.join(timeout=2)
        self.process.stdout.close()


def open_host(url, testing=False):
    executable = (frozen_window() if getattr(sys, 'frozen', False) else
                  Path(__file__).resolve().parents[1] / 'build/defaults/window/PotionWindow.exe')
    if not executable.is_file():
        return None
    # 実行ファイルや保管庫が共有先にあっても、WebView2の一時データは端末側に置く。
    profile = user_root() / ('WebView2-test' if testing else 'WebView2')
    return WindowHost(executable, url, profile)
