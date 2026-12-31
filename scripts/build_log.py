"""ビルドの工程と子プロセスの出力を、画面とUTF-8の詳細ログへ振り分ける。"""

import os
import re
import subprocess
import time
from collections import deque
from contextlib import suppress
from datetime import datetime
from pathlib import Path

from scripts.build_console import JST, duration, strip_ansi

# DIVE 7de9d28 と同様に、実際に開始した処理だけを INFO 行から拾う。
# キャッシュやモードによって省略された処理、後から再登場したフックは表示しない。
FREEZE_STEPS = (
    (28, r'Analyzing modules for base_library', '標準ライブラリの解析'),
    (34, r'Analyzing .*[/\\]potion\.py$', 'Potion 本体の解析'),
    (37, r'hook-(?:openpyxl|numpy)\.py', 'Excel・数値処理の解析'),
    (50, r'hook-PIL\.py', '画像処理の解析'),
    (54, r'hook-cryptography\.py', '暗号化関連の解析'),
    (60, r'hook-pdfminer\.py', 'PDF 関連の解析'),
    (63, r'hook-pandas\.py', '表データの解析'),
    (73, r'Processing module hooks', '追加フックの処理'),
    (76, r'Looking for dynamic libraries', 'DLL の収集'),
    (81, r'Building PYZ\b', 'Python モジュールの圧縮'),
    (84, r'Building PKG\b', 'パッケージの作成'),
    (88, r'Building EXE\b|Copying bootloader', 'EXE への組み込み'),
    (91, r'Building COLLECT\b', '実行用資材の収集'),
)

# pip の認証付きURL・署名や試験中のループバックURLをログにも端末にも残さない。
URL = re.compile(r'(?i)\b((?:https?|ftp)://)(?:[^/\s]+@)?([^/?#\s]+)[^\s]*')
SECRET = re.compile(
    r'''(?ix)(\b(?:authorization|cookie|set-cookie|(?:[\w-]+[-_])?(?:token|password|passwd|secret|api[-_]?key))'''
    r'''["']?\s*(?:[:=]\s*|\s+)).*'''
)


def safe_text(value):
    text = strip_ansi(str(value)).replace('\r', '').replace('\n', ' ')
    text = URL.sub(r'\1\2/…', text)
    return SECRET.sub(r'\1***', text)


class BuildLog:
    """共有先での追記失敗はローカルに退避し、ビルド自体の結果を優先する。"""

    def __init__(self, root, console):
        self.console = console
        self.path = None
        self.file = None
        self.name = f'build_{datetime.now(JST):%Y%m%d_%H%M%S_%f}_{os.getpid()}.log'
        self.folders = [root / 'build/logs']
        local = Path(os.environ.get('LOCALAPPDATA', ''))
        if local.is_absolute():
            self.folders.append(local / 'Potion/build-logs')

    def close(self):
        if self.file:
            with suppress(OSError):
                self.file.close()
            self.file = None

    def write(self, message):
        line = f'{datetime.now(JST):%Y-%m-%d %H:%M:%S} {safe_text(message)}\n'
        while self.file or self.folders:
            try:
                if not self.file:
                    folder = self.folders.pop(0)
                    folder.mkdir(parents=True, exist_ok=True)
                    self.file = (folder / self.name).open('x', encoding='utf-8', newline='\n', buffering=1)
                    self.path = folder / self.name
                self.file.write(line)
                return
            except OSError as error:
                self.close()
                if self.folders:
                    warning = f'ログを {self.folders[0] / self.name} に切り替えます。'
                else:
                    warning = '詳細ログを保存できません。'
                self.console.notice('警告', warning + safe_text(error))


class BuildError(Exception):
    def __init__(self, message, code=1):
        super().__init__(message)
        self.code = code


class Build:
    def __init__(self, root, console):
        self.root = root
        self.console = console
        self.log = BuildLog(root, console)
        self.percent = 0
        self.name = ''
        self.artifacts = {}

    def step(self, percent, name):
        self.finish()
        self.percent = percent
        self.name = name
        self.started = time.monotonic()
        self.log.write(f'{percent:3}%  {name}  開始')
        self.console.progress(percent, name, running=True)

    def finish(self, detail='', *, status=''):
        if not self.name:
            return
        elapsed = duration(time.monotonic() - self.started)
        if status == '完了':
            self.percent = 100
        elif status:
            detail = status
        self.log.write(f'{self.percent:3}%  {self.name}  {detail or "完了"}  {elapsed}')
        self.console.progress(self.percent, self.name, detail or elapsed)
        self.name = ''

    def output(self, line, freeze):
        self.log.write(line)
        if freeze and 'INFO: ' in line:
            for percent, pattern, name in FREEZE_STEPS:
                if percent > self.percent and re.search(pattern, line):
                    self.step(percent, name)
                    break
        if re.search(r'\b(?:WARNING|WARN)\b|: warning [A-Z]+\d+|警告[:：]', line):
            self.console.notice('警告', re.sub(r'^(?:\d+ )?(?:WARNING|WARN):\s*', '', line))
        elif re.search(r'\b(?:ERROR|CRITICAL|FAIL)\b|: error [A-Z]+\d+|エラー[:：]', line):
            self.console.notice('エラー', line)

    def warn(self, message):
        self.log.write(f'警告  {message}')
        self.console.notice('警告', safe_text(message))

    def run(self, command, *, cwd=None, env=None, check=True, freeze=False, capture=False):
        """通常は同じパイプから逐次読み、版の照合時だけ標準出力の全文を分離する。"""
        self.log.write('実行  ' + subprocess.list2cmdline(command))
        started = time.monotonic()
        tail = deque(maxlen=3)
        with subprocess.Popen(
            command, cwd=cwd or self.root, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE if capture else subprocess.STDOUT, encoding='utf-8',
            creationflags=subprocess.CREATE_NO_WINDOW,
            env={**(env or os.environ), 'PYTHONUTF8': '1', 'PYTHONIOENCODING': 'utf-8', 'PYTHONUNBUFFERED': '1'},
        ) as child:
            try:
                if capture:
                    stdout, stderr = child.communicate()
                    lines = stdout.splitlines() + stderr.splitlines()
                else:
                    lines = child.stdout
                for raw in lines:
                    line = safe_text(raw.rstrip('\r\n'))
                    self.output(line, freeze)
                    if line.strip():
                        tail.append(line)
                code = child.wait()
            finally:
                if child.poll() is None:
                    child.kill()
        self.log.write(f'終了コード {code}  {duration(time.monotonic() - started)}')
        if code in (130, 0xC000013A):
            raise BuildError('操作を中止しました。', 130)
        last = tail[-1] if tail else ''
        if check and code:
            # 資材検査は不足したファイル名と復元手順を別の行に出す。
            reason = '  '.join(tail) if len(tail) < 3 else last
            raise BuildError(f'終了コード {code}  {reason}'.rstrip(), code)
        return subprocess.CompletedProcess(command, code, stdout if capture else last)

    def result(self, status, elapsed, reason=''):
        stage = self.name
        self.finish(status=status)
        if reason:
            message = safe_text(f'{stage}  {reason}'.strip())
            self.log.write(message)
            self.console.notice('中止' if status == '中止' else 'エラー', message)
        self.log.write(f'ビルド{status}  所要時間 {elapsed}')
        paths = {}
        if status == '完了':
            for label, path in self.artifacts.items():
                try:
                    exists = path.exists()
                except OSError:
                    self.warn(f'{label}の配置後に保存先を参照できなくなりました。')
                    continue
                if exists:
                    paths[label] = path
                    self.log.write(f'{label}  {path.relative_to(self.root) if path.is_relative_to(self.root) else path.name}')
        self.log.close()
        with suppress(OSError):
            if self.log.path and self.log.path.is_file():
                paths['詳細ログ'] = self.log.path
        self.console.result(status, elapsed, {
            label: str(path.relative_to(self.root) if path.is_relative_to(self.root) else path)
            for label, path in paths.items()
        })
