"""文書を管理する。ブラウザから保存先のパスは受け取らない。"""

import base64
import hashlib
import io
import json
import os
import re
import threading
import subprocess
from pathlib import Path
from uuid import uuid4
from datetime import datetime, timezone

from PIL import Image
from .table_format import CELL_STYLE, validate_table
from .filesystem import inspect_path, ensure_directories, list_files, list_names, write_file, remove_file, read_file

from . import protection
from .blocks import validate_block, export_breadcrumbs

MAX_DOCUMENT = 24 * 1024 * 1024
MAX_IMAGE = 8 * 1024 * 1024
MAX_PIXELS = 16_000_000
NODES = {"doc", "pageTitle", "paragraph", "text", "hardBreak", "heading", "blockquote",
         "bulletList", "orderedList", "listItem", "taskList", "taskItem", "codeBlock",
         "horizontalRule", "image", "details", "detailsSummary", "detailsContent",
         "table", "tableRow", "tableHeader", "tableCell", "rawBlock", "columns", "column", "callout", "bookmark", "attachment", "pdf", "equation", "breadcrumb", "tableOfContents"}
ATTRS = {
    "doc": {"icon", "wide", "small", "font"}, "heading": {"level"},
    "callout": {"icon", "tone", "ink", "picture"}, "detailsSummary": {"level"},
    "bookmark": {"url", "title", "description", "caption", "picture"},
    "attachment": {"filename", "data", "caption"}, "pdf": {"filename", "data", "caption"},
    "equation": {"formula", "mathml"},
    "orderedList": {"start", "type"}, "taskItem": {"checked"},
    "codeBlock": {"language", "lines", "wrap"}, "details": {"open", "tone", "ink"}, "column": {"weight"},
    "image": {"src", "alt", "title", "width", "height", "align", "reference"},
    "table": {"calculations"}, "tableRow": {"height"},
    "tableCell": CELL_STYLE | {"colspan", "rowspan", "colwidth", "align"},
    "tableHeader": CELL_STYLE | {"colspan", "rowspan", "colwidth", "align"},
}


class ConflictError(ValueError):
    """読込み後にファイルが変わった。上書きせず別ページへ救出する。"""


def blank():
    return {"type": "doc", "content": [{"type": "pageTitle"}, {"type": "paragraph"}]}


def fingerprint(data):
    return hashlib.sha256(data).hexdigest()


def atomic_write(path, data):
    """同じフォルダーの一時ファイルを同期してから置換する。"""
    write_file(path, data)


def image_info(uri):
    if not isinstance(uri, str) or not re.match(r"^data:image/(png|jpeg);base64,", uri):
        raise ValueError("PNGまたはJPEG画像を選んでください。")
    if len(uri) > MAX_IMAGE * 4 // 3 + 64:
        raise ValueError("画像は1枚8MB以下にしてください。")
    try:
        data = base64.b64decode(uri.split(",", 1)[1], validate=True)
        if len(data) > MAX_IMAGE:
            raise ValueError()
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in ("PNG", "JPEG") or image.width * image.height > MAX_PIXELS:
                raise ValueError()
            expected = "image/png" if image.format == "PNG" else "image/jpeg"
            if not uri.startswith("data:" + expected + ";"):
                raise ValueError()
            size = image.size
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
        return data, size
    except Exception as exc:
        raise ValueError("画像を読み取れません。PNG/JPEG、8MB・1600万画素以下にしてください。") from exc


def validate(document, assets):
    if not isinstance(assets, dict) or len(assets) > 100:
        raise ValueError("画像は1ページ100枚以下にしてください。")
    for key, uri in assets.items():
        if not re.fullmatch(r"potion-asset:[0-9a-f]{64}", key):
            raise ValueError("画像の参照が不正です。")
        data, _ = image_info(uri)
        if key != "potion-asset:" + fingerprint(data):
            raise ValueError("画像の内容が一致しません。")
    count = 0

    def visit(node, depth=0):
        nonlocal count
        count += 1
        if depth > 48 or count > 30000 or not isinstance(node, dict) or node.get("type") not in NODES:
            raise ValueError("対応していない文書形式です。元のファイルは変更しません。")
        if not isinstance(node.get("content", []), list) or not isinstance(node.get("attrs", {}), dict):
            raise ValueError("文書の構造が不正です。")
        if set(node) - {"type", "content", "attrs", "text", "marks"}:
            raise ValueError("未知の編集情報があります。元のファイルは変更しません。")
        attrs = node.get("attrs", {})
        if set(attrs) - ATTRS.get(node["type"], set()):
            raise ValueError("未知のブロック設定があります。元のファイルは変更しません。")
        validate_block(node)
        if node["type"] in ("table", "tableCell", "tableHeader"):
            validate_table(attrs)
        if 'picture' in attrs and attrs['picture'] != '':
            if not isinstance(attrs['picture'], str) or len(attrs['picture']) > 800000:
                raise ValueError('サムネイルが大きすぎます。')
            image_info(attrs['picture'])
        for name, value in attrs.items():
            if name in {"open", "checked", "lines", "wrap", "wide", "small"} and not isinstance(value, bool):
                raise ValueError("設定値が不正です。")
            if name in {"width", "height", "start", "colspan", "rowspan", "level"} and value is not None:
                if type(value) is not int or not 1 <= value <= 100000:
                    raise ValueError("大きさや番号の設定が不正です。")
            if name == "colwidth" and value is not None:
                if not isinstance(value, list) or len(value) > 100 or any(type(v) is not int or not 0 <= v <= 100000 for v in value):
                    raise ValueError("表の列幅が不正です。")
            if name in {"src", "alt", "title", "font", "icon", "language", "align", "type"} and value is not None and not isinstance(value, str):
                raise ValueError("文字の設定が不正です。")
        if node['type']=='image' and attrs.get('align','center') not in ('left','center','right'):
            raise ValueError('画像の配置が不正です。')
        if node['type']=='columns' and (not 2<=len(node.get('content',[]))<=4 or any(child.get('type')!='column' for child in node.get('content',[]))):
            raise ValueError('列は2〜4列にしてください。')
        if node['type']=='column' and 'weight' in attrs:
            if type(attrs['weight']) is not int or not 1 <= attrs['weight'] <= 100000:
                raise ValueError('列幅が不正です。')
        if node['type']=='column' and not node.get('content'):
            raise ValueError('列の本文がありません。')
        if "text" in node and not isinstance(node["text"], str):
            raise ValueError("本文の形式が不正です。")
        if not isinstance(node.get("marks", []), list):
            raise ValueError("文字装飾の形式が不正です。")
        for mark in node.get("marks", []):
            if not isinstance(mark, dict) or mark.get("type") not in {"bold", "italic", "underline", "strike", "code", "link", "textColor", "highlight"}:
                raise ValueError("対応していない文字装飾です。")
            if set(mark) - {"type", "attrs"} or not isinstance(mark.get("attrs", {}), dict):
                raise ValueError("未知の文字装飾があります。")
            allowed = {"href", "target", "rel", "class", "title"} if mark["type"] == "link" else ({'color'} if mark['type'] in ('textColor','highlight') else set())
            if mark['type'] == 'textColor' or (mark['type'] == 'highlight' and 'color' in mark.get('attrs', {})):
                if not re.fullmatch(r'#[0-9a-fA-F]{6}', str(mark.get('attrs', {}).get('color', ''))):
                    raise ValueError('色の形式が不正です。')
            if set(mark.get("attrs", {})) - allowed:
                raise ValueError("未知のリンク設定があります。")
            if mark["type"] == "link" and not re.match(r"^(https?://|mailto:|#potion-(?:heading-\d{1,5}|path-[a-zA-Z0-9%._~-]{1,16384})\Z)", mark.get("attrs", {}).get("href", ""), re.I):
                raise ValueError("リンク先の形式が不正です。")
        if node['type']=='image':
            source=attrs.get('src','');reference=attrs.get('reference','')
            if not isinstance(reference,str) or len(reference)>4096 or any(ord(c)<32 for c in reference):raise ValueError('画像の参照が不正です。')
            if source not in assets and not (re.fullmatch('potion-file:[0-9a-f]{32}',source) and Path(reference).is_absolute()):raise ValueError('画像の参照が見つかりません。')
            if source in assets and reference:raise ValueError('埋込み画像に外部参照は指定できません。')
        for child in node.get("content", []):
            visit(child, depth + 1)

    visit(document)
    content = document.get("content", [])
    if document.get("type") != "doc" or len(content) < 2 or content[0].get("type") != "pageTitle":
        raise ValueError("ページの構造が不正です。")


def title_of(document):
    return "".join(n.get("text", "") for n in document["content"][0].get("content", []))[:200] or "無題"


def validate_payload(payload):
    if not isinstance(payload, dict) or payload.get("format") != "potion" or payload.get("version") not in (1, 2):
        raise ValueError("未知の保存形式です。元のファイルは変更しません。")
    expected = {"format", "version", "document", "assets"} | ({"metadata"} if payload['version'] == 2 else set())
    if set(payload) != expected:
        raise ValueError("未知の保存情報があります。元のファイルは変更しません。")
    if payload['version'] == 2:
        metadata = payload['metadata']
        if (not isinstance(metadata, dict) or set(metadata) != {'createdAt', 'updatedAt', 'updatedBy'}
                or any(not isinstance(value, str) or len(value) > 160 for value in metadata.values())):
            raise ValueError('更新情報の形式が不明です。元のファイルは変更しません。')
    validate(payload["document"], payload["assets"])


def encode_page(document, assets, previous, author):
    now = datetime.now(timezone.utc).isoformat(timespec='seconds')
    metadata = {'createdAt': previous.get('createdAt', now), 'updatedAt': now, 'updatedBy': author}
    payload = {'format': 'potion', 'version': 2, 'document': document, 'assets': assets, 'metadata': metadata}
    return json.dumps(payload, ensure_ascii=False).encode('utf-8'), metadata


class Store:
    def __init__(self, root, author='この端末'):
        self.root = Path(root).absolute()
        self.pages = self.root / "pages"
        ensure_directories([self.root, self.pages, self.root / "recovery", self.root / "exports"])
        self.lock = threading.RLock()
        self.handle = None
        self.exported = {}
        self.author = author or 'この端末'
        self.summaries = {}
        self.session_drafts = set()
        self.unopened = {}
        self.previewed = set()

    def acquire(self):
        import msvcrt
        self.handle = (self.root / ".workspace.lock").open("a+b")
        self.handle.seek(0)
        try:
            msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            self.handle.close()
            self.handle = None
            raise ValueError("この保存先は別のPotionが使用しています。先に開いたウィンドウを使ってください。") from exc

    def close(self):
        if self.handle:
            self.handle.close()
            self.handle = None

    def path(self, key):
        if not isinstance(key, str) or not re.fullmatch(r"[0-9a-f]{32}", key):
            raise ValueError("ページの指定が不正です。")
        path = self.pages / (key + ".potion.json")
        return path

    def read(self, key, info=None, skip_protected=False):
        with self.lock:
            path = self.path(key)
            info = info or inspect_path(path)
            if info["reparse"] or not info["file"]:
                raise ValueError("このファイルは開けません。")
            if info["length"] > MAX_DOCUMENT * 2:
                raise ValueError("ページが24MBを超えています。")
            raw = read_file(path)
            if skip_protected and protection.locked(json.loads(raw)):
                raise protection.PasswordRequired('保護ページは自動読込みしません。')
            payload = protection.decode(raw, key)
            validate_payload(payload)
            return {**payload, "id": key, "revision": fingerprint(raw), "protected": protection.locked(json.loads(raw))}

    def names(self):
        return [{"id": key, **self.summaries.get(key, {"title": item['name'], "pending": True})}
                for item in sorted(list_names(self.pages, '*.potion.json'), key=lambda item: item['name'])
                if re.fullmatch('[0-9a-f]{32}', key := item['name'].split('.')[0])]

    def summary(self, key):
        try:
            page = self.read(key, skip_protected=True)
            value = {'title':'保護されたページ', 'protected':True} if page.get('protected') else {"title": title_of(page['document']), "icon": page['document'].get('attrs', {}).get('icon', '')}
        except protection.PasswordRequired:
            value = {'title':'保護されたページ', 'protected':True}
        except (ValueError, OSError, KeyError, TypeError, RecursionError):
            value = {"title": "読み取れないページ", "invalid": True}
        self.summaries[key] = value
        return {"id": key, **value}

    def list(self):
        return [self.summary(item['id']) for item in self.names()]

    def save(self, key, revision, document, assets):
        validate(document, assets)
        with self.lock:
            path = self.path(key)
            info = inspect_path(path)
            if info["reparse"] or info["length"] > MAX_DOCUMENT * 2:
                raise ValueError("このファイルには保存できません。")
            previous = read_file(path) if info["exists"] else None
            try:
                previous_page=self.read(key,info) if previous is not None else None
            except (ValueError, KeyError, TypeError):
                if fingerprint(previous) != revision:
                    raise ConflictError('ページが外部で変更されました。元のファイルは上書きしません。') from None
                raise
            # 応答だけが途絶えた保存の再試行。同じ内容なら新しい編集を上書きしない。
            if previous_page and previous_page['document']==document and previous_page['assets']==assets:
                return {"id": key, "revision": fingerprint(previous),'metadata':previous_page.get('metadata',{})}
            if (fingerprint(previous) if previous is not None else None) != revision:
                raise ConflictError("他の操作でページが変更されました。「別ページに保護」で編集内容を残してください。")
            raw, metadata = encode_page(document, assets, (previous_page or {}).get('metadata', {}), self.author)
            if len(raw)>MAX_DOCUMENT:raise ValueError('ページが24MBを超えています。画像を減らしてください。')
            if previous_page and previous_page.get('protected'):
                raw = protection.seal(raw, key, protection.credentials.get()[key])
            if previous is not None:
                self.read(key, info)
                atomic_write(path.with_suffix(".json.bak"), previous)
                if read_file(path) != previous:
                    raise ConflictError("保存中に外部変更がありました。上書きを中止しました。")
            atomic_write(path, raw)
            self.summaries[key] = {'title':'保護されたページ', 'protected':True} if previous_page and previous_page.get('protected') else {'title': title_of(document), 'icon': document.get('attrs', {}).get('icon', '')}
            return {"id": key, "revision": fingerprint(raw),'metadata':metadata}

    def unlock(self, key, password, recovery=False):
        path = self.root / 'recovery' / (key + '.json') if recovery else self.path(key)
        self.path(key)
        with self.lock:
            info = inspect_path(path)
            if not info['file'] or info['reparse'] or info['length'] > MAX_DOCUMENT * 2:
                raise ValueError('保護ページを読み取れません。')
            envelope = json.loads(read_file(path))
            if not protection.locked(envelope): return {'ok':True}
            salt = base64.b64decode(envelope['salt'], validate=True)
            if len(salt) != 16: raise ValueError('保護形式が不正です。')
            credential = (salt, protection.derive(password, salt))
            protection.unseal(envelope, credential)
            protection.credentials.get()[envelope['id']] = credential
            return {'ok':True}

    def protect(self, key, revision, password):
        with self.lock:
            page = self.read(key)
            if page['revision'] != revision: raise ConflictError('保護する前にページが変更されました。')
            if page.get('protected'): raise ValueError('すでに保護されています。')
            path = self.path(key)
            original = read_file(path)
            credential = (os.urandom(16), None)
            credential = (credential[0], protection.derive(password, credential[0]))
            copies = []
            backup = path.with_suffix('.json.bak')
            if inspect_path(backup)['file']: copies.append(backup)
            for item in list_files(self.root / 'recovery', '*.json'):
                candidate = self.root / 'recovery' / item['name']
                value = json.loads(read_file(candidate))
                if value.get('id') == key: copies.append(candidate)
            for candidate in copies:
                if inspect_path(candidate)['reparse']: raise ValueError('保護コピーを確認できません。')
                raw = read_file(candidate)
                envelope = json.loads(raw)
                if protection.locked(envelope):
                    old_salt = base64.b64decode(envelope['salt'], validate=True)
                    raw = protection.unseal(envelope, (old_salt, protection.derive(password, old_salt)))
                atomic_write(candidate, protection.seal(raw, key, credential))
            if read_file(path) != original: raise ConflictError('保護中にページが変更されました。')
            raw = protection.seal(original, key, credential)
            atomic_write(path, raw)
            protection.credentials.get()[key] = credential
            self.summaries[key] = {'title':'保護されたページ','protected':True}
            return {'revision':fingerprint(raw), 'protected':True}

    def unprotect(self, key, revision):
        """認証済みのページだけ保護を外す。既存の保護コピーは変更しない。"""
        with self.lock:
            page = self.read(key)
            if page['revision'] != revision:
                raise ConflictError('保護を削除する前にページが変更されました。')
            if not page.get('protected'):
                return {'revision': revision, 'protected': False}
            path = self.path(key)
            original = read_file(path)
            if fingerprint(original) != revision:
                raise ConflictError('保護を削除する前にページが変更されました。')
            raw = protection.unseal(json.loads(original), protection.credentials.get()[key])
            atomic_write(path.with_suffix('.json.bak'), original)
            if read_file(path) != original:
                raise ConflictError('保護の削除中にページが変更されました。')
            atomic_write(path, raw)
            protection.credentials.get().pop(key, None)
            self.summaries.pop(key, None)
            return {'revision': fingerprint(raw), 'protected': False}

    def create(self, document=None, assets=None):
        key = uuid4().hex
        return self.save(key, None, document or blank(), assets or {})

    def draft(self, client, payload):
        validate(payload["document"], payload["assets"])
        self.path(payload["id"])
        folder = self.root / "recovery"
        key = fingerprint((client + ':' + payload['id']).encode())[:32]
        path = folder / (key + ".json")
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        if len(raw) > MAX_DOCUMENT:
            raise ValueError("保護できるサイズを超えています。")
        with self.lock:
            info = inspect_path(self.path(payload['id']))
            is_protected = False
            if info['file']:
                try: is_protected = protection.locked(json.loads(read_file(self.path(payload['id']))))
                except (ValueError, UnicodeError): pass
            if (protection.credentials.get() or {}).get(payload['id']) or is_protected:
                credential = (protection.credentials.get() or {}).get(payload['id'])
                if credential is None: raise protection.PasswordRequired('保護ページを開き直してください。')
                raw = protection.seal(raw, payload['id'], credential)
            entries = list_files(folder, '*.json')
            if not any(item['name'] == path.name for item in entries) and len(entries) >= 128:
                raise ValueError("保護中のページが多すぎます。保存先のrecoveryフォルダーを確認してください。")
            atomic_write(path, raw)
            self.session_drafts.add(key)
            self.unopened.pop(key, None)
        return {"ok": True}

    def clear_draft(self, client, page_id, document, assets):
        path = self.root / "recovery" / (fingerprint((client + ':' + page_id).encode())[:32] + ".json")
        with self.lock:
            info = inspect_path(path)
            if not info['exists']:
                return
            payload = self.read_draft(path.stem, info)
            # 保存中のページ離脱が、より新しい編集を保護している場合は残す。
            if payload['document'] == document and payload['assets'] == assets:
                remove_file(path)
                self.session_drafts.discard(path.stem)

    def recoveries(self, startup=False):
        with self.lock:
            return self._recoveries(startup)

    def _recoveries(self, startup):
        result = []
        for info in list_files(self.root / "recovery", '*.json'):
            key = Path(info['name']).stem
            try:
                if startup and key in self.session_drafts:
                    continue
                raw = self._draft_bytes(key, info)
                digest = fingerprint(raw)
                payload = self.read_draft(key, raw=raw)
                self.path(payload['id'])
                result.append({"id": key, "title": title_of(payload["document"]), "icon": payload["document"].get("attrs",{}).get("icon","")})
            except protection.PasswordRequired:
                result.append({'id':key, 'title':'保護された復旧データ', 'protected':True})
            except (ValueError, OSError, KeyError, TypeError):
                result.append({"id": key, "title": "読めない保護データ（保存先で確認）", "invalid": True})
                continue
            result[-1]['digest'] = digest
            if startup and key not in self.previewed:
                self.unopened[key] = digest
        return result

    def _draft_bytes(self, key, info=None):
        self.path(key)
        path = self.root / "recovery" / (key + ".json")
        info = info or inspect_path(path)
        if info["reparse"] or not info["file"] or info["length"] > MAX_DOCUMENT * 2:
            raise ValueError("保護データを読み取れません。")
        return read_file(path)

    def read_draft(self, key, info=None, raw=None):
        payload = protection.decode(raw if raw is not None else self._draft_bytes(key, info))
        validate(payload["document"], payload["assets"])
        return payload

    def _checked_copy(self, key, digest):
        raw = self._draft_bytes(key)
        if fingerprint(raw) != digest or key in self.session_drafts:
            raise ConflictError('保護データが更新されました。画面を再読み込みしてください。')
        return raw

    def preview_copy(self, key, digest):
        with self.lock:
            raw = self._checked_copy(key, digest)
            self.previewed.add(key)
            self.unopened.pop(key, None)
            payload = self.read_draft(key, raw=raw)
            page_id = payload['id']
            path = self.path(page_id)
            revision = self.read(page_id)['revision'] if inspect_path(path)['exists'] else None
            return {**payload, 'revision': revision}

    def discard_copy(self, key, digest):
        with self.lock:
            self._checked_copy(key, digest)
            remove_file(self.root / 'recovery' / (key + '.json'))
            self.unopened.pop(key, None)
            return {'ok': True}

    def discard_unopened(self):
        for key, digest in list(self.unopened.items()):
            try:
                self.discard_copy(key, digest)
            except (OSError, ValueError):
                continue

    def apply_copy(self, key, digest, revision):
        with self.lock:
            raw = self._checked_copy(key, digest)
            payload = self.read_draft(key, raw=raw)
            page_id = payload['id']
            if protection.locked(json.loads(raw)):
                if not inspect_path(self.path(page_id))['exists']:
                    return self.restore(key)
                if not self.read(page_id)['protected']:
                    raise ConflictError('元ページの保護設定が変更されています。')
            result = self.save(page_id, revision, payload['document'], payload['assets'])
            self.discard_copy(key, digest)
            return result

    def restore(self, key):
        with self.lock:
            payload = self.read_draft(key)
            envelope = json.loads(read_file(self.root / 'recovery' / (key + '.json')))
            if protection.locked(envelope):
                credential = protection.credentials.get()[envelope['id']]
                new_id = uuid4().hex
                now = datetime.now(timezone.utc).isoformat(timespec='seconds')
                value = {'format':'potion','version':2,'document':payload['document'],'assets':payload['assets'],
                         'metadata':{'createdAt':now,'updatedAt':now,'updatedBy':self.author}}
                raw = protection.seal(json.dumps(value,ensure_ascii=False).encode('utf-8'), new_id, credential)
                atomic_write(self.path(new_id), raw)
                protection.credentials.get()[new_id] = credential
                self.summaries[new_id] = {'title':'保護されたページ','protected':True}
                result = {'id':new_id, 'revision':fingerprint(raw)}
            else:
                result = self.create(payload['document'], payload['assets'])
            remove_file(self.root / "recovery" / (key + ".json"))
            return result

    def export(self, key, format='markdown', choose=False):
        return self.export_payload(self.read(key), format, choose)

    def export_payload(self, payload, format, choose):
        from .markdown import markdown
        from .html_export import render_html, escape
        folder = self.root / "exports"
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', title_of(payload["document"]))[:60].strip('. ')
        extensions={'markdown':'md','html':'html','text':'txt'}
        if format not in extensions:raise ValueError('書出し形式を選んでください。')
        path = folder / ("Potion-" + (name or "無題") + "-" + uuid4().hex[:8] + '.'+extensions[format])
        if choose:
            from .export_dialog import choose_export
            selected=choose_export(path.name)
            if not selected:return {'cancelled':True}
            path=Path(selected)
        payload = export_breadcrumbs(payload)
        if format=='markdown':text=markdown(payload['document'],payload['assets'])
        elif format=='html':
            text='<!doctype html><html lang="ja"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; object-src data:; style-src \'unsafe-inline\'"><title>'+escape(title_of(payload['document']))+'</title><style>body{max-width:900px;margin:3em auto;padding:0 2em;line-height:1.7;font-family:system-ui,sans-serif}img{max-width:100%;height:auto}pre{padding:1em;background:#f5f5f5}table{max-width:100%}</style><body>'+render_html(payload['document'],payload['assets'])+'</body></html>'
        else:
            def text_of(node):
                if node['type']=='text':return node.get('text','')
                if node['type']=='image':return '[画像: '+(node.get('attrs',{}).get('alt') or '')+']\n'
                if node['type']=='hardBreak':return '\n'
                value=''.join(text_of(child) for child in node.get('content',[]))
                return value+('\n' if node['type'] not in ('doc','detailsContent') else '')
            text=text_of(payload['document'])
        return self.write_export(path, text)

    def write_export(self, path, content):
        data = content.encode("utf-8") if isinstance(content, str) else content
        atomic_write(path, data)
        export_id=uuid4().hex
        with self.lock:
            if len(self.exported)>=128:self.exported.pop(next(iter(self.exported)))
            self.exported[export_id]=(path,fingerprint(data))
        return {"path": str(path),"exportId":export_id}

    def open_export(self, export_id, target):
        with self.lock:
            if export_id not in self.exported or target not in ('file','folder'):raise ValueError('書き出したファイルを選んでください。')
            path,revision=self.exported[export_id]
        info=inspect_path(path);folder=inspect_path(path.parent)
        if not info['file'] or info['reparse'] or folder['reparse'] or info['length']>MAX_DOCUMENT*2:raise ValueError('書き出したファイルを開けません。')
        if fingerprint(read_file(path))!=revision:raise ValueError('書き出した後にファイルが変更されています。再度書き出してください。')
        if target=='file':os.startfile(str(path),'open')
        else:subprocess.Popen([str(Path(os.environ['SystemRoot'])/'explorer.exe'),str(path.parent)])
        return {'ok':True}
