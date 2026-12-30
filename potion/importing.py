"""変換は専用プロセスへ渡す。画面や保存を待たせない。"""
import json
import subprocess
import sys
import threading
from collections import deque
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

XML_WORKBOOKS = ('.xlsx', '.xlsm', '.xlam')
SELECTABLE_FILES = (*XML_WORKBOOKS, '.xls', '.docx', '.pptx')
MAX_IMPORT = 16 * 1024 * 1024
_slot=threading.BoundedSemaphore(1)
_current = ContextVar('current_import', default=None)


class ImportFailure(ValueError):
    pass


class ImportJob:
    def __init__(self):
        self.cancelled = threading.Event()
        self.worker = None

    def cancel(self):
        self.cancelled.set()
        worker = self.worker
        if worker is not None and worker.poll() is None:
            worker.kill()

    def check(self):
        if self.cancelled.is_set():
            raise ImportFailure('読み込みを中止しました。')


class ImportJobs:
    """このサーバーの同一画面・同一操作に対応する変換だけを中止する。"""
    def __init__(self):
        self.lock = threading.Lock()
        self.active = {}
        # 大きなファイルの受信より先に中止要求が到着することがある。
        self.cancelled = deque(maxlen=64)

    @staticmethod
    def key(body):
        job = body.get('importId')
        if not isinstance(job, str) or not 1 <= len(job) <= 64:
            raise ValueError('取り込みの識別情報が不正です。')
        return body['client'], job

    def cancel(self, body):
        key = self.key(body)
        with self.lock:
            if key in self.active:
                self.active[key].cancel()
            else:
                self.cancelled.append(key)

    @contextmanager
    def track(self, body):
        key = self.key(body)
        job = ImportJob()
        with self.lock:
            if key in self.active:
                raise ImportFailure('同じファイルを読み込み中です。')
            if key in self.cancelled:
                self.cancelled.remove(key)
                job.cancel()
            self.active[key] = job
        token = _current.set(job)
        try:
            yield
        finally:
            _current.reset(token)
            with self.lock:
                del self.active[key]


def _run_worker(command, request):
    job = _current.get() or ImportJob()
    job.check()
    data = json.dumps(request).encode('utf-8')
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW) as worker:
        job.worker = worker
        try:
            if job.cancelled.is_set():
                job.cancel()
            output, _ = worker.communicate(data, timeout=50)
        except subprocess.TimeoutExpired:
            worker.kill()
            worker.communicate()
            raise
        finally:
            job.worker = None
        job.check()
        return worker.returncode, json.loads(output)


def convert_request(body):
    if not _slot.acquire(blocking=False): raise ImportFailure('別の取込を処理中です。完了してから試してください。')
    try:
        request={key:body[key] for key in ('mode','name','data','url','sheets') if key in body}
        if len(str(request.get('data',''))) > MAX_IMPORT*4//3+8: raise ImportFailure('取込ファイルは16MB以下にしてください。')
        command=[sys.executable,'--convert-worker'] if getattr(sys,'frozen',False) else [sys.executable,str(Path(__file__).absolute().parents[1]/'potion.py'),'--convert-worker']
        try:
            code, value = _run_worker(command, request)
        except ImportFailure:
            raise
        except (subprocess.TimeoutExpired,ValueError): raise ImportFailure('変換を完了できませんでした。ファイルを小さくするか、形式を確認してください。') from None
        if code or 'error' in value: raise ImportFailure(value.get('error','取込を完了できませんでした。'))
        return value
    finally: _slot.release()
