"""WordとPowerPointのパーツに共通する文字装飾、表、画像のローカル変換。"""
import html
import io
import posixpath
import re

from PIL import Image

from .excel_drawings import _crop, _picture_data, _ref, _shapes, _store, _uri
from .excel_layout import EMU, Item, components, dimensions
from .excel_links import external
from .excel_markdown import escape
from .excel_shapes import palette, render
from .excel_xml import relationships, xml


def tag(node):
    return node.tag.rsplit('}', 1)[-1]


def attr(node, name='val', default=''):
    if node is None:
        return default
    return node.get(name, _ref(node, name) or default)


def enabled(node):
    return node is not None and attr(node) not in ('false', '0', 'off', 'none')


def visible_text(node):
    return ''.join(t.text or '' for t in node.iter() if tag(t) == 't').strip()


def _children(node):
    # Wordの互換画像が添えられた図形は、対応形式の方だけを読む。
    for child in node:
        if tag(child) == 'AlternateContent':
            choice = child.find('{*}Choice')
            if choice is None:
                choice = child.find('{*}Fallback')
            if choice is not None:
                yield from _children(choice)
        else:
            yield child


def runs(node, link='', depth=0):
    """テキスト、改行、図を出現順に列挙する。フィールドコードや削除履歴は含めない。"""
    if depth > 20:
        raise ValueError('段落の入れ子が深すぎます。')
    for child in _children(node):
        kind = tag(child)
        if kind in ('r', 'fld'):
            style = child.find('{*}rPr')
            if style is not None and enabled(style.find('{*}vanish')):
                continue
            href = attr(child.find('{*}rPr/{*}hlinkClick'), 'id') or link
            for item in _children(child):
                if tag(item) in ('t', 'tab', 'br', 'cr', 'drawing', 'lastRenderedPageBreak'):
                    yield item, style, href
        elif kind == 'hyperlink':
            yield from runs(child, attr(child, 'id'), depth+1)
        elif kind in ('ins', 'sdt', 'sdtContent', 'smartTag', 'customXml'):
            yield from runs(child, link, depth+1)
        elif kind == 'br':
            yield child, None, link


def _inline(item, style, url, markup):
    if tag(item) in ('br', 'cr'):
        return '<br>' if markup else '  \n'
    if tag(item) == 'tab':
        return '　'
    if tag(item) != 't' or not item.text:
        return ''
    text = item.text
    value = html.escape(text.strip()) if markup else escape(text)
    if not value:
        return text
    if style is not None:
        for key, name, mark in [('b', 'strong', '**'), ('i', 'em', '*'), ('strike', 's', '~~'), ('u', 'u', '')]:
            if enabled(style.find('{*}'+key)) or style.get(key, '') in ('1', 'true', 'sng', 'sngStrike'):
                value = f'<{name}>{value}</{name}>' if markup else mark + value + mark
        if markup:
            color = attr(style.find('{*}color')) or attr(style.find('{*}solidFill/{*}srgbClr'))
            if re.fullmatch('[a-fA-F0-9]{6}', color):
                value = f'<span style="color:#{color}">{value}</span>'
    if url:
        value = f'<a href="{url}">{value}</a>' if markup else f'[{value}]({url})'
    return text[:len(text)-len(text.lstrip())]+value+text[len(text.rstrip()):]


def _cell_color(cell):
    shade = attr(cell.find('{*}tcPr/{*}shd'), 'fill') or attr(cell.find('{*}tcPr/{*}solidFill/{*}srgbClr'))
    return f' style="background-color:#{shade}"' if re.fullmatch('[0-9a-fA-F]{6}', shade) else ''


def _cell_span(cell, key):
    raw = cell.get(key) or attr(cell.find('{*}tcPr/{*}'+key)) or '1'
    value = int(raw)
    if not 1 <= value <= (100 if key == 'gridSpan' else 9500):
        raise ValueError('表の結合範囲が大きすぎます。')
    return value


class Part:
    def __init__(self, archive, path, extra, targets=None):
        self.archive = archive
        self.refs = relationships(archive, path)
        self.root = path.split('/')[0]
        self.assets = extra.setdefault('assets', {})
        self.widths = extra.setdefault('excelWidths', {})
        self.links = {k: targets[v] for k, v in self.refs.items() if targets and v in targets}
        folder, name = posixpath.split(path)
        rels = f'{folder}/_rels/{name}.rels'
        if rels in archive.NameToInfo:
            for ref in xml(archive, rels):
                if ref.get('Type', '').endswith('/hyperlink') and ref.get('TargetMode') == 'External':
                    self.links[ref.get('Id')] = external(ref.get('Target'))
        theme = self.root+'/theme/theme1.xml'
        self.colors = palette(xml(archive, theme) if theme in archive.NameToInfo else None)

    def text(self, parts, markup=False):
        return ''.join(_inline(item, style, self.links.get(link), markup) for item, style, link in parts).strip()

    def _picture(self, node):
        blip = node.find('{*}blipFill/{*}blip')
        target = self.refs.get(_ref(blip, 'embed'), '') if blip is not None else ''
        if target.startswith(self.root+'/media/'):
            return _picture_data(self.archive, target, _crop(node.find('{*}blipFill')))

    def _photo(self, node):
        info = self._picture(node)
        if info:
            with Image.open(io.BytesIO(info[0])) as image:
                return image.convert('RGBA')

    def drawing(self, group):
        # 画像化した図中のリンクにも、本文から移動できる文字列を残す。
        parts = [self._draw(group)]
        for item in group:
            for props in item.node.iter():
                if tag(props) not in ('cNvPr', 'r'):
                    continue
                link = props.find('{*}hlinkClick') if tag(props) == 'cNvPr' else props.find('{*}rPr/{*}hlinkClick')
                url = self.links.get(attr(link, 'id'))
                if url:
                    label = visible_text(props) or link.get('tooltip') or props.get('name') or '図のリンク'
                    parts.append(f'[{escape(label)}]({url})')
        return '\n\n'.join(filter(None, parts))

    def _draw(self, group):
        """単体の画像は元データを保ち、接続図やグループはDrawingMLの表示座標で描く。"""
        if not group:
            return ''
        shape = group[0].node
        if len(group) == 1 and tag(shape) == 'pic':
            xf = shape.find('{*}spPr/{*}xfrm')
            if xf is None or not any(xf.get(k) for k in ('rot', 'flipH', 'flipV')):
                info = self._picture(shape)
                if not info:
                    return ''
                data, uri, width = info
                width = round(group[0].w/EMU) or width
                return self._image(data, uri, width)
        if any(item.w or item.h for item in group):
            result = render(group, _shapes, self._photo, self.colors, [], None, None)
            if result:
                data, width = result
                return self._image(data, _uri(data, 'png'), width)
        return '\n\n'.join(escape(visible_text(item.node)) for item in group)

    def _image(self, data, uri, width):
        key = _store(data, uri, width, self.assets, self.widths, limit=2400)
        return f'![図 {len(self.assets)}]({key})'

    def table(self, table):
        """Wordの縦結合の継続セルとPowerPointの明示的な結合数を区別する。"""
        rows, pending, drawings = [], {}, []
        for row in table.findall('{*}tr'):
            cells, pos = [], 0
            header = enabled(row.find('{*}trPr/{*}tblHeader')) or (
                not rows and attr(table.find('{*}tblPr'), 'firstRow') in ('1', 'true'))
            for cell in row.findall('{*}tc'):
                if cell.get('hMerge') in ('1', 'true') or cell.get('vMerge') in ('1', 'true'):
                    continue
                span = _cell_span(cell, 'gridSpan')
                vertical = cell.find('{*}tcPr/{*}vMerge')
                if vertical is not None and attr(vertical) != 'restart' and pos in pending:
                    pending[pos]['rows'] += 1
                    pos += span
                    continue
                pending.pop(pos, None)
                paragraphs = []
                for p in cell.findall('{*}p') + cell.findall('{*}txBody/{*}p'):
                    pieces = list(runs(p))
                    paragraphs.append(self.text(pieces, markup=True))
                    for item, _, _ in pieces:
                        if tag(item) == 'drawing':
                            drawings.extend(self.word_drawings([item]))
                record = dict(cols=span, rows=_cell_span(cell, 'rowSpan'), body='<br>'.join(paragraphs),
                              color=_cell_color(cell), kind='th' if header else 'td')
                cells.append(record)
                if vertical is not None:
                    pending[pos] = record
                pos += span
            if pos > 100 or (len(rows)+1)*(1+3*pos) > 29000:
                raise ValueError('表が大きすぎます。分割してください。')
            rows.append(cells)

        def markup(record):
            k = record['kind']
            attrs = record['color']
            for key, field in [('colspan', 'cols'), ('rowspan', 'rows')]:
                if record[field] > 1:
                    attrs += f' {key}="{record[field]}"'
            return f'<{k}{attrs}>{record["body"]}</{k}>'

        if not any(rows):
            return ''
        body = ''.join('<tr>'+''.join(map(markup, row))+'</tr>' for row in rows)
        return '\n\n'.join([f'<table>{body}</table>', *filter(None, drawings)])

    def word_drawings(self, drawings):
        # 座標の基準が同じ浮動図形だけを結合する。行内画像は順番を保って個別に残す。
        group = []
        origin = None
        for drawing in drawings:
            anchor = drawing.find('{*}anchor')
            positions = [anchor.find('{*}position'+axis) if anchor is not None else None for axis in 'HV']
            offsets = [p.findtext('{*}posOffset') if p is not None else None for p in positions]
            basis = tuple(p.get('relativeFrom') for p in positions) if all(offsets) else None
            if basis != origin:
                for connected in components(group):
                    yield self.drawing(connected)
                group, origin = [], basis
            for node in self._word_shapes(drawing):
                if not isinstance(node, Item):
                    yield node
                elif basis is None:
                    yield self.drawing([node])
                else:
                    node.x, node.y = int(offsets[0])+node.w/2, int(offsets[1])+node.h/2
                    group.append(node)
        for connected in components(group):
            yield self.drawing(connected)

    def _word_shapes(self, drawing):
        data = drawing.find('*/{*}graphic/{*}graphicData')
        if data is None:
            return
        for node in _children(data):
            if tag(node) in ('wgp', 'wsp'):
                # wpg/wpsではDrawingMLと同じ座標系にWord独自のタグ名を使う。
                for child in list(node.iter()):
                    name = tag(child)
                    if name in ('wgp', 'grpSp', 'wsp'):
                        child.tag = '{urn:potion}'+('sp' if name == 'wsp' else 'grpSp')
                    elif name == 'txbx':
                        child.tag = '{urn:potion}txBody'
                        content = child.find('{*}txbxContent')
                        if content is not None:
                            child.remove(content)
                            child.extend(content.findall('{*}p'))
            if tag(node) in ('grpSp', 'sp', 'pic', 'cxnSp'):
                yield placed(node)
            elif visible_text(node):
                yield escape(visible_text(node))


def placed(node):
    size = dimensions(node)
    xf, w, h = size or (node, 0, 0)
    pos = xf.find('{*}off')
    x, y = int(attr(pos, 'x', '0')), int(attr(pos, 'y', '0'))
    return Item(node, 0, 0, x+w/2, y+h/2, w, h)
