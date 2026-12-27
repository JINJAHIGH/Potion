"""Excelを再計算せずに、表示セル・書式・挿入位置を読み取る。"""
import io
import re
from collections import Counter
from datetime import datetime, time
from zipfile import ZipFile

from openpyxl import load_workbook

from .excel_drawings import read_drawings
from .excel_markdown import Cell, render_sheet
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
    return str(value).replace('\r\n', '\n').replace('\r', '\n').rstrip()


def hidden_cells(sheet):
    hidden = {int(r.get('r')) for r in sheet.findall('{*}sheetData/{*}row')
              if r.get('hidden') in ('1', 'true') and r.get('r')}
    hidden_cols = set()
    for column in sheet.findall('{*}cols/{*}col'):
        if column.get('hidden') in ('1', 'true'):
            hidden_cols.update(range(max(1, int(column.get('min'))), min(16384, int(column.get('max'))) + 1))
    return hidden, hidden_cols


def read_rows(ws, sheet, hidden, hidden_cols):
    merged = {m.get('ref').split(':')[0] for m in sheet.findall('{*}mergeCells/{*}mergeCell')}
    links = {h.get('ref'): h.get('location') for h in sheet.findall('{*}hyperlinks/{*}hyperlink')
             if h.get('location')}
    # 値が未保存の式は、式や外部ファイル名を展開せずに欠落がわかるようにする。
    missing = {c.get('r') for c in sheet.iterfind('{*}sheetData/{*}row/{*}c')
               if c.find('{*}f') is not None and not c.findtext('{*}v') and c.get('t') != 'str'}
    ws.reset_dimensions()  # 印刷用の余白や最終セルまでの巨大な矩形を作らない。
    rows, size = [], 0
    for row in ws.iter_rows():
        cells = []
        for cell in row:
            if cell.value is None and (not missing or getattr(cell, 'coordinate', None) not in missing):
                continue
            if cell.row in hidden or cell.column in hidden_cols:
                continue
            text = display(cell.value, cell.number_format) if cell.value is not None else '（未計算）'
            if not text:
                continue
            size += len(text)
            if size > 1024 * 1024:
                raise ValueError('変換後の本文は1MB以下にしてください。')
            cells.append(Cell(cell.row, cell.column, text, cell.font.sz or 11, cell.font.bold,
                              cell.coordinate in merged, bool(cell.fill.patternType),
                              cell.font.name in ('Consolas', 'Courier New', 'ＭＳ ゴシック', 'MS Gothic'),
                              links.get(cell.coordinate)))
        if cells:
            rows.append(cells)
    # 右端に繰り返し配置された「先頭に戻る」などの内部リンクだけを外す。
    nav = Counter((r[-1].text, r[-1].link) for r in rows if len(r) >= 2 and r[-1].link)
    for row in rows:
        if (len(row) >= 2 and row[-1].col > row[-2].col + 2 and row[0].bold
                and nav[row[-1].text, row[-1].link] >= 2):
            row.pop()
    return rows


def workbook_markdown(data, name, assets, widths):
    with ZipFile(io.BytesIO(data)) as archive:
        paths = sheet_paths(archive)
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
        try:
            parts, size = [], 0
            sheets = [ws for ws in book.worksheets if ws.sheet_state == 'visible']
            for ws in sheets:
                path = paths[ws.title]
                sheet = xml(archive, path)
                hidden = hidden_cells(sheet)
                rows = read_rows(ws, sheet, *hidden)
                drawings = read_drawings(archive, path, assets, sheet, widths, hidden)
                if rows or drawings:
                    text = render_sheet(ws.title, rows, drawings, first=not parts,
                                        book_name=name if len(sheets) > 1 else None)
                    size += len(text.encode())
                    if size > 1024 * 1024:
                        raise ValueError('変換後の本文は1MB以下にしてください。')
                    parts.append(text)
            return '\n\n'.join(parts)
        finally:
            book.close()
