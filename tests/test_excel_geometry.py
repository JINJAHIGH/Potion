"""Excelを必要とせずに標準図形の輪郭・調整値・グループ描画を確認する。"""
import io
import math
import unittest
from xml.etree.ElementTree import fromstring

from PIL import Image

from potion.excel_drawings import _shapes
from potion.excel_geometry import outline, presets
from potion.excel_layout import EMU, Item
from potion.excel_shapes import color, palette, render


def image(kind, guides='', xf='', width=120, height=80):
    shape = fromstring(f'''<sp xmlns="urn:test"><spPr>
        <xfrm {xf}><ext cx="{width*EMU}" cy="{height*EMU}"/></xfrm>
        <prstGeom prst="{kind}"><avLst>{guides}</avLst></prstGeom>
        <solidFill><srgbClr val="4472C4"/></solidFill>
        <ln w="19050"><solidFill><srgbClr val="172C51"/></solidFill></ln>
        </spPr></sp>''')
    return render_one(shape, width, height)


def render_one(shape, width, height):
    w, h = width*EMU, height*EMU
    item = Item(shape, 1, 1, w/2, h/2, w, h)
    data, _ = render([item], _shapes, None, palette(None), [], None, None)
    with Image.open(io.BytesIO(data)) as png:
        return png.convert('RGBA')


class GeometryTests(unittest.TestCase):
    def test_all_presets_have_finite_geometry_and_draw(self):
        self.assertEqual(len(presets()), 187)
        for kind in presets():
            with self.subTest(kind=kind):
                for w, h in ((120, 80), (50, 160)):
                    rect, paths = outline(kind, None, w, h)
                    self.assertTrue(all(math.isfinite(n) for n in rect))
                    points = [pt for _, _, lines in paths for line in lines for pt in line]
                    self.assertTrue(points)
                    self.assertTrue(all(math.isfinite(n) for pt in points for n in pt))
                png = image(kind)
                self.assertEqual(png.getpixel((0, 0))[3], 0)
                self.assertIsNotNone(png.getbbox())

    def test_smile_and_frown(self):
        for value in (4653, 0, -4653):
            geom = fromstring(f'<prstGeom><avLst><gd name="adj" fmla="val {value}"/></avLst></prstGeom>')
            _, paths = outline('smileyFace', geom, 180, 120)
            eyes = paths[1][2]
            self.assertEqual(len(eyes), 2)
            mouth = paths[2][2][0]
            delta = mouth[len(mouth)//2][1] - mouth[0][1]
            self.assertEqual(round(delta), round(240*value/100000))
        self.assertNotEqual(image('smileyFace').tobytes(), image('ellipse').tobytes())

    def test_callout_tip_is_visible_outside_box_and_flips(self):
        guides = '<gd name="adj1" fmla="val -95000"/><gd name="adj2" fmla="val 0"/>'
        for mirror in (0, 1):
            png = image('wedgeRoundRectCallout', guides, f'flipH="{mirror}"')
            l, t, r, b = png.getbbox()
            self.assertGreater(r-l, 250)
            x = r-20 if mirror else l+20
            self.assertGreater(png.getpixel((x, (t+b)//2-5))[3], 120)
            self.assertEqual(png.getpixel((x, t+12))[3], 0)
        self.assertGreater(image('cloudCallout').getbbox()[3], image('cloud').getbbox()[3])

    def test_disk_and_hollow_shapes(self):
        disk = image('flowChartMagneticDisk')
        x, y = disk.width//2, disk.height//2
        self.assertEqual(disk.getpixel((x-84, y-55))[3], 0)
        self.assertLess(disk.getpixel((x, y-20))[0], 48)
        self.assertEqual(disk.getpixel((x, y)), (68, 114, 196, 255))
        for kind in ('donut', 'frame'):
            png = image(kind)
            self.assertEqual(png.getpixel((png.width//2, png.height//2))[3], 0)

    def test_rotated_group_moves_and_turns_child(self):
        group = fromstring('''<grpSp xmlns="urn:test"><grpSpPr><xfrm rot="5400000">
            <ext cx="120" cy="80"/><chOff x="0" y="0"/><chExt cx="120" cy="80"/>
            </xfrm></grpSpPr>
            <sp><spPr><xfrm><off x="0" y="0"/><ext cx="40" cy="20"/></xfrm>
            <solidFill><srgbClr val="CC0000"/></solidFill></spPr></sp>
            <sp><spPr><xfrm><off x="80" y="60"/><ext cx="40" cy="20"/></xfrm>
            <solidFill><srgbClr val="0000CC"/></solidFill></spPr></sp></grpSp>''')
        png = render_one(group, 120, 80)
        self.assertGreater(png.height, png.width)
        self.assertEqual(png.getpixel((png.width-25, 25))[:3], (204, 0, 0))
        self.assertEqual(png.getpixel((25, png.height-25))[:3], (0, 0, 204))

    def test_theme_shade_and_luminance(self):
        node = fromstring('<lnRef><schemeClr val="accent1"><shade val="15000"/></schemeClr></lnRef>')
        self.assertEqual(color(node, palette(None)), (23, 44, 81, 255))
        node = fromstring('<fillRef><schemeClr val="accent2"><lumMod val="75000"/></schemeClr></fillRef>')
        self.assertEqual(color(node, palette(None)), (197, 90, 17, 255))
