"""既存の暗号ライブラリを利用した、ページ単位のパスワード保護。"""
import base64
import json
import os
from contextvars import ContextVar
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
from cryptography.exceptions import InvalidTag

credentials = ContextVar('page_credentials', default=None)


class PasswordRequired(ValueError):
    pass


def locked(value):
    return isinstance(value, dict) and value.get('format') == 'potion-locked'


def derive(password, salt):
    if not isinstance(password, str) or not 1 <= len(password) <= 1024:
        raise PasswordRequired('パスワードを1〜1024文字で入力してください。')
    return Scrypt(salt=salt, length=32, n=2**17, r=8, p=1).derive(password.encode('utf-8'))


def seal(raw, page_id, credential):
    salt, key = credential
    nonce = os.urandom(12)
    data = AESGCM(key).encrypt(nonce, raw, ('Potion:1:' + page_id).encode())
    return json.dumps({'format':'potion-locked', 'version':1, 'id':page_id,
        'salt':base64.b64encode(salt).decode(), 'nonce':base64.b64encode(nonce).decode(),
        'data':base64.b64encode(data).decode()}, separators=(',', ':')).encode()


def unseal(value, credential):
    try:
        if set(value) != {'format','version','id','salt','nonce','data'} or value['version'] != 1:
            raise ValueError()
        salt = base64.b64decode(value['salt'], validate=True)
        nonce = base64.b64decode(value['nonce'], validate=True)
        if len(salt) != 16 or len(nonce) != 12 or credential[0] != salt:
            raise ValueError()
        return AESGCM(credential[1]).decrypt(nonce, base64.b64decode(value['data'], validate=True), ('Potion:1:' + value['id']).encode())
    except (ValueError, TypeError, KeyError, InvalidTag):
        raise PasswordRequired('パスワードが違うか、保護データが破損しています。') from None


def decode(raw, page_id=None):
    value = json.loads(raw)
    if not locked(value):
        return value
    if page_id is not None and value.get('id') != page_id:
        raise PasswordRequired('保護ページのIDが一致しません。')
    credential = (credentials.get() or {}).get(value.get('id'))
    if credential is None:
        raise PasswordRequired('パスワードを入力してください。')
    return json.loads(unseal(value, credential))
