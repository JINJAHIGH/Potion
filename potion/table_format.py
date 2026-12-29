"""編集可能な表をHTMLで書き出すときのセル書式と集計行。"""
import html
import json
import re
import unicodedata
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

CALCULATIONS = {'count': '件数', 'filled': '入力済み', 'empty': '空欄', 'unique': '一意の値',
                'sum': '合計', 'average': '平均', 'min': '最小', 'max': '最大'}
CELL_STYLE = {'color', 'backgroundColor', 'bold', 'italic', 'underline', 'strike'}


def validate_table(attrs):
    formulas = attrs.get('calculations')
    if formulas is not None and (
            not isinstance(formulas, list) or len(formulas) > 100 or
            any(not isinstance(key, str) or key and key not in CALCULATIONS for key in formulas)):
        raise ValueError('表の集計設定が不正です。')
    for name in CELL_STYLE.intersection(attrs):
        value = attrs[name]
        if name in ('color', 'backgroundColor'):
            if value is not None and (not isinstance(value, str) or not re.fullmatch('#[a-fA-F0-9]{6}', value)):
                raise ValueError('セルの色が不正です。')
        elif not isinstance(value, bool):
            raise ValueError('セルの書式が不正です。')


def cell_style(attrs):
    styles = []
    for name, key in (('color', 'color'), ('backgroundColor', 'background-color')):
        value = attrs.get(name)
        if value and re.fullmatch('#[a-fA-F0-9]{6}', value):
            styles.append(f'{key}:{value}')
    if attrs.get('bold'):
        styles.append('font-weight:bold')
    if attrs.get('italic'):
        styles.append('font-style:italic')
    decoration = [style for name, style in [('underline', 'underline'), ('strike', 'line-through')] if attrs.get(name)]
    if decoration:
        styles.append('text-decoration:' + ' '.join(decoration))
    if attrs.get('align') in {'left', 'center', 'right', 'justify'}:
        styles.append('text-align:' + attrs['align'])
    return ';'.join(styles)


def _text(node):
    if node.get('type')=='hardBreak':
        return '\n'
    sep = '\n' if node.get('type') in ('tableCell', 'tableHeader') else ''
    return node.get('text', '') + sep.join(_text(c) for c in node.get('content', []))


def _number(text):
    value = re.sub(r'^[¥$]\s*|\s*円$', '', unicodedata.normalize('NFKC', text))
    if len(value)>320 or not re.fullmatch(r'[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)%?', value):
        return None
    try:
        return Decimal(value.replace(',', '').removesuffix('%')) / (100 if value.endswith('%') else 1)
    except InvalidOperation:
        return None


def _result(operation, values):
    nonempty = [v for v in values if v]
    if operation == 'count':
        return f'{len(values):,}'
    if operation == 'filled':
        return f'{len(nonempty):,}'
    if operation == 'empty':
        return f'{len(values)-len(nonempty):,}'
    if operation == 'unique':
        return f'{len(set(nonempty)):,}'
    numbers = [n for v in nonempty if (n := _number(v)) is not None]
    if not numbers:
        return '0' if operation == 'sum' else '—'
    if operation in ('min', 'max'):
        value = (min if operation == 'min' else max)(numbers)
    else:
        value = sum(numbers)
        if operation == 'average':
            value /= len(numbers)
    try:
        value = value.quantize(Decimal('0.000001'), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        pass
    return f'{value:,.6f}'.rstrip('0').rstrip('.')


def table_html(rows, body, operations):
    style = 'style="border-collapse:collapse"'
    if not operations:
        return f'<table {style}>{body}</table>'
    validate_table({'calculations': operations})
    columns = [[] for _ in operations]
    spans = {}
    width = 0
    for i, row in enumerate(rows):
        cells = row.get('content', [])
        skip = i == 0 and all(c['type'] == 'tableHeader' for c in cells)
        if not skip:
            for column in columns:
                column.append('')
        j = 0
        for cell in cells:
            while spans.get(j, 0) > i:
                j += 1
            if j >= 100:
                break
            if not skip and j < len(columns):
                columns[j][-1] = _text(cell).strip()
            attrs = cell.get('attrs', {})
            end = min(100, j + (attrs.get('colspan') or 1))
            for c in range(j, end):
                spans[c] = i + (attrs.get('rowspan') or 1)
            j = end
        width = max(width, j)
    results = [CALCULATIONS[op]+' '+_result(op, col) if op else ''
               for op, col in zip(operations, columns)]
    foot = ''.join(f'<td>{value}</td>' for value in results) + '<td></td>' * (width-len(results))
    settings = html.escape(json.dumps(operations, separators=(',', ':')), quote=True)
    return f'<table {style} data-calculations="{settings}">{body}<tfoot><tr>{foot}</tr></tfoot></table>'
