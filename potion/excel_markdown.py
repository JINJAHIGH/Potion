"""帳票の行を見出し、段落、リスト、表、コードに分けてMarkdownにする。"""
import html
import json
import re
from collections import Counter, deque
from dataclasses import dataclass, field

from .excel_tables import merged_table


@dataclass
class Cell:
    row: int
    col: int
    text: str
    size: float
    bold: bool
    merged: bool
    shaded: bool
    mono: bool
    link: str | None
    style: tuple = ()
    formatting: dict = field(default_factory=dict)


BULLET = re.compile(r'^(?:[・●◉◎▪▫▶►■□◆◇♦★☆]|[○〇◯+*-](?=\s|$)|[├└│｜┗┣┃─]+)\s*')
NUMBER = re.compile(r'^(?:[①-⑳]|\d{1,4}(?:[.．-]\d{1,4})*[.)．、）]?|[（(]\d+[)）])$')
SECTION = re.compile(r'^(?:第[一二三四五六七八九十百\d]+[章節部編項]|【.+】|[■◆♦]|'
                     r'\d{1,3}(?:[.．-]\d{1,3})+[ 　]|[0-9０-９]+[.．、]\s+)')
VBA = re.compile(r'^(?:(?:Private|Public|Friend|Static)\s+)?(Sub|Function|Property)\s+', re.I)
TICK = chr(96)


def escape(text):
    """セルに書かれた記法を、意図しないリンク、装飾、見出しにしない。"""
    value = html.escape(text.strip(), quote=False)
    value = re.sub(r'([\\*~\[\]\x60])|(?<!\w)_(?!\s)|(?<!\s)_(?!\w)', r'\\\g<0>', value)
    value = re.sub(r'(?m)^([#=+\-])', r'\\\1', value)
    value = re.sub(r'(?m)^(\d+)([.)])(?=\s)', r'\1\\\2', value)
    return value.replace('|', '&#124;')


def inline(text):
    return '  \n'.join(escape(line) for line in text.splitlines())


def linked(text, cell):
    return f'[{text}]({cell.link})' if cell and cell.link else text


def fenced(text, language='text'):
    length = max((len(m[0]) for m in re.finditer(TICK + '+', text)), default=0)
    fence = TICK * max(3, length + 1)
    return f'{fence}{language}\n{text}\n{fence}'


def example(text):
    if text.lstrip().startswith(('{', '[')):
        try:
            json.loads(text)
            return fenced(text, 'json')
        except (ValueError, RecursionError):
            pass
    return fenced(text)


def code_end(rows, start):
    """等幅のコメント行から宣言・終端までを、空行やインデントも含めて扱う。"""
    cell = rows[start][0]
    if cell.link or len(rows[start]) != 1 or not (cell.mono or VBA.match(cell.text.lstrip())):
        return start
    end = start
    declaration = None
    while end < len(rows):
        row = rows[end]
        line = row[0]
        if (line.link or len(row) != 1 or line.col != cell.col or end > start and line.row > rows[end-1][0].row + 3
                or (cell.mono and not line.mono)):
            break
        value = line.text.strip()
        declaration = declaration or VBA.match(value)
        end += 1
        if declaration and value.lower() == 'end ' + declaration[1].lower():
            return end
        if not declaration and not (value.startswith("'") or value.lower().startswith('option ')):
            break
    return start


def table_end(rows, start):
    """空列と結合幅は数えず、見出しとデータの開始列が揃う範囲を探す。"""
    header = rows[start]
    first = header[0]
    if len(header) < 2 or BULLET.match(first.text) or first.link:
        return start
    if len(header) == 2 and NUMBER.fullmatch(first.text):
        if first.bold or not first.text.isdecimal() or header[1].text.endswith('。'):
            return start
    cols = {c.col for c in header}
    styled = all(c.bold or c.shaded or c.merged for c in header)
    end = start + 1
    while end < len(rows):
        row = rows[end]
        if row[0].row != rows[end-1][0].row + 1 or any(c.col not in cols for c in row):
            break
        if len(row) == 1 and (row[0].bold or row[0].text.endswith('。') and not row[0].merged):
            break
        if len(row) == 2 and row[0].bold and NUMBER.fullmatch(row[0].text):
            break
        end += 1
    if end == start + 1 or (not styled and len(rows[start+1]) < 2):
        return start
    if not any(len(rows[n]) >= 2 for n in range(start + 1, end)):
        return start
    return end


def check_table(width, height):
    # 空セルを補う前に確認。1セルは表のセル・段落・文字の最大3ノードが基本。
    if width > 100 or height * (1 + width * 3) > 29000:
        raise ValueError('Excelの表が大きすぎます。列や行を分けて開いてください。')


def field(line):
    # 入力に書かれたタグそのものと、変換器が挿入する改行を区別する。
    return escape(line).replace('&lt;br&gt;', TICK + '<br>' + TICK)


def table(rows):
    check_table(len(rows[0]), len(rows))
    header = {c.col: c.text for c in rows[0]}
    lines, notes = [], []
    for i, row in enumerate(rows):
        values = {c.col: c for c in row}
        fields = []
        for col, label in header.items():
            cell = values.get(col)
            raw = cell.text if cell else ''
            if i and not (cell and cell.link) and (raw.count('\n') >= 5 or len(raw) > 450):
                number = len(notes) + 1
                name = ' / '.join(escape(s) for s in (row[0].text, label) if s and len(s) < 100 and s != raw)
                notes.append(f'**補足 {number}　{name}**\n\n' + example(raw))
                fields.append(f'補足 {number}')
            else:
                fields.append(linked('<br>'.join(field(line) for line in raw.split('\n')), cell))
        lines.append('| ' + ' | '.join(fields) + ' |')
        if not i:
            lines.append('| ' + ' | '.join('---' for _ in header) + ' |')
    return '\n\n'.join(['\n'.join(lines), *notes])


def heading(row, normal):
    first = row[0]
    value = first.text.strip()
    if any(c.link for c in row) or '\n' in value or len(value) > 88 or value.upper() == 'END':
        return None
    if len(row) == 1:
        if (SECTION.match(value) or (not BULLET.match(value) and
                (first.bold or first.size >= normal + 2 or first.merged and first.shaded))):
            if not value.endswith(('。', '！', '？')):
                return re.sub(r'^[■◆♦]\s*', '', value)
    elif len(row) == 2 and len(row[1].text) <= 88 and '\n' not in row[1].text:
        title = row[1].text.strip()
        if len(value) <= 6 and (first.bold and row[1].bold or first.size > normal and row[1].bold):
            return ('' if BULLET.fullmatch(value) else value + ' ') + title
        if (NUMBER.fullmatch(value) or value in ('♦', '◆', '■', '●')) and not title.endswith('。'):
            if row[1].bold or value in ('♦', '◆', '■') or first.shaded and re.fullmatch('[①-⑳]', value):
                return ('' if BULLET.fullmatch(value) else value + ' ') + title
    return None


def content(row):
    """記号だけのセルを本文につなぎ、目次の枝と繰り返しリンクを整理する。"""
    words = []
    bullet = False
    for i, cell in enumerate(row):
        value = cell.text.strip()
        if i and cell.link and value == row[i-1].text and cell.link == row[i-1].link:
            continue
        if not words and (marker := BULLET.match(value)) and not (cell.link and marker.end() == len(value)):
            bullet = True
            value = value[marker.end():]
        if not value:
            continue
        if words and bullet and value.startswith('・・・'):
            words[-1] = '**' + words[-1] + '**'
            value = value.lstrip('・').strip()
        text = linked(inline(value), cell)
        if cell.bold and not NUMBER.fullmatch(value):
            text = '**' + text + '**'
        words.append(text)
    if not words:
        return '', inline(row[0].text)
    if bullet:
        return 'list', ' '.join(words)
    if len(row) > 1 and re.fullmatch(r'[1-9]\d{0,3}', row[0].text):
        return 'step', ' '.join(words)
    if row[0].text.startswith('※'):
        return 'note', ' '.join(words)
    return 'text', '　'.join(words)


def parallel_items(header, row):
    """横に並べた「● 項目」の直下に対応する説明があるとき、縦に読み直す。"""
    if len(header) < 4 or len(header) != 2 * len(row) or row[0].row != header[0].row + 1:
        return None
    lines = []
    for marker, label, detail in zip(header[::2], header[1::2], row):
        if not BULLET.fullmatch(marker.text) or label.col != detail.col:
            return None
        lines.append('- **' + linked(inline(label.text), label) + '**　' + linked(inline(detail.text), detail))
    return '\n'.join(lines)


def diagram_table(header, pending, until):
    """列ごとに役割が分かれた図の文字を、同じ行のまとまりを保って読み出す。"""
    cols = {c.col for c in header}
    items = [d for d in pending if d.row < until and d.col in cols and d.texts
             and all(len(text) <= 80 for text in d.texts)]
    if len(items) < 4 or len({d.col for d in items}) < 2:
        return None
    bands = []
    for item in items:
        if not bands or item.row > bands[-1][0] + 1:
            bands.append((item.row, {}))
        bands[-1][1].setdefault(item.col, []).extend(item.texts)
        item.texts = []
    check_table(len(header), len(bands)+1)
    lines = ['| ' + ' | '.join(field(c.text) for c in header) + ' |',
             '| ' + ' | '.join('---' for _ in header) + ' |']
    for _, cells in bands:
        fields = ['<br>'.join(field(line) for text in cells.get(c.col, []) for line in text.splitlines())
                  for c in header]
        lines.append('| ' + ' | '.join(fields) + ' |')
    return '\n'.join(lines)


def parallel_diagrams(rows, i, pending):
    # 「● 図の説明」が左右に並ぶ場合、それぞれを直下の図と同じ列の箇条書きに対応付ける。
    header = rows[i]
    if len(header)<4 or len(header)%2 or len(pending)<len(header)//2:
        return None
    cols = [marker.col for marker in header[::2]]
    for marker, title, item in zip(header[::2], header[1::2], pending):
        if (not BULLET.fullmatch(marker.text) or title.col!=marker.col+1
                or not 0<item.row-marker.row<=4 or abs(item.col-marker.col)>1 or not item.images):
            return None
    groups = [[] for _ in cols]
    end = i+1
    while end<len(rows):
        row = rows[end]
        if row[0].col not in cols or row[0].row<=pending[len(cols)-1].row:
            break
        if not (BULLET.fullmatch(row[0].text) or len(row)==1 and SECTION.match(row[0].text)):
            break
        index = cols.index(row[0].col)
        if index+1<len(cols) and row[-1].col>=cols[index+1]:
            break
        groups[index].append(row)
        end += 1
    return end, groups


def render_sheet(name, rows, drawings, first, book_name=None, headings=None, sheet_index=0, merges=None):
    normal = Counter(c.size for row in rows for c in row if not c.bold).most_common(1)
    normal = normal[0][0] if normal else 11
    title, titled = name, False
    if rows and len(rows[0]) == 1:
        top = rows[0][0]
        if (not top.link and '\n' not in top.text and len(top.text) <= 120 and
                (top.text == name or top.size >= normal + 3 or top.bold and top.merged)):
            title, titled = top.text, True
            rows = rows[1:]
    parts = ['# ' + escape(book_name)] if first and book_name and not titled else []
    base = 1 if first and not parts else 2
    parts.append('#' * base + ' ' + escape(title))
    if headings is not None:
        if base == 2 and first:
            headings.append((-1, 0))
        headings.append((sheet_index, 1))
    stack = []
    pending = deque(drawings)
    diagram = 0

    def draw(until, count=None):
        nonlocal diagram
        while pending and pending[0].row <= until and count!=0:
            if count is not None:
                count -= 1
            item = pending.popleft()
            for key in item.images:
                diagram += 1
                parts.append(f'![図 {diagram}]({key})')
            for text in item.texts:
                if text.count('\n') >= 5 and text.lstrip().startswith(('{', '[')):
                    parts.append(example(text))
                else:
                    parts.append('> ' + inline(text).replace('\n', '\n> '))

    previous, list_col = '', 0
    i = 0
    while i < len(rows):
        row = rows[i]
        cell = row[0]
        if pending and pending[0].row < cell.row:
            draw(cell.row - 1)
            previous = ''
        if i and cell.row > rows[i-1][0].row + 1:
            previous = ''
        following = rows[i+1] if i+1 < len(rows) else None
        if groups := parallel_diagrams(rows, i, pending):
            end, captions = groups
            for label, group in zip(row[1::2], captions):
                parts.append('**'+linked(inline(label.text), label)+'**')
                draw(pending[0].row, 1)
                for line in group:
                    kind, value = content(line)
                    if kind=='list':
                        if parts[-1].startswith('- '):
                            parts[-1] += '\n- '+value
                        else:
                            parts.append('- '+value)
                    else:
                        parts.append(value)
            i, previous = end, ''
            continue
        if following and (items := parallel_items(row, following)):
            parts.append(items)
            i, previous = i+2, ''
            continue
        end = code_end(rows, i)
        if end > i:
            lines = {r[0].row: r[0].text for r in rows[i:end]}
            parts.append(fenced('\n'.join(lines.get(n, '') for n in range(cell.row, max(lines)+1)), 'vb'))
            i, previous = end, ''
            continue
        if formatted := merged_table(rows, i, merges):
            i, table_text = formatted
            parts.append(table_text)
            previous = ''
            continue
        end = table_end(rows, i)
        if end > i:
            parts.append(table(rows[i:end]))
            i, previous = end, ''
            continue
        if pending and len(row) >= 3 and all(c.bold or c.shaded for c in row):
            until = next((r[0].row for r in rows[i+1:] if heading(r, normal) or
                          r[0].size > normal), float('inf'))
            if grid := diagram_table(row, pending, until):
                parts.append(grid)
                i, previous = i+1, ''
                continue
        # 章の右端にある戻りリンクを残し、見出し判定からだけ除外する。
        back = None
        if len(row) > 1 and row[-1].link and row[-1].col > row[-2].col+2 and heading(row[:-1], normal):
            back = row[-1]
            row = row[:-1]
        title = heading(row, normal)
        note = ''
        if len(row) == 2 and not row[1].link and row[1].text.startswith('※') and SECTION.match(cell.text):
            title, note = heading([cell], normal), row[1].text
        if (len(row) == 2 and not row[1].link and cell.text == '●' and len(row[1].text) <= 30 and following
                and following[0].row == cell.row+1 and following[0].text != cell.text):
            title = row[1].text
        if title:
            # 字の大きさと左端の位置から親子を決める。同じ書式の兄弟は同じ深さ。
            if headings is not None:
                headings.append((sheet_index, cell.row))
            rank = (cell.col, -cell.size)
            while stack and rank <= stack[-1]:
                stack.pop()
            stack.append(rank)
            parts.append('#' * min(6, base + len(stack)) + ' ' + escape(title))
            if back:
                parts.append(linked(inline(back.text), back))
            if note:
                parts.append('> ' + inline(note))
            previous = ''
        else:
            kind, value = content(row)
            if kind == 'list':
                if previous != kind:
                    list_col = cell.col
                indent = '  ' * min(3, max(0, cell.col - list_col))
                value = indent + '- ' + value.replace('\n', '\n' + indent + '  ')
            elif kind == 'note':
                value = '> ' + value.replace('\n', '\n> ')
            elif kind == 'step':
                if previous == kind and int(cell.text) != int(rows[i-1][0].text) + 1:
                    # 欠番をMarkdownの連番に置き換えない。
                    kind = 'text'
                else:
                    value = value.replace(' ', '. ', 1)
            if previous == kind and kind:
                parts[-1] += ('  \n' if kind == 'text' else '\n') + value
            else:
                parts.append(value)
            previous = kind
        i += 1
    draw(float('inf'))
    return '\n\n'.join(parts)
