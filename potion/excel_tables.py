"""罫線表の結合境界だけを列とし、字下げや小計を含む表を復元する。"""
import html
import re

from openpyxl.utils.cell import range_boundaries

from .table_format import cell_style


def merge_ranges(sheet):
    result = {}
    for ref in sheet.findall('{*}mergeCells/{*}mergeCell'):
        left, top, right, bottom = range_boundaries(ref.get('ref'))
        if left and top and right and bottom:
            result.setdefault(top, {})[left] = (right+1, bottom+1)
    return result


def _value(cell):
    text = html.escape(cell.text).replace('\n', '<br>')
    if cell.link:
        url = html.escape(html.unescape(cell.link), quote=True)
        text = f'<a href="{url}">{text}</a>'
    return text


def _html_row(tag, cells, widths):
    result = []
    for column, width, height, cell, override in cells:
        sizes = widths[column:column+width]
        props = ' colwidth="' + ','.join(map(str, sizes)) + '"'
        if width > 1:
            props += f' colspan="{width}"'
        if height > 1:
            props += f' rowspan="{height}"'
        value = ''
        if cell:
            value = _value(cell) if override is None else override
            style = cell_style(cell.formatting)
            if style:
                props += f' style="{style}"'
        result.append(f'<{tag}{props}>{value}</{tag}>')
    return '<tr>' + ''.join(result) + '</tr>'


def merged_table(rows, start, merges):
    """通常のMarkdown表で表せない縦結合・段差のある連続範囲を拾う。"""
    header = rows[start]
    first, left = header[0].row, header[0].col
    if len(header) < 2 or not merges or not (merges.get(first) or merges.get(first+1)):
        return None
    right = max(merges.get(first, {}).get(c.col, (c.col+1,))[0] for c in header)
    # 「分類」「工数」のような列で、下の行だけ細分される帳票もある。
    end = start
    data, cuts = [], {left, right}
    while end < len(rows):
        row = rows[end]
        r = row[0].row
        if r != first+len(data) or row[0].col < left:
            break
        if row[-1].col >= right:
            break
        boxes = dict((c.col, (c.col+1, r+1)) for c in row)
        for col, bounds in merges.get(r, {}).items():
            if left <= col < right:
                boxes[col] = bounds
        if any(x > right or y < r+1 or x <= c for c, (x, y) in boxes.items()):
            break
        if len(boxes)==1 and not any(y>r for _, ends in data for _, y in ends.values()):
            break
        for c, (x, _) in boxes.items():
            cuts.update((c, x))
        data.append((row, boxes))
        end += 1
    if len(data)<2 or len(cuts)>101 or len(data)*(len(cuts)-1)>9000:
        return None
    if len(cuts)==len(header)+1 and not any(
            y>row[0].row+1 for row, boxes in data for _, y in boxes.values()):
        return None
    edges = sorted(cuts)
    positions = {x:i for i,x in enumerate(edges)}
    # シートの見かけの列幅比を原稿幅に収める。字下げ用の細い列を均等割りしない。
    units = [b-a for a, b in zip(edges, edges[1:])]
    widths = [min(500, max(44, round(680*n/sum(units)))) for n in units]
    spans, output = {}, []
    for row, boxes in data:
        r = row[0].row
        values = {c.col:c for c in row}
        j, cells = 0, []
        while j < len(edges)-1:
            c = edges[j]
            if spans.get(c, 0)>r:
                if c in boxes:
                    return None
                j += 1
                continue
            x, y = boxes.get(c, (edges[j+1], r+1))
            if y > first+len(data):
                return None
            k = positions[x]
            for col in edges[j:k]:
                if col!=c and (col in boxes or spans.get(col, 0)>r):
                    return None
                spans[col] = y
            cells.append((j, k-j, y-r, values.get(c), None))
            j = k
        output.append(_html_row('th' if r==first else 'td', cells, widths))

    # 表外に続く単位は合計の見出しに添え、値は数値のまま残す。
    if end<len(rows):
        total = rows[end]
        if (len(total) in (2, 3) and total[0].row==first+len(data)
                and left<=total[0].col<total[1].col==edges[-2]
                and re.fullmatch(r'(?:合計|総計|小計|total)[:：]?', total[0].text.strip(), re.I)
                and (len(total)==2 or total[2].col==right and len(total[2].text)<=10)):
            caption = _value(total[0])
            if len(total)==3:
                caption += '（'+_value(total[2])+'）'
            output.append(_html_row('td', [(0, len(edges)-2, 1, total[0], caption),
                                           (len(edges)-2, 1, 1, total[1], None)], widths))
            end += 1
    return end, '<table>\n' + '\n'.join(output) + '\n</table>'
