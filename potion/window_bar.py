"""Edgeのアプリ画面だけにタブバーとウィンドウ操作をまとめる。"""

import ctypes as ct
import logging
import os
import secrets
import threading
import time
from contextlib import contextmanager
from ctypes import wintypes as wt
from dataclasses import dataclass


class MonitorInfo(ct.Structure):
    _fields_ = [('size', wt.DWORD), ('monitor', wt.RECT), ('work', wt.RECT), ('flags', wt.DWORD)]


@dataclass
class Frame:
    hwnd: int
    cookie: int
    inset: int = 0
    restore: tuple | None = None
    fitted: tuple | None = None


def bounds(rect):
    return rect.left, rect.top, rect.right, rect.bottom


def fit_rect(window, view, work):
    """不可視のサイズ変更枠とタイトルの実寸を作業領域の外へ出す。"""
    return tuple(w + a - b for a, b, w in zip(window, view, work))


class WindowBars:
    def __init__(self, edge):
        self.edge = os.path.normcase(edge)
        self.lock = threading.Lock()
        self.pending = {}
        self.frames = {}
        self.prop = 'Potion.Window.' + secrets.token_hex(16)
        self.user = u = ct.WinDLL('user32', use_last_error=True)
        self.kernel = k = ct.WinDLL('kernel32', use_last_error=True)
        self.gdi = g = ct.WinDLL('gdi32', use_last_error=True)
        self.callback = ct.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
        handle, window, string = wt.HANDLE, wt.HWND, wt.LPCWSTR
        for fn, result, *args in (
            (u.SetThreadDpiAwarenessContext, handle, handle),
            (u.EnumWindows, wt.BOOL, self.callback, wt.LPARAM),
            (u.EnumChildWindows, wt.BOOL, window, self.callback, wt.LPARAM),
            (u.GetWindowTextW, ct.c_int, window, wt.LPWSTR, ct.c_int),
            (u.GetClassNameW, ct.c_int, window, wt.LPWSTR, ct.c_int),
            (u.GetWindowThreadProcessId, wt.DWORD, window, ct.POINTER(wt.DWORD)),
            (k.OpenProcess, handle, wt.DWORD, wt.BOOL, wt.DWORD),
            (k.QueryFullProcessImageNameW, wt.BOOL, handle, wt.DWORD, wt.LPWSTR, ct.POINTER(wt.DWORD)),
            (k.CloseHandle, wt.BOOL, handle),
            (u.GetPropW, handle, window, string),
            (u.SetPropW, wt.BOOL, window, string, handle),
            (u.RemovePropW, handle, window, string),
            (u.IsWindowVisible, wt.BOOL, window),
            (u.IsIconic, wt.BOOL, window),
            (u.IsZoomed, wt.BOOL, window),
            (u.GetDpiForWindow, wt.UINT, window),
            (u.GetWindowRect, wt.BOOL, window, wt.LPRECT),
            (u.GetWindowRgnBox, ct.c_int, window, wt.LPRECT),
            (u.SetWindowRgn, ct.c_int, window, handle, wt.BOOL),
            (g.CreateRectRgn, handle, ct.c_int, ct.c_int, ct.c_int, ct.c_int),
            (g.DeleteObject, wt.BOOL, handle),
            (u.MonitorFromWindow, handle, window, wt.DWORD),
            (u.GetMonitorInfoW, wt.BOOL, handle, ct.POINTER(MonitorInfo)),
            (u.SetWindowPos, wt.BOOL, window, window, ct.c_int, ct.c_int, ct.c_int, ct.c_int, wt.UINT),
            (u.ShowWindow, wt.BOOL, window, ct.c_int),
            (u.PostMessageW, wt.BOOL, window, wt.UINT, wt.WPARAM, wt.LPARAM),
            (u.GetCursorPos, wt.BOOL, wt.LPPOINT),
            (u.GetAsyncKeyState, ct.c_short, ct.c_int),
        ):
            fn.restype, fn.argtypes = result, args

    @contextmanager
    def _pixels(self):
        # 表示倍率が異なるモニター間でも全座標を物理ピクセルで扱う。
        previous = self.user.SetThreadDpiAwarenessContext(-4)
        try:
            yield
        finally:
            if previous:
                self.user.SetThreadDpiAwarenessContext(previous)

    def _is_edge(self, hwnd):
        pid = wt.DWORD()
        self.user.GetWindowThreadProcessId(hwnd, ct.byref(pid))
        process = self.kernel.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED_INFORMATION
        if not process:
            return False
        try:
            size = wt.DWORD(32768)
            path = ct.create_unicode_buffer(size.value)
            return bool(self.kernel.QueryFullProcessImageNameW(process, 0, path, ct.byref(size))
                        and os.path.normcase(path.value) == self.edge)
        finally:
            self.kernel.CloseHandle(process)

    def _find(self, title):
        matches = []
        @self.callback
        def check(hwnd, _):
            text = ct.create_unicode_buffer(128)
            self.user.GetWindowTextW(hwnd, text, len(text))
            if text.value == title and self.user.IsWindowVisible(hwnd):
                self.user.GetClassNameW(hwnd, text, len(text))
                if text.value == 'Chrome_WidgetWin_1' and self._is_edge(hwnd):
                    matches.append(hwnd)
            return True
        self.user.EnumWindows(check, 0)
        return matches[0] if len(matches) == 1 else None

    def _rect(self, hwnd):
        rect = wt.RECT()
        if not self.user.GetWindowRect(hwnd, ct.byref(rect)):
            raise ct.WinError(ct.get_last_error())
        return bounds(rect)

    def _view(self, hwnd):
        # Edgeはタイトルもクライアント領域内に描く。Web本文の上辺を実測する。
        children = []
        @self.callback
        def check(child, _):
            name = ct.create_unicode_buffer(64)
            self.user.GetClassNameW(child, name, len(name))
            if name.value == 'Chrome_RenderWidgetHostHWND' and self.user.IsWindowVisible(child):
                children.append(child)
            return True
        self.user.EnumChildWindows(hwnd, check, 0)
        if len(children) != 1:
            return None
        window, view = self._rect(hwnd), self._rect(children[0])
        scale = self.user.GetDpiForWindow(hwnd) / 96
        left, top, right, bottom = (b - a for a, b in zip(window, view))
        if (0 <= left <= 16 * scale and -16 * scale <= right <= 0 and
                -16 * scale <= bottom <= 0 and 18 * scale <= top <= 48 * scale):
            return window, view

    def _clip(self, frame, inset, *, redraw=False):
        expected = (0, inset, 32767, 32767)
        if not redraw and frame.inset == inset:
            if not inset:
                return
            # Edgeがサイズ変更中に表示領域を作り直すことがある。前回の高さだけでは判定できない。
            box = wt.RECT()
            kind = self.user.GetWindowRgnBox(frame.hwnd, ct.byref(box))
            if kind == 2 and bounds(box) == expected:  # SIMPLEREGION
                return
        # 右下は固定しない。ドラッグによるリサイズ中も描画と当たり判定を残す。
        region = self.gdi.CreateRectRgn(*expected) if inset else None
        if inset and not region:
            raise ct.WinError(ct.get_last_error())
        if not self.user.SetWindowRgn(frame.hwnd, region, True):
            if region:
                self.gdi.DeleteObject(region)
            raise ct.WinError(ct.get_last_error())
        frame.inset = inset  # 成功後の領域はWindowsが所有する。

    def _place(self, frame, rect, *, integrated=True):
        x, y, right, bottom = rect
        if not self.user.SetWindowPos(frame.hwnd, None, x, y, right-x, bottom-y, 0x14):
            raise ct.WinError(ct.get_last_error())
        if integrated and self._owned(frame):
            # 最大化・復元では同じ高さでも新しい領域を設定し、タブの上に旧枠の背景を残さない。
            self._clip(frame, frame.inset, redraw=True)

    def _restore_frame(self, frame):
        # 最大化のため画面上端の外へ出したタイトルを、標準枠に戻す前に再び見える位置へ戻す。
        if frame.restore and self._rect(frame.hwnd) == frame.fitted:
            self._place(frame, frame.restore, integrated=False)
        frame.restore = frame.fitted = None
        self._clip(frame, 0)

    def _fit(self, frame, window, view, maximize):
        info = MonitorInfo(ct.sizeof(MonitorInfo))
        monitor = self.user.MonitorFromWindow(frame.hwnd, 2)
        if not self.user.GetMonitorInfoW(monitor, ct.byref(info)):
            raise ct.WinError(ct.get_last_error())
        target = fit_rect(window, view, bounds(info.work))
        if window != target and maximize:
            self._place(frame, target)
            frame.restore, frame.fitted = window, target
        elif window == target and not frame.restore:
            # 画面いっぱいの状態で再読込した場合にも「元に戻す」を使えるようにする。
            x, y, right, bottom = bounds(info.work)
            dx, dy = (right-x)//10, (bottom-y)//10
            frame.restore, frame.fitted = (x+dx, y+dy, right-dx, bottom-dy), target

    def _measure(self, frame):
        # 復元中は親と描画領域のサイズが別のタイミングで変わる。短時間だけ再測定する。
        for attempt in range(4):
            if attempt:
                time.sleep(0.025)
            if not self._owned(frame) or self.user.IsIconic(frame.hwnd):
                return None
            geometry = self._view(frame.hwnd)
            if geometry:
                return geometry

    def _update(self, frame, toggle=False):
        hwnd = frame.hwnd
        if self.user.IsIconic(hwnd):
            return
        geometry = self._measure(frame)
        if geometry and self.user.IsZoomed(hwnd):
            # OSの最大化では隠したタイトルぶん上に空白ができるため、作業領域に合わせ直す。
            self.user.ShowWindow(hwnd, 9)
            frame.restore = frame.fitted = None
            toggle = True
            geometry = self._measure(frame)
        if not geometry:
            # F11や開発者ツール等で境界を判別できない間は標準枠へ戻す。
            if self._owned(frame) and not self.user.IsIconic(hwnd):
                self._restore_frame(frame)
            return
        window, view = geometry
        initial = not frame.inset
        self._clip(frame, view[1] - window[1])
        if frame.fitted != window:
            frame.fitted = frame.restore = None
        if toggle and frame.restore:
            self._place(frame, frame.restore)
            frame.restore = frame.fitted = None
        elif toggle or initial:
            self._fit(frame, window, view, toggle)

    def _drag(self, frame, hit):
        point = wt.POINT()
        if not self.user.GetCursorPos(ct.byref(point)) or not self.user.GetAsyncKeyState(1) & 0x8000:
            return
        if frame.restore:
            if hit != 2:
                return
            left, top, right, bottom = frame.restore
            ratio = (point.x-frame.fitted[0]) / (frame.fitted[2]-frame.fitted[0])
            x, y = round(point.x-(right-left)*ratio), frame.fitted[1]
            self._place(frame, (x, y, x+right-left, y+bottom-top))
            frame.restore = frame.fitted = None
            # 復元を待つ間にボタンを離したら、移動の開始だけが遅れて届かないようにする。
            if not self._owned(frame) or not self.user.GetCursorPos(ct.byref(point)):
                return
            if not self.user.GetAsyncKeyState(1) & 0x8000:
                return
        coords = (point.x & 0xffff) | ((point.y & 0xffff) << 16)
        self.user.PostMessageW(frame.hwnd, 0x00A1, hit, coords)  # WM_NCLBUTTONDOWN

    def _attach(self, client):
        title = self.pending.pop(client, None)
        if not title:
            return
        for _ in range(12):
            hwnd = self._find(title)
            if hwnd:
                break
            time.sleep(0.025)
        if not hwnd or not self._view(hwnd):
            return
        # 再読込では旧画面の離脱通知が遅れても新しい画面の枠を外さない。
        for other, old in list(self.frames.items()):
            if old.hwnd == hwnd:
                if self._owned(old):
                    del self.frames[other]
                    self.frames[client] = old
                    return old
                del self.frames[other]
        if self.user.GetWindowRgnBox(hwnd, ct.byref(wt.RECT())):
            return
        frame = Frame(hwnd, secrets.randbits(31) or 1)
        if self.user.SetPropW(hwnd, self.prop, frame.cookie):
            self.frames[client] = frame
            return frame

    def _owned(self, frame):
        return frame and self.user.GetPropW(frame.hwnd, self.prop) == frame.cookie

    def _release(self, client):
        self.pending.pop(client, None)
        frame = self.frames.pop(client, None)
        if self._owned(frame):
            try:
                self._restore_frame(frame)
            except OSError:
                self.user.SetWindowRgn(frame.hwnd, None, True)
            self.user.RemovePropW(frame.hwnd, self.prop)

    def release(self, client=None):
        with self.lock, self._pixels():
            for key in list(self.frames) if client is None else [client]:
                self._release(key)

    def dispatch(self, client, action):
        hits = {'move': 2, 'top': 12, 'top-left': 13, 'top-right': 14}
        if action not in ('prepare', 'attach', 'state', 'toggle', 'minimize', 'close', *hits):
            raise ValueError('ウィンドウの操作が不正です。')
        with self.lock, self._pixels():
            if action == 'prepare':
                if client in self.frames:
                    raise ValueError('このウィンドウはすでに登録されています。')
                # 認可トークン・本文・HWNDは画面間の照合には使わない。
                title = self.pending[client] = 'Potion · ' + secrets.token_hex(10)
                return {'title': title}
            try:
                frame = self.frames.get(client)
                if action == 'attach' and not frame:
                    frame = self._attach(client)
                if not self._owned(frame):
                    self.frames.pop(client, None)
                    return {'enabled': False}
                if action in hits:
                    self._drag(frame, hits[action])
                elif action in ('minimize', 'close'):
                    # WM_SYSCOMMAND / SC_MINIMIZE, SC_CLOSE。閉じる直前の未保存確認もEdgeが行う。
                    self.user.PostMessageW(frame.hwnd, 0x0112, 0xF020 if action == 'minimize' else 0xF060, 0)
                else:
                    self._update(frame, action == 'toggle')
                if action == 'attach':
                    logging.getLogger('potion').info('window controls integrated=%s', bool(frame.inset))
                return {'enabled': bool(frame.inset), 'maximized': bool(frame.fitted)}
            except OSError:
                self._release(client)
                return {'enabled': False}
