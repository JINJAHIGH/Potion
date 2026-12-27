"""OSへの送信は模擬し、別画面への誤送信とサイズ計算を検査する。"""

import os
import unittest
from unittest.mock import Mock, patch
from potion.window_bar import Frame, WindowBars, fit_rect


class BoundsTests(unittest.TestCase):
    def test_work_area_on_secondary_monitor_at_150_percent(self):
        window = (-1450, 56, -300, 856)
        view = (-1438, 103, -312, 844)
        work = (-1920, 40, 0, 1080)
        self.assertEqual(fit_rect(window, view, work), (-1932, -7, 12, 1092))


@unittest.skipUnless(os.name == 'nt', 'Windowsのアプリモード専用')
class WindowTests(unittest.TestCase):
    def setUp(self):
        self.bars = WindowBars('msedge.exe')
        self.user = self.bars.user = Mock()
        self.bars.gdi = Mock()
        self.user.IsIconic.return_value = self.user.IsZoomed.return_value = False
        self.region = None
        self.bars.gdi.CreateRectRgn.side_effect = lambda *area: area
        self.user.GetWindowRgnBox.side_effect = self.region_box
        self.user.SetWindowRgn.side_effect = self.set_region
        self.user.GetPropW.return_value = 123
        self.frame = Frame(101, 123)
        self.bars.frames['a'] = self.frame

    def set_region(self, hwnd, region, redraw):
        self.region = region
        return True

    def region_box(self, hwnd, box):
        if not self.region:
            return 0
        rect = box._obj
        rect.left, rect.top, rect.right, rect.bottom = self.region
        return 2

    def test_unauthorized_or_recycled_handle_never_receives_commands(self):
        with self.assertRaises(ValueError):
            self.bars.dispatch('a', 'other')
        self.assertFalse(self.bars.dispatch('b', 'close')['enabled'])
        self.user.GetPropW.return_value = 321
        self.assertFalse(self.bars.dispatch('a', 'minimize')['enabled'])
        self.bars.release()
        self.user.PostMessageW.assert_not_called()
        self.user.SetWindowRgn.assert_not_called()

    def test_missing_or_ambiguous_view_preserves_native_controls(self):
        title = self.bars.dispatch('b', 'prepare')['title']
        with patch.object(self.bars, '_find', return_value=202) as find, \
             patch.object(self.bars, '_view', return_value=None):
            self.assertFalse(self.bars.dispatch('b', 'attach')['enabled'])
            find.assert_called_once_with(title)
        self.user.SetPropW.assert_not_called()
        self.user.SetWindowRgn.assert_not_called()

    def test_reload_changes_the_owner_and_leave_restores_the_frame(self):
        self.bars.dispatch('b', 'prepare')
        geometry = (20, 60, 1120, 850), (28, 91, 1112, 842)
        with patch.object(self.bars, '_find', return_value=101), \
             patch.object(self.bars, '_view', return_value=geometry):
            self.assertTrue(self.bars.dispatch('b', 'attach')['enabled'])
            self.bars.release('a')
            self.assertEqual(self.frame.inset, 31)
            self.bars.dispatch('b', 'minimize')
            self.user.PostMessageW.assert_called_once_with(101, 0x0112, 0xF020, 0)
            self.bars.dispatch('b', 'close')
            self.user.PostMessageW.assert_called_with(101, 0x0112, 0xF060, 0)
            self.bars.release('b')
            self.user.SetWindowRgn.assert_called_with(101, None, True)
            self.user.RemovePropW.assert_called_once_with(101, self.bars.prop)

    def test_toggle_and_restore_after_resize_notification(self):
        def monitor(handle, info):
            info._obj.work.right, info._obj.work.bottom = 1920, 1040
            return True
        self.user.GetMonitorInfoW.side_effect = monitor
        normal = (20, 60, 1120, 850), (28, 91, 1112, 842)
        full = (-8, -31, 1928, 1048), (0, 0, 1920, 1040)
        with patch.object(self.bars, '_view', side_effect=[normal, full, full]):
            self.assertTrue(self.bars.dispatch('a', 'toggle')['maximized'])
            self.assertEqual(self.frame.fitted, full[0])
            self.assertTrue(self.bars.dispatch('a', 'state')['maximized'])
            self.assertEqual(self.user.SetWindowRgn.call_count, 2)
            self.assertFalse(self.bars.dispatch('a', 'toggle')['maximized'])
            self.user.SetWindowPos.assert_called_with(101, None, 20, 60, 1100, 790, 0x14)
            # OSに同じ領域が残っていてもサイズを戻す際は改めて描画を依頼する。
            self.assertEqual(self.user.SetWindowRgn.call_count, 3)

    def test_region_is_repaired_on_restore_and_delayed_resize(self):
        normal = (20, 60, 1120, 850), (28, 91, 1112, 842)
        full = (-8, -31, 1928, 1048), (0, 0, 1920, 1040)
        self.frame.restore, self.frame.fitted = normal[0], full[0]
        self.frame.inset, self.region = 31, (0, 31, 32767, 32767)
        def replace_region(*args):
            self.region = None
            return True
        self.user.SetWindowPos.side_effect = replace_region
        with patch.object(self.bars, '_view', side_effect=[full, None, normal, normal]):
            result = self.bars.dispatch('a', 'toggle')
            self.assertEqual(result, {'maximized': False, 'enabled': True})
            self.assertEqual(self.region, (0, 31, 32767, 32767))
            self.region = (0, 0, 1100, 790)
            self.assertTrue(self.bars.dispatch('a', 'state')['enabled'])
            self.assertEqual(self.region, (0, 31, 32767, 32767))
            self.bars.dispatch('a', 'state')
            self.assertEqual(self.user.SetWindowRgn.call_count, 2)
            self.user.SetWindowPos.assert_called_once()

    def test_releasing_mouse_during_restore_does_not_start_move(self):
        self.frame.inset = 31
        self.frame.restore = (20, 60, 1120, 850)
        self.frame.fitted = (-8, -31, 1928, 1048)
        self.user.GetAsyncKeyState.side_effect = [0x8000, 0]
        self.assertFalse(self.bars.dispatch('a', 'move')['maximized'])
        self.user.SetWindowPos.assert_called_once()
        self.user.PostMessageW.assert_not_called()

    def test_fallback_brings_title_back_on_screen_only_if_still_fitted(self):
        for moved in (False, True):
            self.user.SetWindowPos.reset_mock()
            self.frame.inset = 31
            self.frame.restore = (60, 55, 1160, 855)
            self.frame.fitted = (-8, -31, 1928, 1048)
            position = (200, 110, 1300, 800) if moved else self.frame.fitted
            with patch.object(self.bars, '_view', return_value=None), \
                 patch.object(self.bars, '_rect', return_value=position):
                self.assertFalse(self.bars.dispatch('a', 'state')['enabled'])
            self.assertEqual(self.user.SetWindowPos.called, not moved)
            self.user.SetWindowRgn.assert_called_with(101, None, True)
