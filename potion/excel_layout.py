"""シート上の図形と接続関係を整理する。座標の単位はDrawingMLのEMU。"""
import math
import re
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass

from .excel_markdown import BULLET

EMU = 9525


def dimensions(shape):
    transform = shape.find('*/{*}xfrm')
    if transform is None or transform.find('{*}ext') is None:
        return None
    ext = transform.find('{*}ext')
    return transform, int(ext.get('cx')), int(ext.get('cy'))


def _axis(default, spans):
    changes = defaultdict(int)
    for start, end, size in spans:
        changes[start] += size-default
        changes[end] -= size-default
    positions, offsets, widths = [0], [0], [default]
    for pos, delta in sorted(changes.items()):
        offsets.append(offsets[-1]+(pos-positions[-1])*widths[-1])
        widths.append(widths[-1]+delta)
        positions.append(pos)

    def at(index):
        i = max(0, bisect_left(positions, index)-1)
        return offsets[i]+(index-positions[i])*widths[i]
    return at


def _column_pixels(width, anchors):
    """標準の列幅だけのシートでは複数の図の保存幅から数字1文字の幅を推定する。"""
    votes = Counter()
    for anchor in anchors:
        start, end = anchor.find('{*}from'), anchor.find('{*}to')
        if start is None or end is None or width <= 0:
            continue
        columns = int(end.findtext('{*}col', '0')) - int(start.findtext('{*}col', '0'))
        if columns < 2:
            continue
        offset = int(end.findtext('{*}colOff', '0')) - int(start.findtext('{*}colOff', '0'))
        for node in anchor:
            size = dimensions(node)
            if size and not int(size[0].get('rot', '0')):
                digit = round((size[1]-offset) / (columns*EMU*width))
                if 5 <= digit <= 16:
                    votes[digit] += 1
                break
    # 列のサイズが一部変わると保存時の図の幅とずれるため、多数の一致が必要。
    for digit, count in votes.most_common(1):
        if count >= 2 and count*2 > sum(votes.values()):
            return round(width*digit)
    return round(width*8)


class Grid:
    def __init__(self, sheet, anchors=()):
        fmt = sheet.find('{*}sheetFormatPr')
        defaults = fmt.attrib if fmt is not None else {}
        width = float(defaults.get('defaultColWidth', 8.43))
        columns = sheet.findall('{*}cols/{*}col')
        pixels = _column_pixels(width, anchors) if not columns else round(width*8)
        self.x = _axis(pixels*EMU, (
            (int(c.get('min'))-1, int(c.get('max')), round(float(c.get('width'))*8)*EMU)
            for c in columns if c.get('width')))
        self.y = _axis(round(float(defaults.get('defaultRowHeight', 15))*12700), (
            (int(r.get('r'))-1, int(r.get('r')), round(float(r.get('ht'))*12700))
            for r in sheet.findall('{*}sheetData/{*}row') if r.get('ht') and r.get('r')))

    def marker(self, node):
        def value(key):
            return int(node.findtext('{*}'+key, '0'))
        return self.x(value('col'))+value('colOff'), self.y(value('row'))+value('rowOff')

    def place(self, anchor, shape, row, col):
        size = dimensions(shape)
        start, end = anchor.find('{*}from'), anchor.find('{*}to')
        if size:
            xf, w, h = size
        elif shape.tag.endswith('}pic') and (extent := anchor.find('{*}ext')) is not None:
            xf, w, h = anchor, int(extent.get('cx')), int(extent.get('cy'))
        elif shape.tag.endswith('}pic') and start is not None and end is not None:
            xf, w, h = anchor, 0, 0
        else:
            return Item(shape, row, col, 0, 0, 0, 0)
        if start is None:
            off = anchor.find('{*}pos')
            if off is None:
                off = xf.find('{*}off')
            x, y = (int(off.get('x')), int(off.get('y'))) if off is not None else (0, 0)
        else:
            x, y = self.marker(start)
        if end is not None and (not size or anchor.get('editAs') not in ('oneCell', 'absolute')):
            right, bottom = self.marker(end)
            w, h = max(0, right-x), max(0, bottom-y)
            if int(xf.get('rot', '0')) % 10800000 == 5400000:
                w, h = h, w
            cx, cy = (right+x)/2, (bottom+y)/2
        else:
            cx, cy = x+w/2, y+h/2
        return Item(shape, row, col, cx, cy, w, h)


def geometry(node):
    geom = node.find('{*}spPr/{*}prstGeom')
    return geom.get('prst', 'rect') if geom is not None else 'rect'


def adjustments(node):
    return [int(g.get('fmla').split()[-1])/100000
            for g in node.findall('{*}spPr/{*}prstGeom/{*}avLst/{*}gd')
            if g.get('fmla', '').startswith('val ')]


def transform(node, cx, cy, w, h, points):
    xf = node.find('*/{*}xfrm')
    angle = math.radians(int(xf.get('rot', '0'))/60000)
    c, s = math.cos(angle), math.sin(angle)
    if xf.get('flipH') in ('1', 'true'):
        w = -w
    if xf.get('flipV') in ('1', 'true'):
        h = -h
    return [(cx+x*c-y*s, cy+x*s+y*c) for u, v in points
            for x, y in [((u-.5)*w, (v-.5)*h)]]


def route(node):
    kind = geometry(node)
    guides = adjustments(node)+[.5, .5, .5]
    if kind.startswith(('bentConnector', 'curvedConnector')):
        x, y, z = guides[:3]
        if kind.endswith('2'):
            return [(0, 0), (1, 0), (1, 1)]
        if kind.endswith('4'):
            return [(0, 0), (x, 0), (x, y), (1, y), (1, 1)]
        if kind.endswith('5'):
            return [(0, 0), (x, 0), (x, y), (z, y), (z, 1), (1, 1)]
        return [(0, 0), (x, 0), (x, 1), (1, 1)]
    return [(0, 0), (1, 1)]


ARROWS = {'downArrow': ((.5, 0), (.5, 1)), 'upArrow': ((.5, 1), (.5, 0)),
          'leftArrow': ((1, .5), (0, .5)), 'rightArrow': ((0, .5), (1, .5)),
          'leftRightArrow': ((0, .5), (1, .5)), 'upDownArrow': ((.5, 0), (.5, 1))}


@dataclass
class Item:
    node: object
    row: int
    col: int
    x: float
    y: float
    w: float
    h: float

    @property
    def rect(self):
        return self.x-self.w/2, self.y-self.h/2, self.x+self.w/2, self.y+self.h/2

    def points(self, path):
        return transform(self.node, self.x, self.y, self.w, self.h, path)


def distance(a, b):
    return math.hypot(max(a[0]-b[2], b[0]-a[2], 0), max(a[1]-b[3], b[1]-a[3], 0))


def callout_tips(node, left, top, w, h):
    kind = geometry(node)
    if kind in ('wedgeRectCallout', 'wedgeRoundRectCallout', 'wedgeEllipseCallout', 'cloudCallout'):
        offsets = {g.get('name'): int(g.get('fmla').split()[-1])/100000
                   for g in node.findall('{*}spPr/{*}prstGeom/{*}avLst/{*}gd')
                   if g.get('fmla', '').startswith('val ')}
        tip = (.5+offsets.get('adj1', -.20833), .5+offsets.get('adj2', .625))
        yield from transform(node, left+w/2, top+h/2, w, h, [tip])
    elif kind == 'borderCallout1':
        guides = adjustments(node)
        if len(guides) >= 4:
            yield left+w*guides[3], top+h*guides[2]
    xf = node.find('{*}grpSpPr/{*}xfrm')
    if xf is None:
        return
    origin, extent = xf.find('{*}chOff'), xf.find('{*}chExt')
    if origin is None or extent is None:
        return
    dx, dy = w/(int(extent.get('cx')) or 1), h/(int(extent.get('cy')) or 1)
    for child in node:
        size = dimensions(child)
        if size and (off := size[0].find('{*}off')) is not None:
            x = left+(int(off.get('x'))-int(origin.get('x')))*dx
            y = top+(int(off.get('y'))-int(origin.get('y')))*dy
            yield from callout_tips(child, x, y, size[1]*dx, size[2]*dy)


def components(items):
    """明示的な接続を優先する。線同士の交差や図の外接矩形だけでは結合しない。"""
    if len(items) > 3000:
        raise ValueError('図形が多すぎます。シートを分けてください。')
    parent = list(range(len(items)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def join(i, j):
        parent[root(i)] = root(j)

    ids, paths, boxes, labels = {}, {}, {}, []
    for i, item in enumerate(items):
        node = item.node
        if not item.w and not item.h:
            continue
        for props in node.findall('.//{*}cNvPr'):
            if props.get('id'):
                ids[props.get('id')] = i
        kind = geometry(node)
        if node.tag.endswith('}cxnSp') or kind in ARROWS or kind == 'line':
            paths[i] = item.points(ARROWS.get(kind) or route(node))
        else:
            boxes[i] = item.rect
            if node.find('{*}spPr/{*}noFill') is not None and node.find('{*}txBody') is not None:
                labels.append(i)

    def attach(i, point, limit):
        x, y = point
        gap, j = min(((distance((x, y, x, y), b), j) for j, b in boxes.items() if j != i),
                     default=(math.inf, None))
        if gap <= limit*EMU:
            join(i, j)

    def arrow_target(point, other, length):
        # 太いブロック矢印は余白を空けて置かれやすい。軸の延長上の相手に限定する。
        x, y = point
        dx, dy = (x-other[0])/length, (y-other[1])/length
        candidates = []
        for j, (l, t, r, b) in boxes.items():
            vx, vy = (l+r)/2-x, (t+b)/2-y
            if vx*dx + vy*dy <= 0:
                continue
            if abs(vx*dy - vy*dx) > (abs(dy)*(r-l)+abs(dx)*(b-t))/2:
                continue
            gap = distance((*point, *point), boxes[j])
            if gap <= min(64*EMU, .8*length):
                candidates.append((gap, j))
        return min(candidates, default=(None, None))[1]

    for i, points in paths.items():
        node = items[i].node
        refs = (node.find('.//{*}stCxn'), node.find('.//{*}endCxn'))
        if (geometry(node) in ARROWS and refs == (None, None)
                and (length := math.dist(points[0], points[-1]))):
            start = arrow_target(points[0], points[-1], length)
            end = arrow_target(points[-1], points[0], length)
            if start is not None and end is not None and start != end:
                join(i, start)
                join(i, end)
                continue
        for ref, point in zip(refs, (points[0], points[-1])):
            if ref is not None and ref.get('id') in ids:
                join(i, ids[ref.get('id')])
            else:
                attach(i, point, 8)

    def nearest_line(rect):
        segments = ((distance(rect, (min(x,u), min(y,v), max(x,u), max(y,v))), j)
                    for j, path in paths.items() for (x,y),(u,v) in zip(path,path[1:])
                    if min(abs(x-u),abs(y-v)) < 2*EMU)
        return min(segments, default=(math.inf, None))

    for i, box in boxes.items():
        item = items[i]
        for tip in callout_tips(item.node, *box[:2], item.w, item.h):
            gap, j = nearest_line((*tip, *tip))
            if gap <= 5*EMU:
                join(i, j)
            else:
                attach(i, tip, 14 if geometry(item.node) == 'cloudCallout' else 8)

    # 顔のすぐ下に中央揃えで置かれた短い名札をまとめる。
    captions = [j for j in boxes if geometry(items[j].node) in ('rect', 'roundRect')
                and items[j].node.find('{*}txBody/{*}p/{*}r/{*}t') is not None]
    for i in boxes:
        face = items[i]
        if geometry(face.node) != 'smileyFace':
            continue
        candidates = []
        for j in captions:
            label = items[j]
            gap = boxes[j][1] - boxes[i][3]
            if (0 <= gap <= min(28*EMU, face.h/4) and label.h <= face.h/2
                    and .5*face.w <= label.w <= 1.5*face.w and abs(label.x-face.x) <= face.w/5):
                candidates.append((gap, j))
        if candidates:
            join(i, min(candidates)[1])
    # 線に添えた小さな文字は最も近い1本だけに付ける。
    for i in labels:
        if items[i].h > 48*EMU:
            continue
        gap, j = nearest_line(boxes[i])
        if gap <= 9*EMU:
            join(i, j)
    # 画像は重なっているか、すぐ隣のものだけ。離れた図表を連鎖させない。
    for i, box in boxes.items():
        if not items[i].node.tag.endswith('}pic'):
            continue
        for j, other in boxes.items():
            if i != j and distance(box, other) <= 12*EMU:
                join(i, j)
    groups = defaultdict(list)
    for i, item in enumerate(items):
        groups[root(i)].append(item)
    return list(groups.values())


def bounds(group):
    points = []
    for item in group:
        if item.node.tag.endswith('}cxnSp'):
            points.extend(item.points(route(item.node)))
        else:
            points.extend((item.rect[:2], item.rect[2:]))
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def nearby_cells(groups, rows, grid):
    """本文と空行で離れた図の見出し・注記だけを画像に移す。表とリンクは編集可能なまま残す。"""
    labels = [[] for _ in groups]
    areas = [(i, bounds(group)) for i, group in enumerate(groups)
             if any(t.w and t.h for t in group)]
    number = re.compile(r'[①-⑳]|[0-9]{1,3}[.)]?')
    for j, row in enumerate(rows):
        r = row[0].row
        header = len(row) >= 2 and all(c.shaded and len(c.text) <= 24 for c in row)
        before = j > 0 and rows[j-1][0].row == r-1
        after = j+1 < len(rows) and rows[j+1][0].row == r+1
        if (before and after or len(row) > 10 or number.fullmatch(row[0].text)
                or any(c.link or c.mono or len(c.text) > (24 if c.shaded else 60) or
                c.size > 13 or '\n' in c.text or (c.bold and not header) for c in row)):
            continue
        if not header and (before or after):
            # 見出し・本文に続く箇条書きは、直下の画像に触れても編集できるようにする。
            if before and BULLET.match(row[0].text.lstrip()):
                continue
            other = rows[j-1 if before else j+1]
            if number.fullmatch(other[0].text) or len(other) > 2 or len(row) > 2 or abs(row[0].col-other[0].col)>1 or any(
                    abs(k-j)==2 and abs(rows[k][0].row-r)==2 for k in (j-2,j+2) if 0<=k<len(rows)):
                continue
        boxes = [(grid.x(c.col-1), grid.y(r-1), grid.x(c.col), grid.y(r)) for c in row]
        gap, index = min(((max(distance(b, area) for b in boxes), i) for i, area in areas),
                         default=(math.inf, None))
        if gap <= (30 if header else 16)*EMU:
            labels[index].extend(zip(row, boxes))
    return labels
