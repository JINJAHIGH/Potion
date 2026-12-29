"""架空の図形配置でExcelの図のまとまりとシート座標を確認する。"""
import unittest
from xml.etree.ElementTree import fromstring

from potion.excel_layout import EMU, Grid, Item, components


def shape(kind, x, y, width, height, guides=(), caption=False, flip=False):
    offsets = ''.join(f'<gd name="adj{i}" fmla="val {v}"/>' for i, v in enumerate(guides, 1))
    text = '<txBody><p><r><t>担当</t></r></p></txBody>' if caption else ''
    node = fromstring(f'<sp xmlns="urn:example"><spPr><xfrm flipH="{int(flip)}"/>'
                      f'<prstGeom prst="{kind}"><avLst>{offsets}</avLst></prstGeom>'
                      f'</spPr>{text}</sp>')
    return Item(node, 1, 1, (x+width/2)*EMU, (y+height/2)*EMU, width*EMU, height*EMU)


class ExcelLayoutTests(unittest.TestCase):
    def test_block_arrow_bridges_aligned_disks_only(self):
        left = shape('flowChartMagneticDisk', 0, 0, 110, 80)
        arrow = shape('rightArrow', 130, 10, 60, 60)
        right = shape('flowChartMagneticDisk', 230, 0, 110, 80)
        unrelated = shape('roundRect', 194, 14, 50, 14)
        self.assertEqual(components([left, arrow, right, unrelated]),
                         [[left, arrow, right], [unrelated]])
        self.assertEqual(components([left, arrow, unrelated]), [[left], [arrow], [unrelated]])

    def test_cloud_tip_and_face_label(self):
        face = shape('smileyFace', 0, 25, 120, 120)
        cloud = shape('cloudCallout', 130, 0, 240, 150, (-50000, 25000))
        tag = shape('roundRect', 0, 165, 120, 32, caption=True)
        nearby = shape('roundRect', 128, 158, 120, 32, caption=True)
        self.assertEqual(components([face, cloud, tag, nearby]), [[face, cloud, tag], [nearby]])

    def test_flipped_callout_uses_adjusted_tip(self):
        a = shape('flowChartMagneticDisk', 0, 80, 80, 60)
        b = shape('flowChartMagneticDisk', 140, 80, 80, 60)
        bubble = shape('wedgeRoundRectCallout', 60, 0, 100, 40, (-70000, 180000), flip=True)
        self.assertEqual(components([a, b, bubble]), [[a], [b, bubble]])

    def test_uniform_column_width_needs_consistent_anchors(self):
        sheet = fromstring('<worksheet><sheetFormatPr defaultColWidth="3"/></worksheet>')

        def anchor(pixels):
            return fromstring('<twoCellAnchor><from><col>2</col></from><to><col>6</col></to>'
                              f'<sp><spPr><xfrm><ext cx="{4*pixels*EMU}" cy="{40*EMU}"/>'
                              '</xfrm></spPr></sp></twoCellAnchor>')

        self.assertEqual(Grid(sheet, [anchor(27)]).x(1), 24*EMU)
        self.assertEqual(Grid(sheet, [anchor(27), anchor(24)]).x(1), 24*EMU)
        grid = Grid(sheet, [anchor(27), anchor(24), anchor(27)])
        self.assertEqual(grid.x(1), 27*EMU)
