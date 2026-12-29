"""既定値を構文として読む。設定ファイルに書かれたコードは実行しない。"""

import ast
import os
import sys
from pathlib import Path

from .filesystem import inspect_path

ROOT = Path(__file__).absolute().parents[1]
DEFAULTS = {"保管庫フォルダ": "","保存先フォルダ": "", "共有保管庫フォルダ": "", "リリース先フォルダ": "", "配布用フォルダ": "",
            "ログ先フォルダ": "", "端末作業フォルダ": "", "更新者名": "", "通知領域に常駐": True, "更新確認間隔秒": 3600}


def default_root():
    value = os.environ.get('LOCALAPPDATA')
    if not value or not Path(value).is_absolute():
        raise ValueError('ユーザーのローカル保存領域を取得できません。LOCALAPPDATAを確認してください。')
    return Path(value) / 'Potion'


def user_root():
    # 端末の作業場所を変えても、未指定の保管庫は従来の場所を開く。
    work = os.environ.get('POTION_LOCAL')
    if work and os.environ.get('POTION_LAUNCHER') and getattr(sys, 'frozen', False) and Path(work).is_absolute():
        return Path(work)
    return default_root()


def load_runtime_config():
    values = dict(load_config())
    vault = values['保管庫フォルダ'] or values['保存先フォルダ']
    import getpass
    login = getpass.getuser()
    if not login or login in ('.', '..') or any(c in login for c in '<>:"/\\|?*') or login.endswith(('.', ' ')):
        raise ValueError('WindowsのログインIDを取得できません。')
    values['保存先フォルダ'] = str((Path(vault) if vault else default_root() / '保管庫') / login)
    return values


def parse_config(text):
    values = {}
    # 旧版の実設定は引き続き読み取れるよう、廃止項目も型検査した後で除外する。
    known = {**DEFAULTS, "起動アニメーション": True}
    try:
        for node in ast.parse(text).body:
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                continue
            if not isinstance(node, ast.Assign) or len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
                raise ValueError()
            name = node.targets[0].id
            if name not in known or name in values:
                raise ValueError()
            value = ast.literal_eval(node.value)
            if type(value) is not type(known[name]):
                raise ValueError()
            if name.endswith("フォルダ") and value:
                if not Path(value).is_absolute() or any(ord(c) < 32 or c == '"' for c in value):
                    raise ValueError()
            if name == "更新確認間隔秒" and not 60 <= value <= 86400:
                raise ValueError()
            if name=='更新者名' and (len(value)>120 or any(ord(c)<32 for c in value)):raise ValueError()
            values[name] = value
    except (SyntaxError, ValueError, TypeError) as exc:
        raise ValueError("既定設定を読み取れません。設定名・型・絶対パスを確認してください。") from exc
    values.pop("起動アニメーション", None)
    return values


def load_config():
    # EXEにはビルド時に確定した設定を同梱。ソースでは実設定がなければサンプル。
    actual = ROOT / 'potion_config.py'
    if getattr(sys, 'frozen', False) or inspect_path(actual)['file']:
        source = actual
    else:
        source = ROOT / 'potion_config.example.py'
    return {**DEFAULTS, **parse_config(source.read_text(encoding='utf-8-sig'))}


def config_text(values):
    return '"""ビルド時の既定設定（生成物）。"""\n' + ''.join(f'{key} = {value!r}\n' for key, value in values.items())
