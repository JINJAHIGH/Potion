"""利用者が選んだときだけ、エクスプローラーのファイル用メニューを変更する。"""

import ctypes
import sys
from pathlib import Path

VERB = r"Software\Classes\*\shell\Jinjahigh.Potion.Open"
OWNER = "Jinjahigh.Potion"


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
