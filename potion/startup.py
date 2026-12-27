"""配布版で利用者が選んだ場合に限り、このPCのサインイン時起動を変更する。"""
import sys
from pathlib import Path

from .explorer import OWNER

RUN = r'Software\Microsoft\Windows\CurrentVersion\Run'


def startup(enabled=None):
    """状態の照会は読み取り専用。同名の別の起動先には触れない。"""
    if enabled is not None and type(enabled) is not bool:
        raise ValueError('起動の指定が不正です。')
    if not getattr(sys, 'frozen', False):
        raise ValueError('配布用のPotion.exeから設定できます。')
    import winreg
    command = f'"{Path(sys.executable).absolute()}"'
    if len(command) > 260:
        raise ValueError('起動先のパスが長すぎます。')
    try:
        access = winreg.KEY_QUERY_VALUE
        if enabled is not None:
            access |= winreg.KEY_SET_VALUE
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN, 0, access) as key:
            try:
                value, kind = winreg.QueryValueEx(key, OWNER)
                if kind != winreg.REG_SZ or value != command:
                    raise ValueError('別の起動先が登録されています。')
                active = True
            except FileNotFoundError:
                active = False
            if enabled is True and not active:
                winreg.SetValueEx(key, OWNER, 0, winreg.REG_SZ, command)
            elif enabled is False and active:
                winreg.DeleteValue(key, OWNER)
            return {'enabled': active if enabled is None else enabled}
    except OSError:
        raise ValueError('Windowsのスタートアップ設定にアクセスできません。') from None
