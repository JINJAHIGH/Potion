"""検証済みのDrawingML標準図形から、描画に必要な式とパスだけを取り出す。"""
import hashlib
import json
import sys
from pathlib import Path
from xml.etree.ElementTree import fromstring

SOURCE = 'https://raw.githubusercontent.com/apache/poi/REL_5_5_1/poi/src/main/resources/org/apache/poi/sl/draw/geom/presetShapeDefinitions.xml'
SHA256 = 'a7dad593d27bd70536b41da9b761fa16409536cc0c25ef2b6c7a61c5d9b3e738'


def commands(path):
    for item in path:
        if item.tag == 'arcTo':
            yield [item.tag, *(item.attrib[k] for k in ('wR', 'hR', 'stAng', 'swAng'))]
        else:
            yield [item.tag, *(p.attrib[k] for p in item for k in ('x', 'y'))]


def extract(shape):
    def guides(name):
        return [[g.attrib['name'], *g.attrib['fmla'].split()] for g in shape.findall(name+'/gd')]

    rect = shape.find('rect')
    return dict(adjust=guides('avLst'), guides=guides('gdLst'),
                text=[rect.attrib[k] for k in 'ltrb'] if rect is not None else [],
                paths=[dict(w=int(p.get('w', 0)), h=int(p.get('h', 0)), fill=p.get('fill', 'norm'),
                            stroke=p.get('stroke') != 'false', commands=list(commands(p)))
                       for p in shape.findall('pathLst/path')])


def main(source):
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError(f'図形定義の版を確認してください。取得元 {SOURCE}')
    shapes = fromstring(data)
    for node in shapes.iter():
        node.tag = node.tag.split('}')[-1]
    root = Path(__file__).resolve().parents[1]
    output = root / 'potion' / 'excel_presets.json'
    entries = {shape.tag: extract(shape) for shape in shapes}
    with output.open('w', encoding='utf-8', newline='\n') as f:
        f.write('{\n')
        f.write(',\n'.join(json.dumps(k) + ':' + json.dumps(v, separators=(',', ':'))
                            for k, v in entries.items()))
        f.write('\n}\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
