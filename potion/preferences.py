"""画面の設定をローカルファイルへ保存する。未知の設定を黙って上書きしない。"""
import json
import re
import threading
from pathlib import Path
from .filesystem import inspect_path, read_file
from .fonts import valid_family
from .storage import atomic_write

DEFAULTS = {'recentCollapsed':False, 'pagesCollapsed':False, 'recentPages': [], 'recentEmoji': [], 'sidebarPinned': True, 'sidebarWidth': 236, 'tabs': [], 'activeTab': '', 'dark': False, 'collapsedFolders': []}
SETTINGS = {'autoSave': True, 'recentPageCount': 5, 'restoreTabs': True, 'closeToTray': True, 'autoUpdate': True, 'saveIdle': 1500, 'saveInterval': 10000,
            'openExport': 'folder', 'theme': 'system', 'accent': '#7952dc',
            'animations': True, 'tabRows': 2, 'uiFont': 'sans', 'textSize': 16, 'codeSize': 14,
            'textFont': 'sans', 'keepHistory': True, 'hideRecent': False,
            'showTabs': True, 'verticalTabs': False, 'compactTabs': True,
            'showUnread': True, 'showUnreadCount': True, 'updateNotice': True,
            'showModified': True, 'hideWindowTitle': False,
            'confirmBulkClose': False, 'confirmPublish': False, 'confirmDuplicate': False}
DEFAULTS.update(SETTINGS)
DEFAULTS.update(sharedIcons={}, sharedCollapsed=False, favorites=[], favoritesCollapsed=False, developer=False, startupPages=[], recentOpened={})
MAX_PREFERENCES = 65536


def upgrade(values):
    """廃止した項目だけを読み飛ばす。未知の値は従来どおりエラーとする。"""
    if not isinstance(values, dict):
        raise ValueError('画面設定を読み取れません。')
    if ('launchAnimation' in values and type(values['launchAnimation']) is not bool or
            values.get('season', 'none') not in ('none', 'auto', 'spring', 'summer', 'autumn', 'winter')):
        raise ValueError('以前の設定を読み取れません。')
    return {k: v for k, v in values.items() if k not in ('launchAnimation', 'season')}


def validate(values):
    if not isinstance(values, dict) or set(values) - DEFAULTS.keys():
        raise ValueError('画面設定の形式が不明です。元の設定ファイルを残しています。')
    for key, value in values.items():
        if type(DEFAULTS[key]) is bool and type(value) is not bool:
            raise ValueError('設定の値が不正です。')
        ranges = {'recentPageCount': (0, 50), 'tabRows': (1, 5), 'saveIdle': (500, 10000), 'saveInterval': (5000, 60000), 'textSize': (12, 24), 'codeSize': (10, 24)}
        if key in ranges and (type(value) is not int or not ranges[key][0] <= value <= ranges[key][1]):
            raise ValueError('設定の数値が範囲外です。')
        choices = {'openExport': ('none', 'file', 'folder'), 'theme': ('light', 'dark', 'system')}
        if key in choices and value not in choices[key]:
            raise ValueError('設定の選択肢が不明です。')
        if key in ('uiFont', 'textFont') and value not in ('sans', 'meiryo', 'serif', 'mono'):
            if not isinstance(value, str) or not value.startswith('win:') or not valid_family(value[4:]):
                raise ValueError('フォント名が不正です。')
        if key == 'accent':
            if not isinstance(value, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', value):
                raise ValueError('色の指定が不正です。')
        if key in ('favorites', 'startupPages'):
            limit = 500 if key == 'favorites' else 32
            pattern = r'(?:shared:[a-f0-9]{32}:)?[a-f0-9]{32}' if key == 'favorites' else r'[a-f0-9]{32}'
            if (not isinstance(value, list) or len(value) > limit or
                    any(not isinstance(item, str) or not re.fullmatch(pattern, item) for item in value) or
                    len(set(value)) != len(value)):
                raise ValueError('お気に入りまたは起動時のページの指定が不正です。')
        if key == 'sharedIcons' and (not isinstance(value, dict) or len(value) > 500 or
                any(not re.fullmatch('[a-f0-9]{32}', k) or not isinstance(v, str) or len(v) > 32
                    for k, v in value.items())):
            raise ValueError('共有アイコンの指定が不正です。')
        if key == 'sidebarWidth' and (type(value) is not int or not 206 <= value <= 360):
            raise ValueError('サイドバーの幅が不正です。')
        if key == 'recentOpened' and (not isinstance(value, dict) or len(value) > 50 or
                any(not isinstance(k, str) or not 1 <= len(k) <= 64 or type(t) is not int
                    or not 0 <= t <= 8640000000000000 for k, t in value.items())):
            raise ValueError('最近開いたページの日時が不正です。')
        if key in ('recentPages', 'recentEmoji', 'tabs','collapsedFolders'):
            if not isinstance(value, list) or len(value) > {'recentPages':50,'recentEmoji':24,'tabs':100,'collapsedFolders':5000}[key]:
                raise ValueError('画面設定の件数が多すぎます。')
            if any(not isinstance(item, str) or len(item) > 64 for item in value):
                raise ValueError('画面設定が不正です。')
        if key == 'activeTab' and (not isinstance(value, str) or len(value) > 64):
            raise ValueError('タブの指定が不正です。')


class Preferences:
    def __init__(self, root):
        self.path = Path(root) / 'preferences.json'
        self.lock = threading.Lock()

    def read(self):
        info = inspect_path(self.path)
        if not info['exists']:
            return dict(DEFAULTS)
        if info['reparse'] or not info['file'] or info['length'] > MAX_PREFERENCES:
            raise ValueError('画面設定を読み取れません。元のファイルは変更しません。')
        data = json.loads(read_file(self.path))
        if not isinstance(data, dict) or set(data) != {'version', 'values'} or data['version'] != 1:
            raise ValueError('未知の画面設定です。元のファイルは変更しません。')
        previous = data['values']
        saved = upgrade(previous)
        validate(saved)
        values = {**DEFAULTS, **saved}
        # 旧版が自動保存した既定値の組み合わせだけを、新しい既定値へ引き継ぐ。
        if ('launchAnimation' in previous and 'season' in previous and
                values['theme'] == 'light' and values['openExport'] == 'none'):
            values.update(theme=SETTINGS['theme'], openExport=SETTINGS['openExport'])
        elif 'theme' not in saved and 'dark' in saved:
            values['theme'] = 'dark' if values['dark'] else 'light'
        return values

    def update(self, patch):
        validate(patch)
        with self.lock:
            values = {**self.read(), **patch}
            self._write(values)
            return values

    def favorite(self, key, enabled):
        if type(enabled) is not bool:
            raise ValueError('お気に入りの指定が不正です。')
        validate({'favorites': [key]})
        with self.lock:
            values = self.read()
            favorites = [item for item in values['favorites'] if item != key]
            if enabled:
                if len(favorites) >= 500:
                    raise ValueError('お気に入りに追加できるのは500件までです。')
                favorites.insert(0, key)
            if favorites != values['favorites']:
                values['favorites'] = favorites
                self._write(values)
            return {'favorites': favorites}

    def _write(self, values):
        data = json.dumps({'version': 1, 'values': values}, ensure_ascii=False).encode('utf-8')
        if len(data) > MAX_PREFERENCES:
            raise ValueError('画面設定の容量が上限を超えました。お気に入りや折りたたむフォルダを減らしてください。')
        atomic_write(self.path, data)
