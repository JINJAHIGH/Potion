"""Node.jsを使用せず、同梱資材と画面ソースを配布用へ配置する。"""
import hashlib
import json
import shutil
from pathlib import Path
ROOT = Path(__file__).absolute().parents[1]
def main():
    source, target = ROOT/'editor/src', ROOT/'potion/web'
    target.mkdir(parents=True, exist_ok=True)
    for path in source.iterdir():
        if path.suffix in ('.js','.html','.css'): shutil.copyfile(path,target/path.name)
    shutil.copyfile(ROOT/'editor/vendor/vendor.js',target/'vendor.js')
    hashes={str(p.relative_to(ROOT)).replace(chr(92),'/'):hashlib.sha256(p.read_bytes()).hexdigest() for p in [*source.glob('*'),ROOT/'editor/vendor/vendor.js'] if p.is_file()}
    (target/'sources.json').write_text(json.dumps(hashes,indent=2)+'\n',encoding='utf-8')
    print('同梱資材から画面を作成しました（Node.js不要）。')
if __name__=='__main__': main()
