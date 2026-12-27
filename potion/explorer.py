"""利用者が選んだときだけ、エクスプローラーのファイル用メニューを変更する。"""

import ctypes
import os
import sys
from pathlib import Path

VERB = r"Software\Classes\*\shell\Jinjahigh.Potion.Open"
OWNER = "Jinjahigh.Potion"
CAPABILITIES = r"Software\Jinjahigh\Potion\Capabilities"
MARKDOWN = OWNER + ".Markdown"
LINK = OWNER + ".Link"


def targets():
    executable = Path(sys.executable).absolute()
    if getattr(sys, "frozen", False):
        return f'"{executable}" -- "%1"', f'"{executable}",0'
    source = Path(__file__).absolute().parents[1]
    return f'"{executable}" "{source / "potion.py"}" -- "%1"', f'"{source / "assets/potion.ico"}",0'


def status():
    import winreg
    try:
        key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, VERB)
    except FileNotFoundError:
        return "add"
    with key:
        try:
            owner = winreg.QueryValueEx(key, "Owner")[0]
        except FileNotFoundError:
            owner = None
        if owner != OWNER:
            raise ValueError("別の設定が存在するため、右クリックメニューを変更できません。")
        try:
            with winreg.OpenKey(key, "command") as command:
                return "remove" if winreg.QueryValueEx(command, None)[0] == targets()[0] else "update"
        except FileNotFoundError:
            return "update"


def change(action):
    import winreg
    if action != status():
        raise ValueError("右クリックメニューの設定が変わりました。再度お試しください。")
    if action == "remove":
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, VERB + r"\command")
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, VERB)
    else:
        command, icon = targets()
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, VERB) as key:
            winreg.SetValueEx(key, "Owner", 0, winreg.REG_SZ, OWNER)
            winreg.SetValueEx(key, None, 0, winreg.REG_SZ, "Potionで開く")
            winreg.SetValueEx(key, "Icon", 0, winreg.REG_SZ, icon)
            with winreg.CreateKey(key, "command") as subkey:
                winreg.SetValueEx(subkey, None, 0, winreg.REG_SZ, command)
    # SHCNE_ASSOCCHANGED。既定のアプリや他の動詞には触らない。
    ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)


def register_handlers(root, *, settings=False):
    """利用者が選んだときに候補を登録。既定アプリはWindowsで選択する。"""
    import winreg
    from .config import user_root
    from .desktop import show_event
    from .filesystem import ensure_directories, inspect_path, write_file

    if not getattr(sys, 'frozen', False):
        raise ValueError("起動先の登録には配布用のPotion.exeを使用してください。")
    user = winreg.HKEY_CURRENT_USER
    classes = 'Software\\Classes\\'
    registered = r'Software\RegisteredApplications'

    def write(path, values):
        with winreg.CreateKey(user, path) as key:
            for name, value in values.items():
                winreg.SetValueEx(key, name, 0, winreg.REG_SZ, value)

    # 他製品が同名のスキームや登録名を使用しているときは上書きしない。
    for path in [classes + key for key in ('potion', MARKDOWN, LINK)] + [CAPABILITIES]:
        try:
            key = winreg.OpenKey(user, path)
        except FileNotFoundError:
            continue
        with key:
            try:
                if winreg.QueryValueEx(key, 'Owner')[0] == OWNER:
                    continue
            except FileNotFoundError:
                pass
        raise ValueError("同名のアプリまたは起動リンクが登録されています。")
    try:
        with winreg.OpenKey(user, registered) as key:
            if winreg.QueryValueEx(key, OWNER)[0] != CAPABILITIES:
                raise ValueError("同名のアプリが登録されています。")
    except FileNotFoundError:
        pass
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, classes + 'potion'):
            raise ValueError("このPCでは起動リンクが別の用途に登録されています。")
    except FileNotFoundError:
        pass

    executable = Path(sys.executable).absolute()
    helper = user_root() / 'handlers' / 'PotionOpen.exe'
    ensure_directories([helper.parent])
    if inspect_path(helper)['reparse']:
        raise ValueError("起動用ファイルの配置先を確認してください。")
    write_file(helper, (Path(sys._MEIPASS) / 'PotionOpen.exe').read_bytes())
    icon = f'"{executable}",0'
    for key in (MARKDOWN, LINK, 'potion'):
        command = 'md' if key == MARKDOWN else 'link'
        values = {'Owner': OWNER, None: 'Markdown 文書' if key == MARKDOWN else 'URL:Potion'}
        if command == 'link':
            values['URL Protocol'] = ''
        write(classes + key, values)
        write(classes + key + r'\DefaultIcon', {None: icon})
        write(classes + key + r'\Application', {'ApplicationName': 'Potion', 'ApplicationIcon': icon})
        write(classes + key + r'\shell\open\command', {None: f'"{helper}" {command} "%1"'})
    write(CAPABILITIES, {'Owner': OWNER, 'ApplicationName': 'Potion', 'ApplicationIcon': icon,
                         'ApplicationDescription': 'Markdown文書や共有ページをPotionで開きます。',
                         'Executable': str(executable), 'Queue': show_event(root) + '-Files'})
    write(CAPABILITIES + r'\FileAssociations', {'.md': MARKDOWN})
    write(CAPABILITIES + r'\URLAssociations', {'potion': LINK})
    write(registered, {OWNER: CAPABILITIES})
    with winreg.CreateKey(user, classes + r'.md\OpenWithProgids') as key:
        winreg.SetValueEx(key, MARKDOWN, 0, winreg.REG_NONE, b'')
    ctypes.windll.shell32.SHChangeNotify(0x08000000, 0, None, None)
    if settings:
        os.startfile("ms-settings:defaultapps?registeredAppUser=" + OWNER)
