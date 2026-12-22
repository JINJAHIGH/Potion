"""バックグラウンドスレッドの例外も失敗にするPython試験入口。"""
import argparse
import sys
import threading
import unittest
from pathlib import Path

ROOT=Path(__file__).absolute().parents[1]
sys.path.insert(0,str(ROOT))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--directory',default=str(ROOT/'tests'))
    args=parser.parse_args()
    errors=[]
    original=threading.excepthook
    def failed(event):
        errors.append(event.exc_type.__name__)
        original(event)
    threading.excepthook=failed
    try:
        result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.discover(args.directory))
    finally:
        threading.excepthook=original
    if errors:
        print('失敗: 試験中のスレッド例外を検出しました: '+', '.join(errors),file=sys.stderr)
    return 0 if result.wasSuccessful() and not errors else 1

if __name__=='__main__':raise SystemExit(main())
