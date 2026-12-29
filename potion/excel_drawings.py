"""ワークシートの表示位置に対応する図形内の文字と埋め込み画像を取り出す。"""

import base64
import io
import math
from dataclasses import dataclass, field

from PIL import Image

from .excel_layout import Grid, components, dimensions, nearby_cells
from .excel_shapes import palette, render
from .excel_xml import relationships, xml
from .storage import MAX_IMAGE, fingerprint, image_info

MAX_IMAGES_SIZE = 12 * 1024 * 1024


@dataclass
class Drawing:
    row: int
    col: int
    texts: list[str] = field(default_factory=list)
    images: list[str] = field(default_factory=list)


def _ref(element, name):
    return next((value for key, value in element.items() if key.endswith('}' + name)), None)


def _text(body):
    paragraphs = []
    for paragraph in body.findall('{*}p'):
        line = []
        for run in paragraph:
            if run.tag.endswith('}br'):
                line.append('\n')
            else:
                line.append(run.findtext('{*}t', ''))
        paragraphs.append(''.join(line))
    return '\n'.join(paragraphs).strip()


def _shapes(parent):
    for shape in parent:
        kind = shape.tag.rsplit('}', 1)[-1]
        if kind == 'AlternateContent':
            # 対応形式と互換形式の両方に同じ図がある場合は片方だけ読む。
            choice = shape.find('{*}Choice')
            if choice is None:
                choice = shape.find('{*}Fallback')
            if choice is not None:
                yield from _shapes(choice)
        elif kind in {'grpSp', 'pic', 'sp', 'cxnSp'}:
            props = shape.find('*/{*}cNvPr')
            if props is not None and props.get('hidden') in {'1', 'true'}:
                continue
            yield shape


def _flatten(shape):
    if shape.tag.endswith('}grpSp'):
        for child in _shapes(shape):
            yield from _flatten(child)
    else:
        yield shape


def _crop(fill):
    rect = fill.find('{*}srcRect')
    if rect is None:
        return (0, 0, 0, 0)
    # DrawingMLの余白は 1/1000 % 単位。負の余白は原画の外側なので省く。
    def inset(side):
        value = rect.get(side, '0')
        units = math.ceil(float(value[:-1]) * 1000) if value.endswith('%') else int(value)
        return max(0, units)
    return tuple(inset(side) for side in 'ltrb')


def _uri(data, kind):
    return f'data:image/{kind};base64,' + base64.b64encode(data).decode('ascii')


def _image_size(uri):
    """検査済みのBase64を再展開せず、末尾のパディングを除いたバイト数を返す。"""
    blocks = (len(uri) - uri.index(',') - 1) // 4
    padding = 2 if uri.endswith('==') else 1 if uri.endswith('=') else 0
    return blocks * 3 - padding


def _picture_data(archive, path, crop):
    if archive.getinfo(path).file_size > MAX_IMAGE:
        raise ValueError('画像は1枚8MB以下にしてください。')
    data = archive.read(path)
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        kind = 'png'
    elif data.startswith(b'\xff\xd8\xff'):
        kind = 'jpeg'
    else:
        return None
    uri = _uri(data, kind)
    _, (width, height) = image_info(uri)
    if any(crop):
        # 非表示の領域を資材に残さない。端数は表示範囲の内側に丸める。
        margins = [(n * size + 99999) // 100000 for n, size in zip(crop, (width, height) * 2)]
        left, top, right, bottom = margins
        if left + right >= width or top + bottom >= height:
            return None
        output = io.BytesIO()
        with Image.open(io.BytesIO(data)) as image:
            area = image.crop((left, top, width - right, height - bottom)).convert('RGBA')
            area.info.clear()
            area.save(output, format='PNG')
        data = output.getvalue()
        uri = _uri(data, 'png')
        image_info(uri)
        width = area.width
    return data, uri, width


def _store(data, uri, width, assets, widths, limit=600):
    key = 'potion-asset:' + fingerprint(data)
    if key not in assets:
        if len(assets) >= 100:
            raise ValueError('画像は1ページ100枚以下にしてください。')
        total = sum(_image_size(uri) for uri in assets.values())
        if total + len(data) > MAX_IMAGES_SIZE:
            raise ValueError('Excelの画像は合計12MB以下にしてください。')
        assets[key] = uri
    if widths is not None:
        widths[key] = min(limit, max(48, width))
    return key


def read_drawings(archive, sheet_path, assets, sheet=None, widths=None, hidden=None, rows=None, fills=None) -> list[Drawing]:
    """セルと同じ1始まりの位置にし、同じ画像の実体はブック内で共有する。"""
    if sheet is None:
        sheet = xml(archive, sheet_path)
    link = sheet.find('{*}drawing')
    if link is None:
        return []
    path = relationships(archive, sheet_path).get(_ref(link, 'id'), '')
    if not path.startswith('xl/drawings/'):
        return []
    refs = relationships(archive, path)
    cache = {}
    colors = palette(xml(archive, 'xl/theme/theme1.xml') if 'xl/theme/theme1.xml' in archive.NameToInfo else None)

    def photo(node):
        fill = node.find('{*}blipFill')
        blip = node.find('{*}blipFill/{*}blip')
        if blip is None:
            return None
        target = refs.get(_ref(blip, 'embed'), '')
        if not target.startswith('xl/media/'):
            return None
        info = _picture_data(archive, target, _crop(fill))
        if info:
            with Image.open(io.BytesIO(info[0])) as image:
                return image.convert('RGBA')

    anchors = xml(archive, path)
    grid = Grid(sheet, anchors)
    items = []
    drawings = []
    for anchor in anchors:
        if anchor.tag.rsplit('}', 1)[-1] not in {'oneCellAnchor', 'twoCellAnchor', 'absoluteAnchor'}:
            continue
        row = int(anchor.findtext('{*}from/{*}row', '0')) + 1
        col = int(anchor.findtext('{*}from/{*}col', '0')) + 1
        if hidden and (row in hidden[0] or col in hidden[1]):
            continue
        items.extend(grid.place(anchor, shape, row, col) for shape in _shapes(anchor))

    groups = components(items)
    labels = nearby_cells(groups, rows if rows is not None else [], grid)
    included = set()
    for group, cells in zip(groups, labels):
        row, col = min((item.row, item.col) for item in group)
        drawing = Drawing(row, col)
        shape = group[0].node
        fallback = []
        if len(group) == 1 and not cells and (not dimensions(shape) or shape.tag.endswith('}pic')):
            fallback.extend(_flatten(shape))
        else:
            result = render(group, _shapes, photo, colors, cells, grid, fills)
            if result:
                data, width = result
                uri = _uri(data, 'png')
                image_info(uri)
                limit = 2400 if len(group) > 1 or cells else 600
                drawing.images.append(_store(data, uri, width, assets, widths, limit))
                included.update(c.row for c, _ in cells)
            else:
                for item in group:
                    fallback.extend(_flatten(item.node))
        for shape in fallback:
            body = shape.find('{*}txBody')
            if body is not None and (text := _text(body)):
                drawing.texts.append(text)
            for fill in shape.findall('.//{*}blipFill'):
                blip = fill.find('{*}blip')
                if blip is None:
                    continue
                target = refs.get(_ref(blip, 'embed'), '')
                if not target.startswith('xl/media/'):
                    continue
                crop = _crop(fill)
                if (target, crop) not in cache:
                    info = _picture_data(archive, target, crop)
                    cache[target, crop] = _store(*info, assets, widths) if info else None
                if key := cache[target, crop]:
                    drawing.images.append(key)
        if drawing.texts or drawing.images:
            drawings.append(drawing)
    if rows and included:
        rows[:] = [row for row in rows if row[0].row not in included]
    return sorted(drawings, key=lambda item: (item.row, item.col))
