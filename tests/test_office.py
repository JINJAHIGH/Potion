"""社外接続しない架空のWord・PowerPoint・Excelで選択と変換を確認する。"""
import base64
import io
import unittest
from zipfile import ZipFile

from openpyxl import Workbook
from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches

from potion.conversion_worker import convert_bytes
from potion.importing import convert_request


def photo():
    output = io.BytesIO()
    Image.new('RGB', (60, 40), 'blue').save(output, 'PNG')
    output.seek(0)
    return output


def docx(multiple=True):
    break_text = '<w:p><w:r><w:t>先頭ページ</w:t><w:br w:type="page"/></w:r></w:p>' if multiple else ''
    buf = io.BytesIO()
    with ZipFile(buf, 'w') as archive:
        archive.writestr('word/document.xml', f'''<w:document xmlns:w="urn:word" xmlns:r="urn:links"
              xmlns:a="urn:drawing" xmlns:p="urn:picture"><w:body>{break_text}
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>貸出手順</w:t></w:r></w:p>
          <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>確認</w:t></w:r>
            <w:hyperlink r:id="url"><w:r><w:t>参照先</w:t></w:r></w:hyperlink>
            <w:hyperlink r:id="bad"><w:r><w:t>無効なリンク</w:t></w:r></w:hyperlink></w:p>
          <w:p><w:r><w:drawing><p:inline><a:graphic><a:graphicData>
            <p:pic><p:blipFill><a:blip r:embed="img"/></p:blipFill></p:pic>
            <p:pic><p:blipFill><a:blip r:embed="remote"/></p:blipFill></p:pic>
          </a:graphicData></a:graphic></p:inline></w:drawing></w:r></w:p>
          <w:tbl>
            <w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>
              <w:p><w:r><w:t>品目 &amp; 台数</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/><w:shd w:fill="00AAFF"/></w:tcPr>
              <w:p><w:r><w:t>青</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>5</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr></w:tc>
              <w:tc><w:p><w:r><w:t>6</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl></w:body></w:document>''')
        archive.writestr('word/_rels/document.xml.rels', '''<Relationships>
            <Relationship Id="img" Type="office/image" Target="media/pic.png"/>
            <Relationship Id="remote" Type="office/image" Target="https://example.invalid/pic.png" TargetMode="External"/>
            <Relationship Id="url" Type="office/hyperlink" Target="https://example.invalid/stock" TargetMode="External"/>
            <Relationship Id="bad" Type="office/hyperlink" Target="javascript:disabled" TargetMode="External"/>
            </Relationships>''')
        archive.writestr('word/media/pic.png', photo().getvalue())
    return buf.getvalue()


def pptx(multiple=True):
    prs = Presentation()
    if multiple:
        prs.slides.add_slide(prs.slide_layouts[5]).shapes.title.text = '最初のスライド'
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = '集計'
    box = slide.shapes.add_textbox(Inches(1), Inches(2), Inches(3), Inches(1))
    run = box.text_frame.paragraphs[0].add_run()
    run.text = '台帳'
    run.hyperlink.address = 'https://example.invalid/ledger'
    slide.shapes.add_picture(photo(), Inches(1), Inches(3))
    shape = slide.shapes.add_shape(MSO_SHAPE.SMILEY_FACE, Inches(3), Inches(3), Inches(1), Inches(1))
    shape.click_action.hyperlink.address = 'https://example.invalid/face'
    table = slide.shapes.add_table(2, 2, Inches(1), Inches(5), Inches(5), Inches(1)).table
    table.cell(0, 0).merge(table.cell(0, 1))
    table.cell(0, 0).text = '備品'
    table.cell(1, 0).text = '在庫'
    table.cell(1, 1).text = '7'
    output = io.BytesIO()
    prs.save(output)
    return output.getvalue()


def xlsx():
    book = Workbook()
    book.active['A1'] = '単独シート'
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


class OfficeTests(unittest.TestCase):
    def test_word_pages_styles_hyperlinks_merge_and_images(self):
        raw = docx()
        names, _ = convert_bytes(raw, 'test.docx', 'sheets')
        self.assertEqual(len(names), 2)
        extra = {}
        body, _ = convert_bytes(raw, 'test.docx', sheets=names[1:], extra=extra)
        self.assertNotIn('先頭ページ', body)
        self.assertIn('## 貸出手順', body)
        self.assertIn('**確認**', body)
        self.assertIn('[参照先](https://example.invalid/stock)', body)
        self.assertIn('品目 &amp; 台数', body)
        self.assertIn('colspan="2"', body)
        self.assertIn('rowspan="2"', body)
        self.assertEqual(len(extra['assets']), 1)
        self.assertNotIn('javascript:', body)
        self.assertNotIn('example.invalid/pic.png', body)

    def test_word_floating_shapes_keep_relative_positions(self):
        def drawing(x, kind):
            return f"""<w:r><w:drawing><wp:anchor>
              <wp:positionH relativeFrom="margin"><wp:posOffset>{x*9525}</wp:posOffset></wp:positionH>
              <wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>
              <a:graphic><a:graphicData><wps:wsp>
                <wps:spPr><a:xfrm><a:ext cx="952500" cy="762000"/></a:xfrm>
                <a:prstGeom prst="{kind}"/><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill>
                </wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>"""

        stream = io.BytesIO()
        with ZipFile(stream, 'w') as book:
            shapes = drawing(0, 'smileyFace') + drawing(108, 'rightArrow') + drawing(216, 'cloud')
            book.writestr('word/document.xml', f"""<w:document xmlns:w="urn:word" xmlns:a="urn:art"
                          xmlns:wp="urn:wp" xmlns:wps="urn:wps"><w:body><w:p>{shapes}</w:p>
                          </w:body></w:document>""")
        extra = {}
        body, _ = convert_bytes(stream.getvalue(), 'test.docx', extra=extra)
        self.assertEqual(body.count('![図 '), 1)
        self.assertGreater(next(iter(extra['excelWidths'].values())), 300)

    def test_slides_keep_order_links_shapes_and_table(self):
        raw = pptx()
        names, _ = convert_bytes(raw, 'test.pptx', 'sheets')
        self.assertEqual(names, ['スライド 1　最初のスライド', 'スライド 2　集計'])
        extra = {}
        body, _ = convert_bytes(raw, 'test.pptx', sheets=names[1:], extra=extra)
        self.assertNotIn('最初のスライド', body)
        self.assertIn('## 集計', body)
        self.assertIn('[台帳](https://example.invalid/ledger)', body)
        self.assertIn('](https://example.invalid/face)', body)
        self.assertIn('colspan="2"', body)
        self.assertEqual(len(extra['assets']), 2)
        self.assertEqual(set(extra['excelWidths']), set(extra['assets']))
        for invalid in [[], [None], 'スライド 1', ['存在しない']]:
            with self.assertRaises(ValueError):
                convert_bytes(raw, 'test.pptx', sheets=invalid)

    def test_single_item_converts_without_picker(self):
        for name, data, text in [('test.docx', docx(False), '貸出手順'), ('test.pptx', pptx(False), '集計'),
                                 ('test.xlsx', xlsx(), '単独シート')]:
            with self.subTest(name=name):
                result = convert_request({'mode': 'choose', 'name': name,
                                          'data': base64.b64encode(data).decode()})
                self.assertNotIn('sheetNames', result)
                self.assertIn(text, result['text'])
