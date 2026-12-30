"""架空の帳票だけをメモリ上で作り、通常の変換経路とMarkdown構造を試す。"""
import io
import unittest
from datetime import date
from pathlib import Path
from zipfile import ZipFile

from openpyxl import Workbook
from openpyxl.drawing.image import Image
from openpyxl.styles import Font

from potion.conversion_worker import convert_bytes
from potion.excel_drawings import Drawing
from potion.excel_markdown import Cell, render_sheet
from potion.external import convert_local


def data(book):
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


def markdown(book):
    text, kind = convert_bytes(data(book), 'テスト.xlsx')
    assert kind == 'markdown'
    return text


class ExcelTests(unittest.TestCase):
    def test_macro_workbook_and_addin_match_xlsx(self):
        book = Workbook()
        book.active['A1'] = '参照先'
        book.active['A1'].hyperlink = 'https://example.invalid/'
        book.active.add_image(Image('assets/potion-purple-48.png'), 'A3')
        book.create_sheet('別紙')['A1'] = '除外'
        book.create_sheet('非表示').sheet_state = 'veryHidden'
        raw = data(book)
        expected = {}
        text = convert_bytes(raw, '例.xlsx', sheets=['Sheet'], extra=expected)
        self.assertTrue(expected['assets'])
        for suffix, kind in [('XLSM', 'sheet'), ('xlam', 'addin')]:
            stream = io.BytesIO()
            with ZipFile(io.BytesIO(raw)) as src, ZipFile(stream, 'w') as dest:
                for path in src.namelist():
                    content = src.read(path)
                    if path == '[Content_Types].xml':
                        content = content.replace(
                            b'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
                            f'application/vnd.ms-excel.{kind}.macroEnabled.main+xml'.encode())
                    dest.writestr(path, content)
                dest.writestr('xl/vbaProject.bin', b'ignored')
            name = '例.' + suffix
            payload = stream.getvalue()
            self.assertEqual(convert_bytes(payload, name, 'sheets')[0], ['Sheet', '別紙'])
            extra = {}
            self.assertEqual(convert_bytes(payload, name, sheets=['Sheet'], extra=extra), text)
            self.assertEqual(extra, expected)
            with self.assertRaises(ValueError):
                convert_bytes(payload, name, sheets=['非表示'])

    def test_legacy_display_values_and_visibility(self):
        raw = Path(__file__).with_name('fixtures').joinpath('summary.xls').read_bytes()
        self.assertEqual(convert_bytes(raw, '例.XLS', 'sheets')[0], ['集計', '別紙'])
        result = convert_bytes(raw, '例.xls', sheets=['集計'])[0]
        self.assertIn('# 月次集計', result)
        self.assertIn('| 2026-12-30 | 42.5% | 0042 | TRUE |', result)
        self.assertNotIn('隠し', result)
        self.assertNotIn('別の内容', result)
        self.assertIn('別の内容', convert_bytes(raw, '例.xls')[0])
        with self.assertRaises(ValueError):
            convert_bytes(raw, '例.xls', sheets=['非表示'])

    def test_only_selected_visible_sheets_are_rendered(self):
        book = Workbook()
        book.active['A1'] = '除外する'
        book.create_sheet('対象')['A1'] = '採用する'
        book.create_sheet('非表示').sheet_state = 'hidden'
        raw = data(book)
        names, _ = convert_bytes(raw, '例.xlsx', 'sheets')
        self.assertEqual(names, ['Sheet', '対象'])
        result, _ = convert_bytes(raw, '例.xlsx', sheets=['対象'])
        self.assertIn('採用する', result)
        self.assertNotIn('除外する', result)
        for selection in ([], ['非表示'], ['不明'], 'Sheet'):
            with self.assertRaises(ValueError):
                convert_bytes(raw, '例.xlsx', sheets=selection)

    def test_link_labels_and_internal_destinations(self):
        book = Workbook()
        sheet = book.active
        sheet['A1'] = '手順'
        sheet['A1'].font = Font(size=20)
        sheet['A2'] = '参照 [詳細]'
        sheet['A2'].hyperlink = 'https://example.invalid/a b?x=1&y=2'
        sheet['A3'] = '=HYPERLINK("#Sheet!A6","下の章")'
        sheet['A4'] = '実行しない'
        sheet['A4'].hyperlink = 'javascript:alert(1)'
        sheet['A6'] = '移動先'
        sheet['A6'].font = Font(size=16, bold=True)
        sheet['A8'], sheet['B8'] = '名前', '説明'
        sheet['A9'], sheet['B9'] = 'ペン', 'サイト'
        sheet['B9'].hyperlink = 'https://example.invalid/'
        value = markdown(book)
        self.assertIn(r'[参照 \[詳細\]](https://example.invalid/a%20b?x=1&amp;y=2)', value)
        self.assertIn('[下の章](#potion-heading-1)', value)
        self.assertIn('| ペン | [サイト](https://example.invalid/) |', value)
        self.assertNotIn('javascript:', value)

    def test_document_with_numbered_headings_lists_and_merged_table(self):
        book = Workbook()
        sheet = book.active
        sheet['B1'] = '備品の手引き'
        sheet.merge_cells('B1:I1')
        sheet['B1'].font = Font(size=18, bold=True)
        sheet['B3'], sheet['C3'] = 1, '貸し出し'
        sheet['B3'].font = sheet['C3'].font = Font(size=14, bold=True)
        sheet['C5'], sheet['D5'] = '◆', '確認事項'
        sheet['D6'] = '担当に連絡します。'
        sheet['D7'] = '・必要数'
        sheet['D8'], sheet['E8'] = '・', '返却日'
        for row, values in enumerate([('品名', '備考'), ('定規', '青|緑\n洗浄済'), ('紙', '○○社')], 10):
            sheet.merge_cells(f'B{row}:F{row}')
            sheet.merge_cells(f'G{row}:I{row}')
            sheet[f'B{row}'], sheet[f'G{row}'] = values
        sheet['B14'] = '破損がないか確認してください。'
        text = markdown(book)
        self.assertTrue(text.startswith('# 備品の手引き\n\n## 1 貸し出し\n\n### 確認事項\n\n担当に連絡します。'))
        self.assertIn('- 必要数\n- 返却日', text)
        self.assertIn('| 品名 | 備考 |\n| --- | --- |\n| 定規 | 青&#124;緑<br>洗浄済 |\n| 紙 | ○○社 |', text)
        self.assertTrue(text.endswith('\n\n破損がないか確認してください。'))

    def test_tabular_sheet_blank_values_dates_and_multiple_sheets(self):
        book = Workbook()
        sheet = book.active
        sheet.title = '日程'
        sheet.append(['日付', '備考', '達成率', '番号', '完了'])
        sheet.append([date(2026, 1, 1), None, 0.5, 7, False])
        sheet['C2'].number_format = '0.0%'
        sheet['D2'].number_format = '0000'
        sheet.append([date(2026, 1, 2), '<br>', 0, 8, True])
        second = book.create_sheet('伝言')
        second['A1'] = '〇一'
        second['J1000'] = '=2+3'
        hidden = book.create_sheet('非表示')
        hidden['A1'] = '非表示の本文'
        hidden.sheet_state = 'hidden'
        text = markdown(book)
        self.assertTrue(text.startswith('# テスト\n\n## 日程'))
        self.assertIn('| 2026-01-01 |  | 50.0% | 0007 | FALSE |', text)
        self.assertIn('| 0 | 8 | TRUE |', text)
        self.assertIn('## 伝言\n\n〇一\n\n（未計算）', text)
        self.assertNotIn('2+3', text)
        self.assertNotIn('非表示', text)

    def test_numbered_steps_and_code_are_not_tables(self):
        book = Workbook()
        sheet = book.active
        sheet.append([1, '机を拭きます。'])
        sheet.append([2, '台帳を開きます。'])
        sheet['A4'] = 'Sub Sample()'
        sheet['A6'] = '    x = "' + chr(96)*3 + '"'
        sheet['A7'] = 'End Sub'
        sheet['A9'] = '次の手順です。'
        text = markdown(book)
        self.assertIn('1. 机を拭きます。\n2. 台帳を開きます。', text)
        self.assertIn(chr(96)*4 + 'vb\nSub Sample()\n\n    x', text)
        self.assertTrue(text.endswith('\n\n次の手順です。'))
        self.assertNotIn('|', text)

    def test_drawing_labels_follow_columns_and_table_keeps_long_examples(self):
        def cell(col, label):
            return Cell(2, col, label, 11, True, False, True, False, None)
        rows = [[cell(2, '担当'), cell(5, '受付'), cell(9, '倉庫')]]
        shapes = [Drawing(3, 2, ['提出']), Drawing(3, 5, ['確認']),
                  Drawing(7, 5, ['承認']), Drawing(7, 9, ['準備'])]
        text = render_sheet('流れ', rows, shapes, first=True)
        self.assertIn('| 提出 | 確認 |  |\n|  | 承認 | 準備 |', text)
        self.assertEqual(text.count('提出'), 1)
        book = Workbook()
        sheet = book.active
        sheet.append(['種類', '記入例'])
        sample = '[\n  1,\n  2,\n  3,\n  4\n]'
        sheet.append(['番号', sample])
        text = markdown(book)
        self.assertIn('| 番号 | 補足 1 |', text)
        self.assertIn(chr(96)*3+'json\n'+sample, text)

    def test_hidden_cells_and_pictures_are_not_imported(self):
        book = Workbook()
        sheet = book.active
        sheet['A1'] = '配布用'
        sheet['A2'], sheet['C1'] = '非表示の行', '非表示の列'
        sheet.row_dimensions[2].hidden = True
        sheet.column_dimensions['C'].hidden = True
        for anchor in ('A2', 'C1'):
            sheet.add_image(Image(str(Path(__file__).parents[1]/'assets/potion-purple-48.png')), anchor)
        result = convert_local('架空.xlsx', data(book))
        self.assertNotIn('非表示', result['text'])
        self.assertFalse(result['assets'])

    def test_sparse_expansion_is_bounded_and_zip_uses_same_converter(self):
        book = Workbook()
        sheet = book.active
        sheet.append(['項目']*101)
        sheet.append([1]*101)
        with self.assertRaisesRegex(ValueError, '表が大きすぎ'):
            markdown(book)
        book = Workbook()
        book.active['A1'] = '■ 持ち物'
        book.active['A2'] = '・鍵'
        stream = io.BytesIO()
        with ZipFile(stream, 'w') as archive:
            archive.writestr('一覧.XLSX', data(book))
        result = convert_local('資料.zip', stream.getvalue())
        self.assertIn('## 持ち物\n\n- 鍵', result['text'])
