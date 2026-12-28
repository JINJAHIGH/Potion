"""変換は専用プロセスへ渡す。画面や保存を待たせない。"""
import json
import subprocess
import sys
import threading
from pathlib import Path

MAX_IMPORT = 16 * 1024 * 1024
_slot=threading.BoundedSemaphore(1)


class ImportFailure(ValueError):
    pass


def convert_request(body):
    if not _slot.acquire(blocking=False): raise ImportFailure('別の取込を処理中です。完了してから試してください。')
    try:
        request={key:body[key] for key in ('mode','name','data','url','sheets') if key in body}
        if len(str(request.get('data',''))) > MAX_IMPORT*4//3+8: raise ImportFailure('取込ファイルは16MB以下にしてください。')
        command=[sys.executable,'--convert-worker'] if getattr(sys,'frozen',False) else [sys.executable,str(Path(__file__).absolute().parents[1]/'potion.py'),'--convert-worker']
        try:
            result=subprocess.run(command,input=json.dumps(request).encode('utf-8'),capture_output=True,timeout=50,creationflags=subprocess.CREATE_NO_WINDOW)
            value=json.loads(result.stdout)
        except (subprocess.TimeoutExpired,ValueError): raise ImportFailure('変換を完了できませんでした。ファイルを小さくするか、形式を確認してください。') from None
        if result.returncode or 'error' in value: raise ImportFailure(value.get('error','取込を完了できませんでした。'))
        return value
    finally: _slot.release()
