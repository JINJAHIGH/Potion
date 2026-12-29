"""Node.jsを使用せず、同梱資材と画面ソースを配布用へ配置する。"""
import hashlib
import json
import shutil
from pathlib import Path
ROOT = Path(__file__).absolute().parents[1]
def main():
    source, target = ROOT/'editor/src', ROOT/'potion/web'
    target.mkdir(parents=True, exist_ok=True)
    sources = [p for p in source.iterdir() if p.suffix in ('.js', '.html', '.css')]
    vendors = sorted((ROOT/'editor/vendor'/name) for name in ('vendor.js','mermaid.js','katex.js','pdf.js','pdf.worker.js'))
    assets = sources + vendors
    for path in assets: shutil.copyfile(path, target/path.name)
    hashes = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in assets}
    (target/'sources.json').write_text(json.dumps(hashes,indent=2)+'\n',encoding='utf-8')
    print('同梱資材から画面を作成しました（Node.js不要）。')
if __name__=='__main__': main()
