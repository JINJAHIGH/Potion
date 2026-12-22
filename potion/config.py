"""既定値を構文として読む。設定ファイルに書かれたコードは実行しない。"""

import ast
import os
import sys
from pathlib import Path

from .filesystem import inspect_path

ROOT = Path(__file__).absolute().parents[1]
DEFAULTS = {"保存先フォルダ": "", "リリース先フォルダ": "", "配布用フォルダ": "",
            "ログ先フォルダ": "", "更新者名": "", "通知領域に常駐": True, "起動アニメーション": True, "更新確認間隔秒": 3600}
PERSONAL_KEYS = {'保存先フォルダ', 'ログ先フォルダ', '更新者名'}


def user_root():
    value = os.environ.get('LOCALAPPDATA')
    if not value or not Path(value).is_absolute():
        raise ValueError('ユーザーのローカル保存領域を取得できません。LOCALAPPDATAを確認してください。')
    return Path(value) / 'Potion'


def load_runtime_config():
    values = load_config()
    # 共通EXEの個人用パスを使わず、実行したユーザーの設定だけを適用する。
    values.update({key: DEFAULTS[key] for key in PERSONAL_KEYS})
    source = user_root() / 'potion_config.py'
    info = inspect_path(source)
    if info['exists']:
        if not info['file'] or info['length'] > 16384:
            raise ValueError('個人設定ファイルを読み取れません。')
        personal = parse_config(source.read_text(encoding='utf-8-sig'))
        if set(personal) - PERSONAL_KEYS:
            raise ValueError('個人設定には保存先フォルダ・ログ先フォルダ・更新者名だけを指定してください。')
        values.update(personal)
    return values


def parse_config(text):
    values = {}
    try:
        for node in ast.parse(text).body:
            if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                continue
            if not isinstance(node, ast.Assign) or len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
                raise ValueError()
            name = node.targets[0].id
            if name not in DEFAULTS or name in values:
                raise ValueError()
            value = ast.literal_eval(node.value)
            if type(value) is not type(DEFAULTS[name]):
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
