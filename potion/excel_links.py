"""Excelのリンクを解決する。参照先のファイルやサイトは開かない。"""
import posixpath
import re
from bisect import bisect_right
from urllib.parse import quote

from openpyxl.utils.cell import coordinate_to_tuple

from .excel_xml import xml


def external(target):
    if not target or len(target) > 4096 or any(ord(c) < 32 for c in target):
        return None
    if re.match(r'^(?:https?://[^/\s]+|mailto:\S+)', target, re.I):
        return quote(target, safe="/:%?&=+#@,;!$'~-").replace('&', '&amp;')
    # ファイル選択では元のディレクトリは得られない。相対参照は表示・コピー専用。
    if not target.startswith(('/', '\\')) and ':' not in target:
        return '#potion-path-' + quote(target, safe='')
    return None


class Links:
    def __init__(self, archive, sheets):
        self.sheets = {s.title.casefold(): i for i, s in enumerate(sheets)}
        self.names = {}
        for item in xml(archive, 'xl/workbook.xml').findall('.//{*}definedName'):
            self.names[item.get('name', '').casefold()] = item.text or ''
        self.headings = []
        self.destinations = []

    def target(self, current, location):
        location = self.names.get(location.casefold(), location)
        sheet, _, address = location.rpartition('!')
        index = self.sheets.get(sheet.strip("'").replace("''", "'").casefold()) if sheet else current
        match = re.fullmatch(r'\$?[A-Za-z]{1,3}\$?([1-9]\d{0,6})', address.split(':')[0])
        if index is None or not match:
            return None
        self.destinations.append((index, int(match[1])))
        return '#potion-cell-' + str(len(self.destinations))

    def sheet_links(self, archive, path, sheet, index):
        directory, name = posixpath.split(path)
        rels = posixpath.join(directory, '_rels', name + '.rels')
        targets = {}
        if rels in archive.NameToInfo:
            targets = {x.get('Id'): x.get('Target') for x in xml(archive, rels)
                       if x.get('Type', '').endswith('/hyperlink') and x.get('TargetMode') == 'External'}
        result = {}
        # 範囲と単独セルで重なるとき、単独セルの指定を優先する。
        items = sheet.findall('{*}hyperlinks/{*}hyperlink')
        for item in sorted(items, key=lambda x: ':' not in x.get('ref', '')):
            ref = item.get('ref', '').split(':')[0].replace('$', '')
            if not re.fullmatch('[A-Z]{1,3}[1-9][0-9]{0,6}', ref):
                continue
            key = next((v for k,v in item.items() if k.endswith('}id')), None)
            location = item.get('location', '')
            if key:
                raw = targets.get(key)
                url = external(raw + ('#' + location if location else '')) if raw else None
            else:
                url = self.target(index, location)
            if url:
                result[coordinate_to_tuple(ref)] = (url, item.get('display', ''))
        # 文字列定数だけのHYPERLINKは評価せず、URLと表示名を取り出せる。
        for cell in sheet.iterfind('{*}sheetData/{*}row/{*}c'):
            formula = cell.findtext('{*}f', '')
            match = re.fullmatch(r'(?:_xlfn\.)?HYPERLINK\(\s*"([^"]+)"(?:\s*,\s*"([^"]*)")?\s*\)', formula, re.I)
            if not match:
                continue
            target, label = match.groups()
            url = self.target(index, target[1:]) if target.startswith('#') else external(target)
            if url:
                result.setdefault(coordinate_to_tuple(cell.get('r')), (url, label or target))
        return result

    def resolve(self, text):
        # 0 はページタイトル。以後はPotionの目次・HTML出力と同じ見出し番号。
        def replace(match):
            if int(match[1]) > len(self.destinations):
                return match[0]
            sheet, row = self.destinations[int(match[1])-1]
            n = bisect_right(self.headings, (sheet, row)) - 1
            return match[0].replace('#potion-cell-'+match[1], '#potion-heading-'+str(max(0, n)))
        return re.sub(r'(?:\]\(|href=")#potion-cell-([1-9]\d{0,6})[)"]', replace, text)
