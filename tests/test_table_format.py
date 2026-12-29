"""表の集計・書式・Excelの保存値を、利用者の原稿を使わずに検証する。"""
import io
import unittest
from zipfile import ZipFile

from openpyxl import Workbook
from openpyxl.styles import PatternFill

from potion.excel import workbook_markdown
from potion.markdown import markdown
from potion.storage import validate
from potion.table_format import _result


def cell(text, **attrs):
    return {'type':'tableCell', 'attrs':attrs, 'content':[
        {'type':'paragraph', 'content':[{'type':'text', 'text':text}]}]}


class TableFormatTests(unittest.TestCase):
    def test_merge_and_cached_values_not_formulas(self):
        book = Workbook()
        ws = book.active
        ws.append(['分類', None, '日数'])
        ws.append(['開発', None, '=SUM(C3:C4)'])
        ws.append([None, '設計', 1.5])
        ws.append([None, '実装', 3.4])
        ws.append([None, '合計', '=C2', '人日'])
        ws.merge_cells('A1:B1')
        ws.merge_cells('A2:B2')
        ws.merge_cells('A3:A4')
        ws['C5'].fill = PatternFill('solid', fgColor='FFFF00')
        raw, saved = io.BytesIO(), io.BytesIO()
        book.save(raw)
        with ZipFile(raw) as before, ZipFile(saved, 'w') as after:
            for name in before.namelist():
                data = before.read(name)
                if name.endswith('sheet1.xml'):
                    data = data.replace(b'</f><v></v>', b'</f><v>4.8999999999999995</v>')
                after.writestr(name, data)
        text = workbook_markdown(saved.getvalue(), 'book', {}, {})
        self.assertIn('rowspan="2"', text)
        self.assertIn('colspan="2"', text)
        self.assertIn('background-color:#FFFF00', text)
        self.assertIn('合計（人日）', text)
        self.assertEqual(text.count('>4.9</td>'), 2)
        self.assertNotIn('SUM', text)
        self.assertNotIn('data-calculations', text)

    def test_footer_uses_table_not_workbook(self):
        table = {'type':'table', 'attrs':{'calculations':['filled','sum']},'content':[
            {'type':'tableRow','content':[dict(cell('種類'),type='tableHeader'),
                                           dict(cell('金額'),type='tableHeader')]},
            {'type':'tableRow','attrs':{'height':74},'content':[cell('A',rowspan=2),cell('1,200',bold=True)]},
            {'type':'tableRow','content':[cell('２０円',color='#009944',backgroundColor='#ddffee')]}]}
        doc = {'type':'doc','content':[{'type':'pageTitle'},table]}
        validate(doc,{})
        output = markdown(doc, {})
        for value in ['height:74px','font-weight:bold','background-color:#ddffee','入力済み 1','合計 1,220']:
            self.assertIn(value, output)
        for invalid in [{'color':'red;display:none'},{'strike':1},{'backgroundColor':'url(invalid)'}]:
            table['content'][2]['content'][0]['attrs'] = invalid
            with self.assertRaises(ValueError):
                validate(doc,{})
        table['content'][2]['content'][0]['attrs'] = {}
        table['attrs']['calculations']=['unknown']
        with self.assertRaises(ValueError):
            validate(doc,{})

    def test_summary_formats(self):
        values = ['￥1,230','', '20%', '2.30', '非数値', '2.30']
        for mode, expected in dict(count='6',empty='1',filled='5',unique='4',min='0.2',
                                   max='1,230',sum='1,234.8',average='308.7').items():
            self.assertEqual(_result(mode, values), expected)
        self.assertEqual(_result('average',['1,2','なし']), '—')
