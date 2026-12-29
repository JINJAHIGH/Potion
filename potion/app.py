"""既存Edgeを開く。ブラウザ全体の終了や設定変更はしない。"""

import argparse
import ctypes
import logging
import os
import subprocess
import sys
import threading
from pathlib import Path

from . import __version__
from . import explorer
from .file_requests import FileRequests, link_code
from .server import Server
from .window_bar import WindowBars
from .window_host import open_host
from .storage import Store
from .filesystem import inspect_paths, ensure_directories
from .config import load_runtime_config, user_root
from .desktop import Desktop, show_event, signal_event
from .release import LAUNCHER, latest_version
from .preferences import DEFAULTS as PREFERENCE_DEFAULTS


def find_edge():
    import winreg
    candidates = []
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            with winreg.OpenKey(hive, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe") as key:
                path = Path(winreg.QueryValueEx(key, None)[0])
                candidates.append(path)
        except OSError:
            pass
    for name in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        if os.environ.get(name):
            path = Path(os.environ[name]) / "Microsoft/Edge/Application/msedge.exe"
            candidates.append(path)
    for path, info in zip(candidates, inspect_paths(candidates)):
        if info["file"]:
            return str(path)
    raise ValueError("Microsoft Edgeが見つかりません。管理担当者にEdgeの利用可否をご確認ください。")


def launch_edge(edge, url):
    subprocess.Popen([edge, "--app=" + url, "--no-first-run", "--no-default-browser-check"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def restart_potion(args, distribution=''):
    # 起動時に指定されたファイルは再取込しない。保管庫と常駐設定は引き継ぐ。
    command = [sys.executable]
    env = os.environ.copy()
    env.pop("POTION_READY_EVENT", None)
    if getattr(sys, "frozen", False):
        # 旧EXEの終了後も動作するよう、展開先を新しいプロセス専用にする。
        env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
        # 固定ランチャーは引数を渡さないため、隔離保管庫と診断用起動は直接開き直す。
        if not args.data_dir and not args.no_tray:
            folder = Path(distribution) if distribution else Path(sys.executable).parent
            shell = Path(os.environ["SystemRoot"]) / "System32" / "cmd.exe"
            # 空白、%、!、& を含む配布先も文字列連結せず、環境変数から一度だけ展開する。
            try:
                subprocess.run('cmd.exe /d /v:off /s /c ""%POTION_RESTART_LAUNCHER%""',
                               executable=str(shell), creationflags=subprocess.CREATE_NO_WINDOW,
                               env={**env, "POTION_RESTART_LAUNCHER": str(folder / LAUNCHER)},
                               check=True, timeout=15)
                return
            except subprocess.TimeoutExpired as exc:
                raise ValueError("ランチャーの起動を確認できません。配布先の接続を確認してください。") from exc
            except (OSError, subprocess.CalledProcessError):
                # EXE単体で持ち運んだ場合や配布先に接続できない場合も起動を維持する。
                logging.getLogger("potion").warning("launcher unavailable; restarting current version")
    else:
        command.append(str(Path(__file__).resolve().parents[1] / "potion.py"))
    if args.data_dir:
        command.extend(["--data-dir", str(args.data_dir.absolute())])
    if args.no_tray:
        command.append("--no-tray")
    try:
        subprocess.Popen(command, env=env)
    except OSError as exc:
        raise ValueError("再起動できませんでした。Potionをもう一度起動してください。") from exc


def setup_log(folder):
    ensure_directories([folder])
    paths = [folder / name for name in ('startup.log', 'startup.log.1', 'startup.log.2')]
    info = inspect_paths(paths)
    if info[0]['length'] >= 1_000_000:
        if info[1]['file']:
            os.replace(paths[1], paths[2])
        os.replace(paths[0], paths[1])
    return logging.FileHandler(paths[0], encoding='utf-8')


def refresh_explorer(desktop):
    try:
        desktop.send("explorer-" + explorer.status())
    except (OSError, ValueError):
        desktop.send("explorer-unavailable")


def tray_action(event, desktop, root, log_root):
    if event in ("folder", "logs"):
        try:
            os.startfile(root if event == "folder" else log_root, "explore")
        except OSError:
            desktop.send("folder-error")
    elif event in ("explorer-add", "explorer-update", "explorer-remove"):
        try:
            explorer.change(event.removeprefix("explorer-"))
            desktop.send("explorer-removed" if event == "explorer-remove" else "explorer-added")
        except (OSError, ValueError):
            desktop.send("explorer-error")
        refresh_explorer(desktop)


def main():
    parser = argparse.ArgumentParser(description="Potion — ローカルノート")
    parser.add_argument("--version", action="version", version="Potion " + __version__)
    parser.add_argument("--data-dir", type=Path, help="試験用保存先（通常は保管庫/WindowsログインID）")
    parser.add_argument("--no-tray", action="store_true", help="通知領域に常駐しない（診断用）")
    commands = parser.add_mutually_exclusive_group()
    commands.add_argument("--open-link", help="共有ページの起動リンクを開く")
    commands.add_argument("--register-handlers", action="store_true", help="Markdownと起動リンクのアプリ候補に登録")
    commands.add_argument("--register-open-with", action="store_true", help="このユーザーに「Potionで開く」を追加または更新")
    commands.add_argument("--unregister-open-with", action="store_true", help="このEXEの「Potionで開く」を解除")
    parser.add_argument("file", nargs="?", type=Path, help="新しいタブで開くファイル")
    args = parser.parse_args()
    if args.open_link is not None:
        if args.file:
            parser.error('ファイルと起動リンクは同時に指定できません。')
        try:
            args.file = 'potion://open/' + link_code(args.open_link)
        except ValueError as exc:
            parser.error(str(exc))
    if args.register_handlers:
        if args.file or args.data_dir:
            parser.error('登録には通常の保管庫を使用してください。')
        try:
            explorer.register_handlers(Path(load_runtime_config()['保存先フォルダ']))
            return 0
        except (ValueError, OSError) as exc:
            parser.error(str(exc) if isinstance(exc, ValueError) else 'Windowsへ登録できませんでした。')
    if args.register_open_with or args.unregister_open_with:
        if args.file:
            parser.error('右クリックメニューの設定とファイルを開く操作は別々に実行してください。')
        try:
            action = explorer.status()
            if (args.register_open_with and action in ('add', 'update')) or (args.unregister_open_with and action == 'remove'):
                explorer.change(action)
            return 0
        except (OSError, ValueError):
            parser.error('右クリックメニューの設定を変更できません。')
    root = args.data_dir
    log_root = None
    log = logging.getLogger("potion")
    log.setLevel(logging.INFO)
    store = None
    server = None
    worker = None
    handler = None
    desktop = None
    host = None
    requests = None
    updates_stop = threading.Event()
    updates_worker = None
    def cleanup():
        nonlocal server, store, desktop, requests, host
        if requests:
            requests.close()
            requests = None
        updates_stop.set()
        if updates_worker:
            updates_worker.join(timeout=11)
        if desktop:
            desktop.close()
            desktop = None
        if host:
            host.close()
            host = None
        if server:
            if worker:
                server.shutdown()
                worker.join()
            server.server_close()
            server = None
        if store:
            store.close()
            store = None
    try:
        root = args.data_dir or user_root()
        log_root = user_root() / 'logs'
        config = load_runtime_config()
        if not args.data_dir and config['保存先フォルダ']:
            root = Path(config['保存先フォルダ'])
        if config['ログ先フォルダ']:
            log_root = Path(config['ログ先フォルダ'])
        if not args.file and signal_event(show_event(root)):
            return 0
        requests = FileRequests(root)
        if args.file and requests.forward(args.file):
            return 0
        try:
            handler = setup_log(log_root)
            handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
            log.addHandler(handler)
        except OSError as exc:
            raise ValueError("診断ログを作成できません。ユーザーのローカル保存領域へのアクセスをご確認ください。") from exc
        store = Store(root,config['更新者名'])
        try:
            store.acquire()
        except ValueError:
            # 複数ファイルを同時に開き、直前の起動が保管庫を確保した場合。
            if args.file and requests.forward(args.file):
                return 0
            raise
        requests.start()
        # --data-dir による隔離起動では実際の共有先を使わない。
        shared_root = root / '共有保管庫' if args.data_dir else config['共有保管庫フォルダ'] or None
        server = Server(store, local=user_root(), shared_root=shared_root)
        server.allow_registration = not args.data_dir
        if args.file:
            server.open_external(args.file if args.open_link else args.file.absolute())
        try: startup_preferences = server.preferences.read()
        except (OSError, ValueError):
            startup_preferences = dict(PREFERENCE_DEFAULTS)
            log.warning('preferences unavailable; defaults used without overwriting')
        server.update_folder = config['リリース先フォルダ']
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        if config['リリース先フォルダ']:
            def check_updates():
                while not updates_stop.is_set():
                    try:
                        if server.preferences.read()['autoUpdate']:
                            server.update_version = latest_version(config['リリース先フォルダ'])
                    except (OSError, ValueError, subprocess.SubprocessError):
                        log.warning('release check unavailable')
                    if updates_stop.wait(config['更新確認間隔秒']):
                        break
            updates_worker = threading.Thread(target=check_updates, daemon=True)
            updates_worker.start()
        url = server.origin + "/#" + server.token
        if config['通知領域に常駐'] and startup_preferences['closeToTray'] and not args.no_tray:
            # 通知領域のPowerShellの準備中にも、WebView2の初期化を進める。
            desktop = Desktop(root)
        initial = server.origin + "/?open=1#" + server.token if args.file else url
        try:
            host = open_host(initial, bool(args.data_dir))
        except OSError:
            log.warning("WebView2 unavailable; using Edge")
        if host:
            log.info("native window ready")
        if desktop:
            # Edgeの代替起動時は、既存ウィンドウの列挙が終わるまで起動を待つ。
            try:
                desktop.wait_ready()
            except ValueError:
                if not host:
                    raise
                # 表示済みの画面を突然閉じず、この起動だけ常駐を無効にする。
                log.warning("notification helper unavailable; continuing without tray")
                desktop.close()
                desktop = None
            else:
                if host:
                    desktop.send("native")
                refresh_explorer(desktop)
        if not host:
            edge = find_edge()
            try:
                server.window_bars = WindowBars(edge)
            except (AttributeError, OSError):
                log.info('using standard window controls')
            launch_edge(edge, initial)

        def display(action):
            if host:
                host.send(action)
            else:
                launch_edge(edge, url)

        log.info("started version=%s port=%s", __version__, server.server_port)
        stop = threading.Event()
        connected = False
        ready_wait = 0
        while not stop.wait(0.05):
            try:
                files = requests.take()
            except (OSError, ValueError):
                log.warning("file request unavailable")
                files = []
            if server.life.clients and not connected:
                connected = True
                log.info("editor connected")
            if host:
                state = host.poll()
                if state == "failed":
                    raise ValueError("アプリ画面が終了しました。Potionを開き直してください。")
                if state == "open-failed":
                    log.warning("could not open a new window")
                    if desktop:
                        desktop.send("file-error")
            if desktop:
                # 再表示した画面も通知領域から識別できるように、従来の約250ms周期で通知する。
                if server.life.clients:
                    if not ready_wait:
                        desktop.send('ready')
                    ready_wait = (ready_wait + 1) % 5
                event = desktop.poll()
                if event in ('show', 'open'):
                    display(event)
                elif event == 'restart':
                    if server.life.request_exit(restart=True):
                        desktop.send('restarting')
                elif event and event.startswith("file:"):
                    files.append(Path(event[5:]))
                elif event == 'quit':
                    if server.life.exit_id:
                        desktop.send('confirm-exit')
                    else:
                        server.life.request_exit()
                        desktop.send('waiting')
                elif event == 'force-quit':
                    # 通知領域で警告を読み、本人が明示的に終了を選んだ場合だけ。
                    log.info('exit confirmed without all window acknowledgements')
                    break
                elif event == 'failed':
                    # 通知領域を失ったまま無期限に常駐させない。保存済みになるまで画面を残す。
                    log.warning('notification helper stopped')
                    server.life.request_exit()
                    display('show')
                elif event:
                    tray_action(event, desktop, store.root, log_root)
                if server.life.exit_cancelled:
                    desktop.send('cancelled')
                    server.life.exit_cancelled = False
            if files:
                for path in files:
                    try:
                        server.open_external(path)
                    except (OSError, ValueError):
                        if desktop:
                            desktop.send("file-error")
                        else:
                            ctypes.windll.user32.MessageBoxW(None, "ファイルを開けませんでした。形式と保存先を確認してください。", "Potion", 0x30)
                if host:
                    display('show')
                elif desktop and connected:
                    desktop.send("show")
                elif connected:
                    with server.life.lock:
                        active = any(not closed for _, closed in server.life.clients.values())
                    if not active:
                        display('open')
            if server.life.can_exit():
                if server.life.restart:
                    # 常駐の表示イベントと保管庫ロックを解放してから次の本体を起動する。
                    cleanup()
                    restart_potion(args, config['配布用フォルダ'])
                break
            if server.life.expired() and (not desktop or not connected):
                if not server.life.clients:
                    raise ValueError("画面から接続を確認できませんでした。WebView2またはEdgeとローカル接続の許可をご確認ください。")
                break
        log.info("server stopped")
        return 0
    except (OSError, ValueError) as exc:
        log.error("startup or lifecycle error (%s)", type(exc).__name__)
        # 診断を表示している間も保存先を占有しない。
        cleanup()
        message = str(exc) if isinstance(exc, ValueError) else "起動できません。保存先とEdgeの利用可否をご確認ください。"
        location = "\n\n診断ログ: " + str(log_root / "startup.log") if log.handlers else "\n\n診断ログは作成できませんでした。"
        ctypes.windll.user32.MessageBoxW(None, message + location, "Potion", 0x10)
        return 1
    finally:
        cleanup()
        if handler:
            log.removeHandler(handler)
            handler.close()

