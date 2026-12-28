"""必要な配布資材の欠落を、依存導入・EXE変換より前に検出する。"""
import sys
from pathlib import Path

ROOT = Path(__file__).absolute().parents[1]
sys.path.insert(0, str(ROOT))
from potion.filesystem import inspect_paths

REQUIRED = ('LICENSE', 'licenses/Python.txt', 'licenses/python-dependencies.txt',
            'licenses/PyInstaller.txt', 'licenses/Pillow.txt', 'licenses/Emojibase.txt',
            'licenses/cryptography-LICENSE.txt', 'licenses/cryptography-LICENSE.BSD.txt',
            'licenses/cryptography-LICENSE.APACHE.txt', 'licenses/animation-NOTICE.txt',
            'licenses/WebView2-LICENSE.txt', 'licenses/WebView2-NOTICE.txt',
            'scripts/build_webview.py', 'scripts/PotionWindow.cs', 'scripts/PotionFrame.cs', 'scripts/PotionOpen.cs',
            'assets/potion.ico', 'potion/web/THIRD_PARTY_LICENSES.txt',
            'potion.py', 'potion/native/shell.ps1', 'potion/native/PotionShell.cs', 'scripts/PotionLauncher.cs',
            'editor/src/index.html', 'editor/vendor/vendor.js', 'editor/vendor/mermaid.js',
            'editor/vendor/katex.js', 'editor/vendor/pdf.js', 'editor/vendor/pdf.worker.js',
            'licenses/KaTeX.txt', 'licenses/PDFjs.txt')


def verify_sources(root=ROOT):
    infos = inspect_paths([root / name for name in REQUIRED])
    missing = [name for name, info in zip(REQUIRED, infos)
               if not info['file'] or info['reparse'] or not info['length']]
    if missing:
        raise ValueError('必要なソース・配布資材がありません: ' + ', '.join(missing)
                         + '\n同じ版の開発ソース一式から、上記の相対パスへ元のファイルを戻してください。'
                         + '\nLICENSEは拡張子なしです。LICENSE.txtへの改名や、空ファイルでの代用はしないでください。')


if __name__ == '__main__':
    try:
        verify_sources()
        print('必須のソース・配布資材を確認しました。')
    except (ValueError, OSError) as error:
        raise SystemExit(str(error)) from None
