"""原稿を含まないメモリ上のOOXMLで、図形、切り抜き、参照の範囲を確認する。"""

import io
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from PIL import Image

from potion.excel_drawings import Drawing, read_drawings
from potion.excel_markdown import Cell
from potion.storage import fingerprint, image_info

SHEET = 'xl/worksheets/sheet1.xml'
OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships'
DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006'


def image_bytes(kind='PNG'):
    stream = io.BytesIO()
    Image.new('RGB', (8, 4), 'blue').save(stream, format=kind)
    return stream.getvalue()


def anchor(row, col, objects, kind='twoCellAnchor'):
    return (f'<x:{kind}><x:from><x:col>{col}</x:col><x:row>{row}</x:row></x:from>'
            f'{objects}</x:{kind}>')


def picture(ref='png', crop=''):
    return (f'<x:pic><x:blipFill><a:blip r:embed="{ref}"/>'
            f'<a:srcRect {crop}/></x:blipFill></x:pic>')


def load(anchors, assets, rows=None, fills=None):
    stream = io.BytesIO()
    with ZipFile(stream, 'w') as archive:
        archive.writestr(SHEET, f'<worksheet xmlns:r="{OFFICE}"><drawing r:id="diagram"/></worksheet>')
        archive.writestr('xl/worksheets/_rels/sheet1.xml.rels', f'''
            <Relationships xmlns="{PACKAGE}">
              <Relationship Id="diagram" Type="{OFFICE}/drawing" Target="../drawings/drawing1.xml"/>
            </Relationships>''')
        archive.writestr('xl/drawings/drawing1.xml', f'''
            <x:wsDr xmlns:x="{DRAWING}/spreadsheetDrawing" xmlns:a="{DRAWING}/main"
                    xmlns:r="{OFFICE}">{anchors}</x:wsDr>''')
        archive.writestr('xl/drawings/_rels/drawing1.xml.rels', f'''
            <Relationships xmlns="{PACKAGE}">
              <Relationship Id="png" Type="{OFFICE}/image" Target="../media/photo.png"/>
              <Relationship Id="jpeg" Type="{OFFICE}/image" Target="/xl/media/icon.jpg"/>
              <Relationship Id="url" Type="{OFFICE}/image" TargetMode="External" Target="https://example.invalid/"/>
              <Relationship Id="other" Type="{OFFICE}/image" Target="../unused.png"/>
              <Relationship Id="svg" Type="{OFFICE}/image" Target="../media/vector.svg"/>
            </Relationships>''')
        archive.writestr('xl/media/photo.png', image_bytes())
        archive.writestr('xl/media/icon.jpg', image_bytes('JPEG'))
        archive.writestr('xl/unused.png', image_bytes())
        archive.writestr('xl/media/vector.svg', '<svg/>')
    with ZipFile(stream) as archive:
        return read_drawings(archive, SHEET, assets, rows=rows, fills=fills)


class ExcelDrawingTests(unittest.TestCase):
    def test_connector_collects_nearby_photo_and_isolated_caption(self):
        box = ('<x:sp><x:spPr><a:xfrm><a:ext cx="600075" cy="190500"/></a:xfrm>'
               '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></x:spPr></x:sp>')
        line = ('<x:cxnSp><x:spPr><a:xfrm><a:ext cx="638175" cy="0"/></a:xfrm>'
                '<a:ln><a:tailEnd type="triangle"/></a:ln></x:spPr></x:cxnSp>')
        photo = '<x:ext cx="190500" cy="190500"/>' + picture()
        anchors = (anchor(4, 0, box) + anchor(4, 1, line) + anchor(4, 2, box)
                   + anchor(4, 3, photo, 'oneCellAnchor') + anchor(10, 3, photo, 'oneCellAnchor'))
        rows = [[Cell(r, 1, 'label', 11, False, False, False, False, link)]
                for r, link in [(1, None), (4, None), (6, 'https://example.invalid/')]]
        assets = {}
        drawings = load(anchors, assets, rows)
        self.assertEqual([row[0].row for row in rows], [1, 6])
        self.assertEqual(len(drawings), 2)
        data, (w, h) = image_info(assets[drawings[0].images[0]])
        with Image.open(io.BytesIO(data)) as img:
            self.assertEqual(img.getpixel((0, 0))[3], 0)
            self.assertEqual(img.getpixel((30, h-27)), (255, 0, 0, 255))
            self.assertEqual(img.getpixel((w-30, h-27)), (0, 0, 255, 255))
        self.assertEqual(image_info(assets[drawings[1].images[0]])[0], image_bytes())

    def test_list_below_heading_stays_editable_next_to_image(self):
        rows = [[Cell(r, 1, text, 11, False, False, False, False, None)]
                for r, text in [(3, '■ 受付'), (4, '・申請書を用意')]]
        assets = {}
        pictures = load(anchor(4, 1, '<x:ext cx="190500" cy="190500"/>' + picture(),
                               'oneCellAnchor'), assets, rows)
        self.assertEqual([row[0].row for row in rows], [3, 4])
        self.assertEqual(image_info(assets[pictures[0].images[0]])[0], image_bytes())

    def test_connection_ids_override_distance(self):
        box = ('<x:sp><x:nvSpPr><x:cNvPr id="7"/></x:nvSpPr>'
               '<x:spPr><a:xfrm><a:ext cx="190500" cy="190500"/></a:xfrm>'
               '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></x:spPr></x:sp>')
        line = ('<x:cxnSp><x:nvCxnSpPr><x:cNvCxnSpPr><a:stCxn id="7"/>'
                '<a:endCxn id="8"/></x:cNvCxnSpPr></x:nvCxnSpPr><x:spPr>'
                '<a:xfrm><a:ext cx="638175" cy="0"/></a:xfrm><a:ln/></x:spPr></x:cxnSp>')
        anchors = anchor(0, 0, box) + anchor(0, 2, line) + anchor(0, 5, box.replace('7', '8', 1))
        self.assertEqual(len(load(anchors, {})), 1)

    def test_grouped_shapes_keep_text_runs_newlines_and_position(self):
        assets = {}
        text = '''<x:sp><x:txBody>
            <a:p><a:r><a:t>手</a:t></a:r><a:r><a:t>順</a:t></a:r><a:br/><a:r><a:t>一</a:t></a:r></a:p>
            <a:p><a:r><a:t>二</a:t></a:r></a:p></x:txBody></x:sp>'''
        group = f'<x:grpSp>{text}<x:grpSp>{picture()}</x:grpSp></x:grpSp>'
        drawings = load(anchor(7, 3, group) + anchor(7, 0, picture(), 'oneCellAnchor')
                        + anchor(0, 5, text), assets)
        key = 'potion-asset:' + fingerprint(image_bytes())
        self.assertEqual(drawings, [Drawing(1, 6, ['手順\n一\n二']), Drawing(8, 1, [], [key]),
                                    Drawing(8, 4, ['手順\n一\n二'], [key])])
        self.assertEqual(list(assets), [key])
        self.assertEqual(image_info(assets[key]), (image_bytes(), (8, 4)))

    def test_shape_and_nested_group_are_separate_images(self):
        box = '<a:xfrm><a:off x="0" y="0"/><a:ext cx="952500" cy="381000"/></a:xfrm>'
        group = box.replace('</a:xfrm>', '<a:chOff x="0" y="0"/><a:chExt cx="952500" cy="381000"/></a:xfrm>')
        props = f'<x:grpSpPr>{group}</x:grpSpPr>'
        shape = (f'<x:sp><x:spPr>{box}<a:prstGeom prst="rect"/>'
                 '<a:solidFill><a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr></a:solidFill>'
                 '</x:spPr><x:txBody><a:p><a:r><a:t>確認</a:t></a:r></a:p></x:txBody></x:sp>')
        photo = picture().replace('</x:pic>', f'<x:spPr>{box}</x:spPr></x:pic>')
        nested = f'<x:grpSp>{props}{photo}<x:grpSp>{props}{shape}</x:grpSp></x:grpSp>'
        assets = {}
        result = load(anchor(0, 0, shape) + anchor(1, 1, nested), assets)
        self.assertEqual([(d.texts, len(d.images)) for d in result], [([], 1), ([], 1)])
        self.assertEqual(len(assets), 2)
        data, _ = image_info(assets[result[0].images[0]])
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.getpixel((20, 15)), (255, 127, 127, 255))
            self.assertEqual(image.getpixel((0, 0))[3], 0)
        colored = {}
        single = load(anchor(0, 0, shape), colored, fills={(1, 1): '#00FF00'})
        data, _ = image_info(colored[single[0].images[0]])
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.getpixel((20, 15)), (128, 127, 0, 255))
            self.assertEqual(image.getpixel((140, 15)), (255, 127, 127, 255))
        data, _ = image_info(assets[result[1].images[0]])
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.getpixel((20, 15)), (128, 0, 127, 255))
            self.assertGreater(len(image.getcolors(10000)), 3)

    def test_crop_only_keeps_visible_pixels_and_separates_different_crops(self):
        assets = {}
        drawings = load(anchor(0, 0, picture('jpeg', 'l="25000" t="25%" r="12500" b="25000"'))
                        + anchor(1, 0, picture('jpeg')), assets)
        self.assertEqual(len(assets), 2)
        self.assertEqual([image_info(assets[d.images[0]])[1] for d in drawings], [(5, 2), (8, 4)])
        self.assertTrue(assets[drawings[1].images[0]].startswith('data:image/jpeg;base64,'))

    def test_hidden_external_and_unsupported_content_is_ignored(self):
        hidden = ('<x:grpSp><x:nvGrpSpPr><x:cNvPr hidden="1"/></x:nvGrpSpPr>'
                  + picture() + '</x:grpSp>')
        assets = {}
        objects = hidden + picture('url') + picture('other') + picture('svg') + picture('png', 't="100000"')
        self.assertEqual(load(anchor(0, 0, objects), assets), [])
        self.assertFalse(assets)

    def test_combined_limit_across_sheets_counts_unique_bytes(self):
        assets = {}
        with patch('potion.excel_drawings.MAX_IMAGES_SIZE', len(image_bytes())):
            for _ in range(2):
                load(anchor(0, 0, picture()), assets)
            with self.assertRaisesRegex(ValueError, '合計'):
                load(anchor(0, 0, picture('jpeg')), assets)
        self.assertEqual(len(assets), 1)
