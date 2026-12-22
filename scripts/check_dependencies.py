"""依存を勝手に更新せず、固定値と不足する準備を案内する。"""
import importlib.metadata
import sys
import struct
from pathlib import Path

root = Path(__file__).absolute().parents[1]
print(f'Python {sys.version.split()[0]} / {struct.calcsize("P") * 8}bit / {sys.platform}')
if sys.platform != 'win32' or struct.calcsize('P') != 8 or sys.version_info < (3, 12):
    raise SystemExit('Windows x64のPython 3.12以降が必要です。固定依存の対応状況も確認してください。')
if '--environment-only' in sys.argv:
    raise SystemExit(0)
errors = []
for filename in ('requirements.txt', 'requirements-build.txt'):
    for line in (root / filename).read_text().splitlines():
        if '==' not in line or line.startswith('#'): continue
        name, expected = line.strip().split('==')
        try: actual = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError: actual = '未導入'
        if actual != expected: errors.append(f'{name}: {actual} → 必要な版 {expected}')
if errors:
    print('\n'.join(errors)); print('READMEに従い requirements-build.txt の固定依存を導入してください。')
    sys.exit(1)
print('固定依存を確認しました。')
