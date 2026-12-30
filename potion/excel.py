"""Excelを再計算せずに、表示セル・書式・挿入位置を読み取る。"""
import colorsys
import io
import re
from datetime import datetime, time
from zipfile import ZipFile

from openpyxl.reader.excel import ExcelReader, XLSM

from .excel_drawings import read_drawings
from .excel_links import Links, external
from .excel_markdown import Cell, render_sheet
from .excel_tables import merge_ranges
from .excel_shapes import palette
from .excel_xml import sheet_paths, xml


def display(value, fmt):
    if isinstance(value, datetime):
        if value.time() == time() and not re.search('[hs]', fmt, re.I):
            return value.date().isoformat()
        return value.isoformat(' ')
    if isinstance(value, bool):
        return 'TRUE' if value else 'FALSE'
    if isinstance(value, (int, float)):
        if re.fullmatch(r'0(?:\.0{1,10})?%', fmt):
            decimals = len(fmt.partition('.')[2].rstrip('%'))
            return f'{value:.{decimals}%}'
        if isinstance(value, int) and re.fullmatch(r'0{2,32}', fmt):
            return str(value).zfill(len(fmt))
        if isinstance(value, float):
            # Excelの数値は有効数字15桁。保存済みの合計に残る浮動小数点誤差を表示しない。
            if re.fullmatch(r'(?:#,##)?0(?:\.0{1,10})?', fmt):
                places = len(fmt.partition('.')[2])
                return format(value, (',' if ',' in fmt else '') + f'.{places}f')
            return format(value, '.15g')
    return str(value).replace('\r\n', '\n').replace('\r', '\n').rstrip()


def hidden_cells(sheet):
    hidden = {int(r.get('r')) for r in sheet.findall('{*}sheetData/{*}row')
              if r.get('hidden') in ('1', 'true') and r.get('r')}
    hidden_cols = set()
    for column in sheet.findall('{*}cols/{*}col'):
        if column.get('hidden') in ('1', 'true'):
            hidden_cols.update(range(max(1, int(column.get('min'))), min(16384, int(column.get('max'))) + 1))
    return hidden, hidden_cols


def style_color(value):
    if value is None:
        return None
    if value.type == 'rgb':
        return '#' + value.rgb[-6:]
    if value.type == 'theme' and 0 <= value.theme < 10:
        return ('lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3',
                'accent4', 'accent5', 'accent6')[value.theme]
    return None


def _rgb(value, colors):
    name = style_color(value)
    if name is None:
        return None
    rgb = colors.get(name, name.lstrip('#'))
    if not re.fullmatch('[0-9a-fA-F]{6}', rgb):
        return None
    if value.tint:
        h, light, saturation = colorsys.rgb_to_hls(*(v/255 for v in bytes.fromhex(rgb)))
        light += value.tint * ((1-light) if value.tint>0 else light)
        rgb = bytes(round(v*255) for v in colorsys.hls_to_rgb(h, light, saturation)).hex()
    return '#'+rgb


def _format(cell, colors):
    font = cell.font
    background = _rgb(cell.fill.fgColor, colors) if cell.fill.patternType=='solid' else None
    ink = _rgb(font.color, colors)
    if not background and ink == '#000000':
        ink = None
    return dict(color=ink, backgroundColor=background, bold=font.bold, italic=font.italic,
                underline=bool(font.underline), strike=font.strike, align=cell.alignment.horizontal)


def read_rows(ws, sheet, hidden, hidden_cols, links, fills, colors):
    merged = {m.get('ref').split(':')[0] for m in sheet.findall('{*}mergeCells/{*}mergeCell')}
    # 値が未保存の式は、式や外部ファイル名を展開せずに欠落がわかるようにする。
    missing = {c.get('r') for c in sheet.iterfind('{*}sheetData/{*}row/{*}c')
               if c.find('{*}f') is not None and not c.findtext('{*}v') and c.get('t') != 'str'}
    ws.reset_dimensions()  # 印刷用の余白や最終セルまでの巨大な矩形を作らない。
    rows, size = [], 0
    for row in ws.iter_rows():
        cells = []
        for cell in row:
            if (fills is not None and getattr(cell, 'has_style', False)
                    and cell.row not in hidden and cell.column not in hidden_cols
                    and cell.fill.patternType == 'solid'):
                bg = style_color(cell.fill.fgColor)
                if bg and bg not in ('lt1', '#FFFFFF'):
                    fills[cell.row, cell.column] = bg
            if cell.value is None and (not missing or getattr(cell, 'coordinate', None) not in missing):
                continue
            if cell.row in hidden or cell.column in hidden_cols:
                continue
            url, label = links.pop((cell.row, cell.column), (None, ''))
            text = display(cell.value, cell.number_format) if cell.value is not None else label or '（未計算）'
            if not text:
                continue
            size += len(text)
            if size > 1024 * 1024:
                raise ValueError('変換後の本文は1MB以下にしてください。')
            cells.append(Cell(cell.row, cell.column, text, cell.font.sz or 11, cell.font.bold,
                              cell.coordinate in merged, bool(cell.fill.patternType),
                              cell.font.name in ('Consolas', 'Courier New', 'ＭＳ ゴシック', 'MS Gothic'),
                              url, (style_color(cell.font.color), style_color(cell.fill.fgColor),
                                    cell.alignment.horizontal), _format(cell, colors)))
        if cells:
            rows.append(cells)
    # 値のないセルでも、ハイパーリンク自体に表示文字列がある場合がある。
    by_row = {row[0].row: row for row in rows}
    for (r, c), (url, label) in links.items():
        if label and r not in hidden and c not in hidden_cols:
            by_row.setdefault(r, []).append(Cell(r, c, label, 11, False, False, False, False, url))
    rows = [sorted(by_row[r], key=lambda cell: cell.col) for r in sorted(by_row)]
    return rows


def selected_names(visible, selected):
    if not visible:
        raise ValueError('表示されているシートがありません。')
    if selected is None:
        return visible
    if not isinstance(selected, list) or not selected or len(selected) > len(visible) or any(
            not isinstance(n, str) or n not in visible for n in selected):
        raise ValueError('取り込むシートを選び直してください。')
    return [name for name in visible if name in selected]


class WorkbookReader(ExcelReader):
    def read_manifest(self):
        super().read_manifest()
        # openpyxl が認識しないアドインの種類だけをメモリ上で読み替える。
        for part in self.package.Override:
            if (part.PartName == '/xl/workbook.xml' and
                    part.ContentType == 'application/vnd.ms-excel.addin.macroEnabled.main+xml'):
                part.ContentType = XLSM


def legacy_rows(book, sheet, merges):
    import xlrd

    rows = []
    size = 0
    for i in range(sheet.nrows):
        if i in sheet.rowinfo_map and sheet.rowinfo_map[i].hidden:
            continue
        row = []
        for j, cell in enumerate(sheet.row(i)):
            if cell.ctype in (xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK):
                continue
            if j in sheet.colinfo_map and sheet.colinfo_map[j].hidden:
                continue
            xf = book.xf_list[cell.xf_index]
            fmt = book.format_map[xf.format_key].format_str
            value = cell.value
            if cell.ctype == xlrd.XL_CELL_DATE:
                stamp = xlrd.xldate_as_datetime(value, book.datemode)
                value = stamp.time() if 0 <= value < 1 else stamp
            elif cell.ctype == xlrd.XL_CELL_BOOLEAN:
                value = bool(value)
            elif cell.ctype == xlrd.XL_CELL_ERROR:
                value = xlrd.error_text_from_code.get(value, '#N/A')
            elif cell.ctype == xlrd.XL_CELL_NUMBER and value.is_integer() and re.fullmatch('0{2,32}', fmt):
                value = int(value)
            text = display(value, fmt)
            if not text:
                continue
            size += len(text)
            if size > 1024 * 1024:
                raise ValueError('変換後の本文は1MB以下にしてください。')
            font = book.font_list[xf.font_index]
            link = sheet.hyperlink_map.get((i, j))
            style = dict(bold=bool(font.bold), italic=bool(font.italic),
                         underline=bool(font.underline_type), strike=bool(font.struck_out))
            row.append(Cell(i+1, j+1, text, font.height / 20 or 11, font.bold,
                            j+1 in merges.get(i+1, {}), bool(xf.background.fill_pattern),
                            font.name in ('Consolas', 'Courier New', 'ＭＳ ゴシック', 'MS Gothic'),
                            external(link.url_or_path) if link else None, (cell.xf_index,), style))
        if row:
            rows.append(row)
    return rows


def legacy_workbook(data, name, selected, preview):
    import xlrd
    book = xlrd.open_workbook(file_contents=data, on_demand=True, formatting_info=True,
                              ragged_rows=True, logfile=io.StringIO())
    try:
        visible = [n for n in book.sheet_names() if book.sheet_by_name(n).visibility == 0]
        names = selected_names(visible, selected)
        if preview:
            return names
        parts = []
        for title in names:
            sheet = book.sheet_by_name(title)
            merges = {}
            for top, bottom, left, right in sheet.merged_cells:
                merges.setdefault(top+1, {})[left+1] = (right+1, bottom+1)
            rows = legacy_rows(book, sheet, merges)
            if rows:
                parts.append(render_sheet(title, rows, [], first=not parts, merges=merges,
                                          book_name=name if len(names)>1 else None))
        return '\n\n'.join(parts)
    finally:
        book.release_resources()


def workbook_markdown(data, name, assets, widths, selected=None, preview=False):
    with ZipFile(io.BytesIO(data)) as archive:
        paths = sheet_paths(archive)
        visible = [s.get('name') for s in xml(archive, 'xl/workbook.xml').findall('{*}sheets/{*}sheet')
                   if s.get('state', 'visible') == 'visible' and paths.get(s.get('name'), '').startswith('xl/worksheets/')]
        names = selected_names(visible, selected)
        if preview:
            return names
        reader = WorkbookReader(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
        try:
            reader.read()
            book = reader.wb
            parts, size = [], 0
            sheets = [ws for ws in book.worksheets if ws.title in names]
            links = Links(archive, sheets)
            theme = 'xl/theme/theme1.xml'
            colors = palette(xml(archive, theme) if theme in archive.NameToInfo else None)
            for index, ws in enumerate(sheets):
                path = paths[ws.title]
                sheet = xml(archive, path)
                hidden = hidden_cells(sheet)
                fills = {} if sheet.find('{*}drawing') is not None else None
                rows = read_rows(ws, sheet, *hidden, links.sheet_links(archive, path, sheet, index), fills, colors)
                drawings = read_drawings(archive, path, assets, sheet, widths, hidden, rows, fills)
                if rows or drawings:
                    text = render_sheet(ws.title, rows, drawings, first=not parts,
                                        book_name=name if len(sheets) > 1 else None,
                                        headings=links.headings, sheet_index=index, merges=merge_ranges(sheet))
                    size += len(text.encode())
                    if size > 1024 * 1024:
                        raise ValueError('変換後の本文は1MB以下にしてください。')
                    parts.append(text)
            return links.resolve('\n\n'.join(parts))
        finally:
            reader.archive.close()
