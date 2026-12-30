"""ループバック限定の通信。本文の読出しも起動トークンで認可する。"""

import json
from . import protection
import logging
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import __version__
from .storage import MAX_DOCUMENT, ConflictError, fingerprint, image_info, validate as validate_page
from .external import ExternalFiles, convert_local, potion_file
from .diagram_export import DiagramExports, DiagramExportError
from .filesystem import FileCheckError, LocalReader, local_reader
from .preferences import Preferences, SETTINGS, upgrade, validate
from .tree import PageTree
from .templates import Templates, TemplateError
from .shared import Shared, SharedError
from .image_references import ImageReferences
from .importing import ImportFailure, ImportJobs
from .file_requests import link_code

WEB_ROOT = Path(__file__).parent / "web"
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon"}
CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"


class Lifecycle:
    def __init__(self):
        self.started = time.monotonic()
        self.previous = self.started
        self.clients = {}
        self.lock = threading.Lock()
        self.exit_id = None
        self.exit_ready = set()
        self.exit_cancelled = False
        self.restart = False

    def request_exit(self, *, restart=False):
        with self.lock:
            # 二重クリックや別ウィンドウからの再要求で保存確認をやり直さない。
            if self.exit_id:
                return self.exit_id if self.restart == restart else None
            self.exit_id = secrets.token_hex(12)
            self.exit_ready.clear()
            self.exit_cancelled = False
            self.restart = restart
            return self.exit_id

    def exit_state(self, client):
        with self.lock:
            return {"exit": self.exit_id if client not in self.exit_ready else None,
                    "restart": self.restart}

    def acknowledge_exit(self, client, request_id, cancel=False):
        with self.lock:
            if not self.exit_id or request_id != self.exit_id:
                raise ValueError("終了要求が変わりました。画面から再度お試しください。")
            if cancel:
                self.exit_id = None
                self.exit_ready.clear()
                self.exit_cancelled = True
                self.restart = False
            else:
                self.exit_ready.add(client)

    def can_exit(self):
        with self.lock:
            # 応答のない画面も勝手に破棄しない。閉鎖通知か保存完了の応答を待つ。
            return self.exit_id is not None and all(closed or key in self.exit_ready for key, (_, closed) in self.clients.items())

    def touch(self, client, closed=False):
        if not isinstance(client, str) or not 1 <= len(client) <= 64:
            raise ValueError("ウィンドウの識別情報が不正です。")
        with self.lock:
            now = time.monotonic()
            self.clients = {key: value for key, value in self.clients.items()
                            if not value[1] or now - value[0] < 20}
            if client not in self.clients and len(self.clients) >= 32:
                raise ValueError("開いているウィンドウが多すぎます。")
            self.clients[client] = (time.monotonic(), closed)

    def expired(self, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            # 監視スレッドも止まった期間はスリープ等とみなし、復帰の猶予を与える。
            if now - self.previous > 15:
                gap = now - self.previous
                self.started += gap
                self.clients = {key: (seen + gap, closed) for key, (seen, closed) in self.clients.items()}
            self.previous = now
            if not self.clients:
                return now - self.started > 90
            return all(now - seen > (20 if closed else 600) for seen, closed in self.clients.values())


class Server(ThreadingHTTPServer):
    daemon_threads = False
    block_on_close = True

    def __init__(self, store, *, local=None, shared_root=None):
        self.window_bars = None
        self.page_credentials = {}
        self.import_jobs = ImportJobs()
        self.slots = threading.BoundedSemaphore(32)
        self.request_queue_size = 32
        super().__init__(("127.0.0.1", 0), Handler)
        self.store = store
        self.token = secrets.token_urlsafe(32)
        self.origin = "http://127.0.0.1:" + str(self.server_port)
        self.life = Lifecycle()
        self.upload_slots = threading.BoundedSemaphore(4)
        self.update_version = None
        self.preferences = Preferences(store.root)
        self.tree = PageTree(store)
        self.templates = Templates(store)
        self.shared = Shared(store, root=shared_root)
        self.images = ImageReferences(store)
        self.diagram_exports = DiagramExports(store)
        self.external = ExternalFiles(store.root, store.author, local, shared_root=self.shared.root)
        self.incoming = threading.Event()
        self.listeners = threading.BoundedSemaphore(4)
        self.reader = LocalReader()

    def open_external(self, path):
        with self.external.lock:
            if isinstance(path, str) and path.lower().startswith('potion:'):
                if len(self.external.queue) >= 100:
                    raise ValueError('起動要求が多すぎます。')
                self.external.queue.append(link_code(path))
            else:
                self.external.enqueue(path)
            self.incoming.set()

    def server_close(self):
        if hasattr(self, 'incoming'):
            self.incoming.set()
        super().server_close()
        if hasattr(self, 'reader'):
            self.reader.close()
        if hasattr(self, 'shared'):
            self.shared.close()
        if hasattr(self, 'life'):
            clients = self.life.clients
            if self.life.can_exit() or (clients and all(closed for _, closed in clients.values())):
                self.store.discard_unopened()
        if self.window_bars:
            self.window_bars.release()

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            self.close_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            self.close_request(request)
            raise

    def process_request_thread(self, request, address):
        context = local_reader.set(self.reader)
        try:
            super().process_request_thread(request, address)
        finally:
            local_reader.reset(context)
            self.slots.release()

    def shutdown_request(self, request):
        # pdftosvgで記録されたWindowsの再接続問題を避ける。待機は最長2秒。
        deadline = time.monotonic() + 2
        try:
            while time.monotonic() < deadline:
                request.settimeout(max(0.01, deadline - time.monotonic()))
                if not request.recv(65536):
                    break
        except OSError:
            pass
        self.close_request(request)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    timeout = 10

    def log_message(self, *args):
        pass

    def send(self, status, body, mime="application/json; charset=utf-8"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        for key, value in {"Content-Type": mime, "Content-Length": str(len(body)),
                           "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                           "Referrer-Policy": "no-referrer", "Content-Security-Policy": CSP,
                           "X-Frame-Options": "DENY"}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def guard(self, writing=False):
        host = self.server.origin.removeprefix("http://")
        origins = self.headers.get_all("Origin", [])
        if self.headers.get_all("Host", []) != [host]:
            return False
        if len(origins) > 1 or (origins and origins != [self.server.origin]):
            return False
        if writing and origins != [self.server.origin]:
            return False
        return self.headers.get("Sec-Fetch-Site", "same-origin") in ("same-origin", "none")

    def do_GET(self):
        if not self.guard():
            self.send(403, {"error": "この接続は許可されていません。"})
            return
        # 起動要求の有無だけを通知する。保存用の同時POST枠や共有先は使わない。
        if self.path == '/api/incoming':
            if self.headers.get("X-Potion-Token") != self.server.token:
                self.send(403, {"error": "認証が必要です。"})
                return
            if not self.server.listeners.acquire(blocking=False):
                self.send(200, {"busy": True})
                return
            try:
                self.send(200, {"pending": self.server.incoming.wait(8)})
            except ConnectionError:
                pass
            finally:
                self.server.listeners.release()
            return
        name = "index.html" if self.path == "/" or self.path.startswith("/?") else self.path.removeprefix("/")
        # 静的資材だけの明示的な許可リスト。文書ディレクトリは配信しない。
        if name not in {
            "index.html", "app.js", "editor.js", "editor.css", "blocks.js", "blocks.css", "katex.js", "pdf.js", "pdf.worker.js", "vendor.js", "mermaid.js",
            "diagram-editor.js", "diagram-window.js", "diagram-window.css", "diagram-selection.css",
            "diagram-catalog.js", "diagram-data.js", "diagram-data.css", "diagram-fields.js",
            "diagram-export.js", "diagrams.js", "tab-windows.js", "tab-strip.js", "window-bar.js",
            "window-bar.css", "toc.js", "save-worker.js", "shared.js", "shared.css", "shared-page.js",
            "shared-dialogs.js", "history.js", "page-menu.js", "page-actions.js", "page-actions.css",
            "settings.css", "templates.js", "templates.css", "sidebar.css", "page-search.js", "potion-logo.js", "opening.js",
            "autosave.js", "clipboard.js", "tables.js", "colors.js", "table-markdown.js", "columns.js", "emoji.js", "icons.js", "settings.js",
            "sidebar.js", "block-menu.js", "block-selection.js", "transfer.js", "tree.js", "potion.png", "favicon.ico", "THIRD_PARTY_LICENSES.txt",
            *{f'emoji-{group}.json' for group in (0,1,3,4,5,6,7,8,9)},
        }:
            self.send(404, {"error": "見つかりません。"})
            return
        path = WEB_ROOT / name
        try:
            data = path.read_bytes()
        except OSError:
            self.send(404, {"error": "見つかりません。"})
            return
        self.send(200, data, MIME[path.suffix])

    def do_POST(self):
        if not self.guard(writing=True):
            self.send(403, {"error": "この接続は許可されていません。"})
            return
        if not self.server.upload_slots.acquire(blocking=False):
            self.send(503, {"error": "処理が混み合っています。少し待って再試行してください。"})
            return
        try:
            self.handle_post()
        except ConnectionError:
            # 保存の確定後に画面が閉じても、二度目のHTTP応答を試みない。
            pass
        finally:
            self.server.upload_slots.release()

    def handle_post(self):
        try:
            lengths = self.headers.get_all("Content-Length", [])
            size = int(lengths[0]) if len(lengths) == 1 else -1
            if self.headers.get("Transfer-Encoding") or not 0 < size <= MAX_DOCUMENT + 4096:
                self.send(413, {"error": "送信できるサイズを超えています。"})
                return
            if self.path != "/api/leave" and self.headers.get("X-Potion-Token") != self.server.token:
                self.send(403, {"error": "Potionを起動し直してください。"})
                return
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("送信が完了していません。")
            body = json.loads(data)
            if not isinstance(body, dict):
                raise ValueError("形式が不正です。")
            if self.path == "/api/leave" and body.get("token") != self.server.token:
                self.send(403, {"error": "Potionを起動し直してください。"})
                return
            self.server.life.touch(body.get("client"))
            session_keys = self.server.page_credentials.setdefault(body['client'], {})
            context = protection.credentials.set(session_keys)
            try:
                if self.path in ('/api/import', '/api/external-open') and 'importId' in body:
                    with self.server.import_jobs.track(body):
                        result = self.dispatch(body)
                else:
                    result = self.dispatch(body)
            finally:
                protection.credentials.reset(context)
                if self.path == "/api/leave":
                    self.server.shared.close(body['client'])
            if self.path == "/api/leave":
                if self.server.window_bars:
                    self.server.window_bars.release(body['client'])
                self.server.life.touch(body.get("client"), True)
                self.server.page_credentials.pop(body["client"], None)
                self.server.external.close(body["client"])
                self.server.diagram_exports.forget(body["client"])
            self.send(200, result)
        except protection.PasswordRequired as exc:
            self.send(423, {'error':str(exc), 'passwordRequired':True})
        except (ImportFailure, DiagramExportError, SharedError, TemplateError) as exc:
            self.send(400, {"error": str(exc)})
        except ConflictError as exc:
            self.send(409, {"error": str(exc)})
        except FileCheckError as exc:
            self.send(503, {"error": str(exc)})
        except (ValueError, KeyError, TypeError, RecursionError):
            self.send(400, {"error": "内容を読み取れません。形式・画像・サイズを確認してください。"})
        except ConnectionError:
            raise
        except OSError:
            logging.getLogger("potion").warning("file operation failed")
            self.send(500, {"error": "ファイルに保存できません。空き容量と保存先へのアクセスを確認してください。"})

    def dispatch(self, body):
        store = self.server.store
        if self.path == '/api/import-cancel':
            self.server.import_jobs.cancel(body)
            return {'ok': True}
        if self.path == '/api/templates':
            return self.server.templates.dispatch(body)
        if self.path == '/api/shared':
            return self.server.shared.dispatch(body)
        if self.path == '/api/window':
            if not self.server.window_bars:
                return {'enabled': False}
            return self.server.window_bars.dispatch(body['client'], body.get('action'))
        if self.path == '/api/diagram-export':
            return self.server.diagram_exports.dispatch(body)
        if self.path == '/api/external-open':
            try:
                return self.server.external.open(body)
            finally:
                with self.server.external.lock:
                    if not self.server.external.queue:
                        self.server.incoming.clear()
        if self.path == '/api/external-recent':
            return self.server.external.recent.items()
        if self.path == '/api/external-remember':
            return self.server.external.remember(body)
        if self.path == '/api/external-save':
            return self.server.external.save(body)
        if self.path == '/api/external-close':
            self.server.external.close(body['client'], body['id'])
            return {'ok': True}
        if self.path == '/api/import':
            import base64
            from .importing import SELECTABLE_FILES, convert_request, MAX_IMPORT
            if body.get('mode') in {'file', 'html'}:
                name = Path(body['name']).name
                raw = base64.b64decode(body['data'], validate=True)
                if len(raw) > MAX_IMPORT:
                    raise ImportFailure('16MB以下のファイルを選んでください。')
                if name.lower().endswith('.potion.json'):
                    return {**potion_file(raw), 'kind': 'potion'}
                if name.lower().endswith(SELECTABLE_FILES) and 'sheets' in body:
                    return convert_request(body)
                return convert_local(name, raw)
            return convert_request(body)
        if self.path == '/api/tree':
            pages=store.names()
            if 'action' in body: return self.server.tree.update(body.get('revision'),body['action'],pages)
            return self.server.tree.read(pages)
        if self.path == '/api/preferences':
            if 'favorite' in body:
                return self.server.preferences.favorite(body['favorite'], body.get('enabled'))
            if 'patch' in body:
                return self.server.preferences.update(body['patch'])
            return self.server.preferences.read()
        if self.path == '/api/settings':
            action = body.get('action', 'info')
            if action == 'fonts':
                from .fonts import installed_fonts
                return {'fonts': installed_fonts()}
            if action == 'startup':
                if not getattr(self.server, 'allow_registration', False):
                    raise ValueError('通常起動したPotion.exeから設定してください。')
                from .startup import startup
                return startup(body.get('enabled'))
            if action == 'register-handlers':
                from .explorer import register_handlers
                if not getattr(self.server, 'allow_registration', False):
                    raise ImportFailure('通常起動した配布用のPotion.exeから登録してください。')
                try:
                    register_handlers(store.root, settings=True)
                except (OSError, ValueError):
                    raise ImportFailure('起動先を登録できません。配布版の配置先・同名の登録と管理設定をご確認ください。') from None
                return {'ok': True}
            if action == 'info':
                return {'defaults': {**SETTINGS, 'sidebarPinned': True}, 'version': __version__,
                        'update': self.server.update_version,
                        'updateConfigured': bool(getattr(self.server, 'update_folder', '')),
                        'root': str(store.root), 'exportFolder': str(store.root / 'exports'),
                        'preferencesFile': str(self.server.preferences.path)}
            if action == 'check-update':
                from .release import latest_version
                folder = getattr(self.server, 'update_folder', '')
                if not folder: return {'update': None, 'message': '更新先は設定されていません。'}
                try: latest = latest_version(folder)
                except Exception:
                    raise ImportFailure('更新先を確認できませんでした。接続先とアクセス権をご確認ください。') from None
                self.server.update_version = latest
                return {'update': latest, 'message': '新しいバージョン ' + latest + ' が利用できます。' if latest else '既に最新の状態です'}
            values = upgrade(body.get('values'))
            if set(values) - (SETTINGS.keys() | {'sidebarPinned'}):
                raise ValueError('Potionの個人設定を選んでください。')
            validate(values)
            if action == 'validate': return values
            if action == 'export':
                from uuid import uuid4
                from .export_dialog import choose_export
                selected=choose_export('Potion-settings.json')
                if not selected:return {'cancelled':True}
                path=Path(selected)
                return store.write_export(path, json.dumps({'potionSettings': 1, 'values': values}, ensure_ascii=False, indent=2))
            raise ValueError('設定の操作が不明です。')
        if self.path == "/api/list":
            return {"pages": store.names() if body.get("brief") else store.list(), "recovery": [] if body.get("brief") else store.recoveries(), "version": __version__, "root": str(store.root)}
        if self.path == '/api/page-summary':
            return store.summary(body['id'])
        if self.path == '/api/recoveries':
            return {'recovery': store.recoveries(startup=True)}
        if self.path == '/api/recovery-preview':
            page = store.preview_copy(body['id'], body['digest'])
            return {**page, 'previews': self.server.images.previews(page['document'])}
        if self.path == '/api/recovery-delete':
            return store.discard_copy(body['id'], body['digest'])
        if self.path == '/api/delete-plan':
            return self.server.tree.delete_plan(body['id'])
        if self.path == '/api/delete':
            return self.server.tree.delete(body['id'], body['revision'], body['pages'])
        if self.path == "/api/image-reference":
            return self.server.images.choose()
        if self.path == '/api/unlock':
            return store.unlock(body['id'], body['password'], body.get('recovery', False))
        if self.path == '/api/protect':
            return store.protect(body['id'], body['revision'], body['password'])
        if self.path == '/api/unprotect':
            return store.unprotect(body['id'], body['revision'])
        if self.path == '/api/lock':
            protection.credentials.get().pop(body['id'], None)
            return {'ok':True}
        if self.path == "/api/read":
            page=store.read(body["id"], skip_protected=body.get('skipProtected') is True)
            return {**page,"previews":self.server.images.previews(page["document"])}
        if self.path == "/api/create":
            return store.create(body.get("document"), body.get("assets"))
        if self.path == "/api/save":
            store.draft(body["client"], {key: body[key] for key in ("id", "revision", "document", "assets")})
            result = store.save(body["id"], body["revision"], body["document"], body["assets"])
            store.clear_draft(body["client"], body["id"], body["document"], body["assets"])
            return result
        if self.path == "/api/draft":
            return store.draft(body["client"], {key: body[key] for key in ("id", "revision", "document", "assets")})
        if self.path == "/api/restore":
            return store.apply_copy(body['id'], body['digest'], body['revision'])
        if self.path == '/api/open-export':
            try:return store.open_export(body.get('exportId'),body.get('target'))
            except (ValueError,OSError,NotImplementedError):raise ImportFailure('開けませんでした。出力ファイルの移動・変更や、既定のアプリの設定を確認してください。') from None
        if self.path == "/api/export":
            if 'document' in body:
                validate_page(body['document'], body['assets'])
                return store.export_payload(body, body['format'], choose=True)
            payload = store.read(body['id'])
            return store.export_payload({**payload, 'folders': body.get('folders', [])},
                                        body.get('format', 'markdown'), choose=True)
        if self.path == "/api/bookmark":
            from .website import bookmark
            return bookmark(body.get('url'))
        if self.path == "/api/image":
            data, size = image_info(body["uri"])
            return {"key": "potion-asset:" + fingerprint(data), "uri": body["uri"], "width": size[0]}
        if self.path == "/api/exit-ready":
            self.server.life.acknowledge_exit(body['client'], body['request'], body.get('cancel', False))
            return {"ok": True}
        if self.path in ("/api/exit", "/api/restart"):
            request_id = self.server.life.request_exit(restart=self.path == "/api/restart")
            if not request_id:
                raise ValueError("すでに終了または再起動の処理中です。")
            return {"ok": True, "exit": request_id}
        if self.path in ("/api/ping", "/api/leave"):
            if self.path == '/api/leave' and body.get('drafts'):
                if not isinstance(body['drafts'], list) or len(body['drafts']) > 100:
                    raise ValueError('保護するタブが多すぎます。')
                for draft in body['drafts']:
                    store.draft(body['client'], draft)
            if self.path == "/api/leave" and body.get("draft"):
                store.draft(body["client"], body["draft"])
            return {"ok": True, **self.server.life.exit_state(body['client']),
                    "external": bool(self.server.external.queue), "update": self.server.update_version}
        raise ValueError("不明な操作です。")
