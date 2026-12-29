"""ビルドに必要なソース・画面資材の欠落を依存導入前に検出する。"""
import sys
from pathlib import Path

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from potion.filesystem import inspect_paths

REQUIRED = ('scripts/build_webview.py', 'scripts/PotionWindow.cs', 'scripts/PotionFrame.cs', 'scripts/PotionOpen.cs',
            'potion/excel_presets.json', 'assets/potion.ico', 'potion.py', 'potion/native/shell.ps1', 'potion/native/PotionShell.cs',
            'editor/src/index.html', 'editor/vendor/vendor.js', 'editor/vendor/mermaid.js',
            'editor/vendor/katex.js', 'editor/vendor/pdf.js', 'editor/vendor/pdf.worker.js')


def verify_sources(root=ROOT):
    infos = inspect_paths([root / name for name in REQUIRED])
    missing = [name for name, info in zip(REQUIRED, infos)
               if not info['file'] or info['reparse'] or not info['length']]
    if missing:
        raise ValueError('必要なソース・画面資材がありません: ' + ', '.join(missing)
                         + '\n同じ版の開発ソース一式から、上記の相対パスへ元のファイルを戻してください。')


if __name__ == '__main__':
    try:
        verify_sources()
        print('必須のソース・画面資材を確認しました。')
    except (ValueError, OSError) as error:
        raise SystemExit(str(error)) from None
