"""DrawingMLの標準図形を、塗りと輪郭の順序を保った折れ線に展開する。"""
import json
import math
from functools import lru_cache
from pathlib import Path

TURN = 21600000  # 角度は1/60000度
RAD = math.tau / TURN


@lru_cache(maxsize=1)
def presets():
    return json.loads(Path(__file__).with_name('excel_presets.json').read_text(encoding='utf8'))


def _compute(op, a, b=0, c=0):
    if op == 'val':
        return a
    if op == '+-':
        return a+b-c
    if op == '*/':
        return a*b/c if c else 0
    if op == '+/':
        return (a+b)/c if c else 0
    if op == '?:':
        return b if a > 0 else c
    if op == 'pin':
        return max(a, min(b, c))
    if op == 'abs':
        return abs(a)
    if op == 'sqrt':
        return math.sqrt(max(0, a))
    if op == 'mod':
        return math.hypot(a, b, c)
    if op == 'min':
        return min(a, b)
    if op == 'max':
        return max(a, b)
    if op == 'at2':
        return math.atan2(b, a)/RAD
    if op == 'cat2':
        return a*math.cos(math.atan2(c, b))
    if op == 'sat2':
        return a*math.sin(math.atan2(c, b))
    if op == 'sin':
        return a*math.sin(b*RAD)
    if op == 'cos':
        return a*math.cos(b*RAD)
    if op == 'tan':
        return a*math.tan(b*RAD)
    raise ValueError('未対応の図形計算です。')


def _guides(definition, geom, w, h):
    short = min(w, h)
    values = dict(w=w, h=h, l=0, t=0, r=w, b=h, hc=w/2, vc=h/2, ss=short, ls=max(w, h),
                  cd2=TURN/2, cd4=TURN/4, cd8=TURN/8)
    for n in (3, 5, 7):
        values[f'{n}cd8'] = TURN*n/8
    values['3cd4'] = TURN*3/4
    for n in (2, 3, 4, 5, 6, 8, 10, 12, 16, 32):
        values[f'wd{n}'], values[f'hd{n}'], values[f'ssd{n}'] = w/n, h/n, short/n

    def resolve(key):
        return values[key] if key in values else float(key)

    # ブックからは標準定義にある調整値の整数だけを読む。計算式は同梱資材に限定。
    adjustments = {key: int(default) for key, _, default in definition['adjust']}
    if geom is not None:
        for gd in geom.findall('{*}avLst/{*}gd'):
            key = gd.get('name')
            parts = gd.get('fmla', '').split()
            if key in adjustments and len(parts) == 2 and parts[0] == 'val':
                value = int(parts[1])
                if abs(value) <= 2147483647:
                    adjustments[key] = value
    values.update(adjustments)
    for name, op, *args in definition['guides']:
        # 円形矢印には3項演算の末尾に余分な0のある定義がある。
        values[name] = _compute(op, *map(resolve, args[:3]))
    return resolve


def _arc(points, rx, ry, start, sweep):
    # 楕円の中心から見た角度を媒介変数に変換。円を描く場合も1周を保持する。
    if rx <= 0 or ry <= 0 or not sweep:
        return

    def angle(a):
        return math.atan2(rx*math.sin(a*RAD), ry*math.cos(a*RAD))

    a = angle(start)
    sign = 1 if sweep > 0 else -1
    length = math.tau if abs(sweep) >= TURN-.001 else (sign*(angle(start+sweep)-a)) % math.tau
    cx, cy = points[-1][0]-rx*math.cos(a), points[-1][1]-ry*math.sin(a)
    count = max(1, math.ceil(length*min(64, max(12, math.sqrt(max(rx, ry))))))
    for i in range(1, count+1):
        t = a + sign*length*i/count
        points.append((cx+rx*math.cos(t), cy+ry*math.sin(t)))


def _bezier(points, args):
    controls = [points[-1], *zip(args[::2], args[1::2])]
    for i in range(1, 33):
        t = i/32
        line = controls
        while len(line) > 1:
            line = [(x+(u-x)*t, y+(v-y)*t) for (x, y), (u, v) in zip(line, line[1:])]
        points.append(line[0])


def _trace(path, resolve, width, height):
    sx = width/path['w'] if path['w'] else 1
    sy = height/path['h'] if path['h'] else 1
    parts = []
    for op, *keys in path['commands']:
        args = list(map(resolve, keys))
        if op == 'moveTo':
            parts.append([tuple(args)])
        elif op == 'lnTo':
            parts[-1].append(tuple(args))
        elif op == 'arcTo':
            _arc(parts[-1], *args)
        elif op in ('quadBezTo', 'cubicBezTo'):
            _bezier(parts[-1], args)
        elif op == 'close':
            parts[-1].append(parts[-1][0])
    return [[(x*sx, y*sy) for x, y in part] for part in parts]


def outline(kind, geom, width, height):
    """テキスト用の内接矩形と、図形の外まで伸びる吹き出しを含む全パスを返す。"""
    definition = presets().get(kind, presets()['rect'])
    resolve = _guides(definition, geom, width, height)
    rect = tuple(map(resolve, definition['text'])) or (0, 0, width, height)
    paths = [(p['fill'], p['stroke'], _trace(p, resolve, width, height))
             for p in definition['paths']]
    return rect, paths
