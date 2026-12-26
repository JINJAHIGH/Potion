"""同じWindowsセッションの既存画面へ、開くファイルのパスだけを一時的に渡す。"""

import ctypes
import mmap
from contextlib import contextmanager
from ctypes import wintypes
from pathlib import Path

from .desktop import show_event


class FileRequests:
    """保存先ごとの共有メモリ。先頭は受付中の印、続いて改行区切りの絶対パス。"""

    def __init__(self, root):
        name = show_event(root) + "-Files"
        self.owner = False
        self.buffer = mmap.mmap(-1, 128 * 1024, tagname=name)
        kernel = self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
        kernel.CreateMutexW.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.WaitForSingleObject.restype = wintypes.DWORD
        kernel.ReleaseMutex.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.mutex = kernel.CreateMutexW(None, False, name + "-Lock")
        if not self.mutex:
            self.buffer.close()
            raise ctypes.WinError(ctypes.get_last_error())

    @contextmanager
    def locked(self):
        state = self.kernel.WaitForSingleObject(self.mutex, 2000)
        if state not in (0, 0x80):  # WAIT_OBJECT_0 / WAIT_ABANDONED
            raise ValueError("別のPotionがファイルを受け付けています。再度お試しください。")
        try:
            yield
        finally:
            self.kernel.ReleaseMutex(self.mutex)

    def start(self):
        # 保管庫のロックを取得したプロセスだけが受け手になる。
        with self.locked():
            self.buffer[:2] = b"\x01\0"
            self.owner = True

    def forward(self, path):
        value = str(path.absolute())
        if any(ord(char) < 32 for char in value):
            raise ValueError("ファイル名が不正です。")
        data = value.encode("utf-8") + b"\n\0"
        with self.locked():
            if self.buffer[0] != 1:
                return False
            end = self.buffer.find(b"\0", 1)
            if end < 1 or end + len(data) > len(self.buffer) or self.buffer[1:end].count(b"\n") >= 32:
                raise ValueError("開くファイルが多すぎます。少し待ってから再度お試しください。")
            self.buffer[end:end + len(data)] = data
            return True

    def take(self):
        if not self.buffer[1]:
            return []
        with self.locked():
            end = self.buffer.find(b"\0", 1)
            data = self.buffer[1:end]
            self.buffer[1:end] = bytes(len(data))
        return [path for name in data.split(b"\n")[:32]
                if name and (path := Path(name.decode("utf-8"))).is_absolute()]

    def close(self):
        try:
            if self.owner:
                with self.locked():
                    self.buffer[:] = bytes(len(self.buffer))
        except (OSError, ValueError):
            # 他プロセスが停止していても、保管庫とサーバーの終了を妨げない。
            pass
        finally:
            self.buffer.close()
            self.kernel.CloseHandle(self.mutex)
