"""通知領域の子プロセス。パイプには操作名と選んだパスだけを流し、本文やトークンは渡さない。"""

import ctypes
import hashlib
import os
import queue
import re
import subprocess
import threading
from ctypes import wintypes
from pathlib import Path

from . import __version__


def signal_event(name):
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenEventW.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.OpenEventW.restype = wintypes.HANDLE
    kernel.SetEvent.argtypes = [wintypes.HANDLE]
    kernel.SetEvent.restype = wintypes.BOOL
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenEventW(2, False, name)
    if not handle:
        return False
    try:
        return bool(kernel.SetEvent(handle))
    finally:
        kernel.CloseHandle(handle)


def show_event(root):
    key = hashlib.sha256(str(root.absolute()).casefold().encode("utf-8")).hexdigest()[:32]
    return "Local\\Potion-Show-" + key


def notify_ready():
    name = os.environ.pop("POTION_READY_EVENT", "")
    if re.fullmatch(r"Local\\Potion-Ready-[0-9a-f]{32}", name):
        signal_event(name)


class Desktop:
    def __init__(self, root, animation):
        self.events = queue.Queue()
        executable = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        self.process = subprocess.Popen(
            [str(executable), "-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-File", str(Path(__file__).parent / "native/shell.ps1")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW,
            env={**os.environ, "POTION_SHOW_EVENT": show_event(root), "POTION_VERSION": __version__,
                 "POTION_ANIMATION": "1" if animation else "0"})
        def read():
            for line in self.process.stdout:
                self.events.put(line.rstrip("\r\n"))
            self.events.put("failed")
        self.reader = threading.Thread(target=read, daemon=True)
        self.reader.start()
        try:
            if self.events.get(timeout=30) != "ready":
                self.close()
                raise ValueError("通知領域を開始できません。PowerShellと.NET Frameworkの利用可否をご確認ください。")
        except queue.Empty as exc:
            self.close()
            raise ValueError("通知領域の起動を確認できませんでした。") from exc

    def send(self, command):
        try:
            self.process.stdin.write(command + "\n")
            self.process.stdin.flush()
        except (OSError, ValueError):
            pass

    def poll(self):
        try:
            return self.events.get_nowait()
        except queue.Empty:
            return None

    def close(self):
        self.send("stop")
        self.process.stdin.close()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            # この起動が作った通知領域の補助プロセスだけを回収する。
            self.process.terminate()
            self.process.wait(timeout=5)
        self.reader.join(timeout=2)
        self.process.stdout.close()
