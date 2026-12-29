"""DrawingMLの表示座標を親グループから変換し、重なり順にPNGへ合成する。"""
import colorsys
import io
import math
import os
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

from .excel_geometry import outline
from .excel_layout import EMU, bounds, dimensions, route
COLORS = dict(dk1='000000', lt1='FFFFFF', dk2='44546A', lt2='E7E6E6',
              accent1='4472C4', accent2='ED7D31', accent3='A5A5A5',
              accent4='FFC000', accent5='5B9BD5', accent6='70AD47')


def palette(theme):
    colors = COLORS.copy()
    if theme is not None:
        for item in theme.findall('.//{*}clrScheme/*'):
            if len(item):
                colors[item.tag.split('}')[-1]] = item[0].get('lastClr') or item[0].get('val')
    for alias, key in [('bg1', 'lt1'), ('bg2', 'lt2'), ('tx1', 'dk1'), ('tx2', 'dk2')]:
        colors[alias] = colors[key]
    return colors


def _shade(channel, factor, tint):
    # DrawingML の shade / tint は線形RGB上で計算する。
    v = channel/255
    light = v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4
    light = 1-(1-light)*factor if tint else light*factor
    return 255*(12.92*light if light <= .0031308 else 1.055*light**(1/2.4)-.055)


def color(node, colors, default=None):
    if node is None:
        return default
    if node.get('idx') == '0' and node.tag.endswith(('}fillRef', '}lnRef')):
        return default
    if node.find('{*}noFill') is not None:
        return None
    fill = node.find('{*}solidFill')
    for c in fill if fill is not None else node:
        kind = c.tag.split('}')[-1]
        if kind not in ('srgbClr', 'schemeClr', 'sysClr'):
            continue
        value = c.get('lastClr') or c.get('val')
        if kind == 'schemeClr':
            value = colors.get(value)
        if not value or len(value) != 6:
            return default
        rgb = list(bytes.fromhex(value))
        alpha = 255
        for mod in c:
            v = int(mod.get('val', '0')) / 100000
            key = mod.tag.split('}')[-1]
            if key in ('lumMod', 'lumOff'):
                h, l, s = colorsys.rgb_to_hls(*(i/255 for i in rgb))
                l = l*v if key == 'lumMod' else l+v
                rgb = [i*255 for i in colorsys.hls_to_rgb(h, max(0, min(1, l)), s)]
            elif key in ('shade', 'tint'):
                rgb = [_shade(i, max(0, min(1, v)), key == 'tint') for i in rgb]
            elif key == 'alpha':
                alpha = 255 * v
        return tuple(max(0, min(255, round(i))) for i in [*rgb, alpha])
    return default


@lru_cache(maxsize=80)
def font(size, bold, family=None):
    root = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
    preferred = [('meiryob.ttc' if bold else 'meiryo.ttc', 2 if family == 'Meiryo UI' else 0)] if family in (
        'Meiryo UI', 'Meiryo', 'メイリオ') else []
    for face, index in preferred + [('BIZ-UDGothicB.ttc' if bold else 'BIZ-UDGothicR.ttc', 1),
                        ('meiryob.ttc' if bold else 'meiryo.ttc', 0), ('msgothic.ttc', 0)]:
        try:
            return ImageFont.truetype(str(root / face), size, index=index)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def label(draw, body, box, scale, colors, ink):
    left, top, right, bottom = box
    props = body.find('{*}bodyPr')
    margins = [float(props.get(k+'Ins', v) if props is not None else v)*scale/EMU
               for k, v in zip('ltrb', (91440, 45720, 91440, 45720))]
    left, top, right, bottom = left+margins[0], top+margins[1], right-margins[2], bottom-margins[3]
    lines = []
    for p in body.findall('{*}p'):
        align = p.find('{*}pPr')
        align = align.get('algn', 'l') if align is not None else 'l'
        runs, width, height = [], 0, 0
        for r in p:
            if r.tag.endswith('}br'):
                lines.append((runs, width, height, align))
                runs, width, height = [], 0, 0
            text = r.findtext('{*}t')
            if not text:
                continue
            style = r.find('{*}rPr')
            if style is None:
                style = p.find('{*}pPr/{*}defRPr')
            attrs = style.attrib if style is not None else {}
            size = min(300, max(5, round(int(attrs.get('sz', 1100))*scale/75)))
            typeface = style.find('{*}ea') if style is not None else None
            if typeface is None and style is not None:
                typeface = style.find('{*}latin')
            family = typeface.get('typeface') if typeface is not None else None
            face = font(size, attrs.get('b') in ('1', 'true'), family)
            fill = color(style, colors, ink)
            # 英数字を含む短いラベルはランごとに配置し、長い行だけ折り返す。
            for part in (text,) if face.getlength(text) <= (right-left)*1.06 else text:
                length = face.getlength(part)
                if runs and width+length > (right-left)*1.06:
                    lines.append((runs, width, height, align))
                    runs, width, height = [], 0, 0
                runs.append((part, face, fill, length))
                height = max(height, size*(1.55 if family == 'Meiryo UI' else 1.18))
                width += length
        lines.append((runs, width, height, align))
    anchor = props.get('anchor', 't') if props is not None else 't'
    y = top + (bottom-top-sum(line[2] for line in lines))*{'ctr': .5, 'b': 1}.get(anchor, 0)
    for runs, width, height, align in lines:
        x = left + (right-left-width)*{'ctr': .5, 'r': 1}.get(align, 0)
        for text, face, fill, length in runs:
            draw.text((x, y+height/2), text, fill=fill, font=face, anchor='lm')
            x += length
        y += height


def connector(draw, points, line, stroke, weight):
    if not stroke:
        return
    dash = line.find('{*}prstDash') if line is not None else None
    style = dash.get('val') if dash is not None else None
    if style in ('dot', 'sysDot', 'dash', 'sysDash'):
        step = weight*(4 if style in ('dot','dash') else 2)
        length = step*(.25 if style == 'dot' else .65)
        for (x,y),(u,v) in zip(points,points[1:]):
            span = math.hypot(u-x,v-y)
            if not span:
                continue
            for start in range(0, math.ceil(span), step):
                draw.line([(x+(u-x)*t/span, y+(v-y)*t/span) for t in (start,min(span,start+length))],
                          fill=stroke, width=weight)
    else:
        draw.line(points, fill=stroke, width=weight, joint='curve')
    for name, end, prev in [('headEnd', points[0], points[1]), ('tailEnd', points[-1], points[-2])]:
        tip = line.find('{*}'+name) if line is not None else None
        if tip is None or tip.get('type') == 'none':
            continue
        angle = math.atan2(prev[1]-end[1], prev[0]-end[0])
        wings = [(end[0]+weight*3.5*math.cos(a), end[1]+weight*3.5*math.sin(a))
                 for a in (angle-.48, angle+.48)]
        if tip.get('type') == 'arrow':
            draw.line([wings[0], end, wings[1]], fill=stroke, width=weight)
        else:
            draw.polygon([*wings, end], fill=stroke)


def _paint(layer, paths, left, top, solid, stroke, weight, line):
    # 小さい図形の曲線・細線は大きく描いてから縮小する。
    scale = 3 if layer.width*layer.height <= 300000 else 1
    size = layer.width*scale, layer.height*scale
    target = Image.new('RGBA', size) if scale > 1 else layer
    draw = ImageDraw.Draw(target)
    strokes = []
    for mode, border, parts in paths:
        lines = [[(round((left+x)*scale), round((top+y)*scale)) for x, y in points]
                 for points in parts if len(points) >= 2]
        if solid and mode != 'none':
            level = {'darkenLess': .8, 'darken': .6, 'lighten': .6, 'lightenLess': .8}.get(mode, 1)
            base = 255 if mode.startswith('lighten') else 0
            fill = tuple(round(base+(v-base)*level) for v in solid[:3]) + (solid[3],)
            if len(lines) == 1:
                draw.polygon(lines[0], fill=fill)
            elif lines:
                # ドーナツや枠は内周をくり抜き、背面の画像を残す。
                mask = Image.new('L', size)
                for points in lines:
                    part = Image.new('L', size)
                    ImageDraw.Draw(part).polygon(points, fill=255)
                    mask = ImageChops.difference(mask, part)
                target.paste(fill, (0, 0, *size), mask)
        if stroke and border:
            strokes.extend(lines)
    # 雲形の連続した丸など、後から描く塗りで輪郭が消えないようにする。
    for points in strokes:
        connector(draw, points, line, stroke, weight*scale)
    if scale > 1:
        layer.paste(target.resize(layer.size, Image.Resampling.LANCZOS))


def render(group, children, picture, colors, cells, grid, fills):
    """シート座標で1つの連結図を描く。セルを最背面に置き、図形の重なり順を保つ。"""
    x0, y0, x1, y1 = bounds(group)
    scale = min(1.5, 2400*EMU/max(x1-x0, y1-y0, 1))
    unit = scale/EMU
    sheet_x, sheet_y = x0, y0
    translucent = {}
    layers = []
    pixels = 0

    def visit(node, cx, cy, sx, sy, depth, outer=None, parent=(0, False, False)):
        nonlocal pixels
        if depth > 20 or len(layers) >= 500:
            raise ValueError('Excelの図形グループが複雑すぎます。')
        size = dimensions(node)
        if not size and not outer:
            return
        xf, ew, eh = size or (node, 0, 0)
        if outer:
            ew, eh = outer
        width, height = round(ew*sx), round(eh*sy)
        if min(width, height) < 0 or max(width, height, abs(cx), abs(cy)) > 6000:
            raise ValueError('Excelの図形の表示範囲が大きすぎます。')
        angle, mirror_x, mirror_y = parent
        local = int(xf.get('rot', '0'))/60000
        rotation = angle + (-local if mirror_x != mirror_y else local)
        flip_x = mirror_x ^ (xf.get('flipH') in ('1', 'true'))
        flip_y = mirror_y ^ (xf.get('flipV') in ('1', 'true'))

        def place(x, y):
            a = math.radians(rotation)
            x = -x if flip_x else x
            y = -y if flip_y else y
            return cx+x*math.cos(a)-y*math.sin(a), cy+x*math.sin(a)+y*math.cos(a)

        if node.tag.endswith('}grpSp'):
            off, ext = xf.find('{*}chOff'), xf.find('{*}chExt')
            if off is None or ext is None:
                return
            dx, dy = width/(int(ext.get('cx')) or 1), height/(int(ext.get('cy')) or 1)
            for child in children(node):
                child_size = dimensions(child)
                if not child_size:
                    continue
                tx, cw, ch = child_size
                pos = tx.find('{*}off')
                if pos is None:
                    continue
                x = (int(pos.get('x'))+cw/2-int(off.get('x')))*dx-width/2
                y = (int(pos.get('y'))+ch/2-int(off.get('y')))*dy-height/2
                visit(child, *place(x, y), dx, dy, depth+1, parent=(rotation, flip_x, flip_y))
            return

        geom = node.find('{*}spPr/{*}prstGeom')
        kind = geom.get('prst') if geom is not None else 'rect'
        props = node.find('{*}spPr')
        line = node.find('{*}spPr/{*}ln')
        solid = color(props, colors, color(node.find('{*}style/{*}fillRef'), colors))
        stroke = color(line, colors, color(node.find('{*}style/{*}lnRef'), colors,
                                            (0, 0, 0, 255) if line is not None else None))
        weight = max(1, min(64, round((int(line.get('w', 12700)) if line is not None else 12700)*scale/EMU)))
        if node.tag.endswith('}cxnSp') or kind == 'line':
            if kind.startswith('curvedConnector'):
                _, curves = outline(kind, geom, width, height)
                path = [place(x-width/2, y-height/2) for x, y in curves[0][2][0]]
            else:
                path = [place((x-.5)*width, (y-.5)*height) for x, y in route(node)]
            if stroke:
                layers.append((None, path, (stroke, weight, line)))
            return
        is_photo = node.tag.endswith('}pic')
        left = top = weight*4
        if not is_photo:
            text_box, paths = outline(kind, geom, width, height)
            # 突き出す先端や引出線にも領域を確保。回転・反転の中心は元の矩形の中心。
            for _, _, parts in paths:
                for points in parts:
                    for x, y in points:
                        left = max(left, math.ceil(max(-x, x-width))+weight*2)
                        top = max(top, math.ceil(max(-y, y-height))+weight*2)
        area = (width+2*left)*(height+2*top)
        pixels += area
        if pixels > 16000000 or area > 5000000 or max(width+2*left, height+2*top) > 8192:
            raise ValueError('Excelの図形が大きすぎます。')
        layer = Image.new('RGBA', (width+2*left, height+2*top))
        if is_photo:
            photo = picture(node)
            if photo is None or not width or not height:
                return
            layer.alpha_composite(photo.resize((width,height), Image.Resampling.LANCZOS), (left,top))
        else:
            _paint(layer, paths, left, top, solid, stroke, weight, line)
        if flip_x:
            layer = layer.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if flip_y:
            layer = layer.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        if not is_photo and (body := node.find('{*}txBody')) is not None:
            l, t, r, b = text_box
            if flip_x:
                l, r = width-r, width-l
            if flip_y:
                t, b = height-b, height-t
            box = left+l, top+t, left+r, top+b
            ink = color(node.find('{*}style/{*}fontRef'), colors, 'black')
            # 縮小されたグループではアイコンと同じ比率で文字と余白も縮める。
            text_scale = min(scale, sx*EMU, sy*EMU) if depth else scale
            label(ImageDraw.Draw(layer), body, box, text_scale, colors, ink)
        if rotation:
            layer = layer.rotate(-rotation, expand=True, resample=Image.Resampling.BICUBIC)
        x, y = round(cx-layer.width/2), round(cy-layer.height/2)
        if (left > weight*4 or top > weight*4 or kind == 'arc') and (area := layer.getbbox()):
            # 非対称の吹き出しや円弧を回転するために確保した余白だけを除く。
            x, y = x+area[0], y+area[1]
            layer = layer.crop(area)
        if not is_photo and solid and 0 < solid[3] < 255:
            translucent[len(layers)] = solid[3]
        layers.append((layer, x, y))

    def cell_color(value, fallback):
        if value in colors:
            return '#'+colors[value]
        return value or fallback

    for cell, (left, top, right, bottom) in cells:
        fg, bg, align = cell.style or (None, None, None)
        face = font(min(128, max(6,round(cell.size*scale*4/3))), cell.bold)
        w, h = round((right-left)*unit), round((bottom-top)*unit)
        width = max(w, math.ceil(face.getlength(cell.text))+6)
        pixels += width*h
        if w <= 0 or h <= 0 or max(width, h) > 8192 or pixels > 8000000:
            raise ValueError('図のセル範囲が大きすぎます。')
        layer = Image.new('RGBA', (width,h))
        draw = ImageDraw.Draw(layer)
        if cell.shaded:
            draw.rectangle((0,0,w-1,h-1), fill=cell_color(bg, '#eeeeee'))
        anchor, x = {'center': ('mm',w/2), 'right': ('rm',w-3)}.get(align, ('lm',3))
        draw.text((x,h/2), cell.text, fill=cell_color(fg,'black'), font=face, anchor=anchor)
        layers.append((layer, round((left-x0)*unit), round((top-y0)*unit)))
    for item in group:
        visit(item.node, (item.x-x0)*unit, (item.y-y0)*unit, unit, unit, 0, (item.w,item.h))
    if not layers:
        return None
    points = [p for layer,x,y in layers for p in (x if layer is None else [(x,y),(x+layer.width,y+layer.height)])]
    margin = max([4]+[style[1]*4 for layer,_,style in layers if layer is None])
    x0, y0 = (math.floor(min(axis))-margin for axis in zip(*points))
    x1, y1 = (math.ceil(max(axis))+margin for axis in zip(*points))
    if max(x1-x0, y1-y0) > 8192 or (x1-x0)*(y1-y0) > 8000000:
        raise ValueError('Excelの図形の表示範囲が大きすぎます。')
    # エディターの最小幅で縦の矢印が極端に拡大されないよう左右に余白を足す。
    padding = max(0, math.ceil((48*scale-(x1-x0))/2))
    x0 -= padding
    x1 += padding
    canvas = Image.new('RGBA', (x1-x0, y1-y0))
    # 半透明の図形だけ、背後の写真・図形・シート色を含む表示色で固定する。
    # 写真の透明部分と図形の外側にはシートの背景を描かない。
    if translucent:
        mask = Image.new('L', canvas.size)
        for index, opacity in translucent.items():
            layer, x, y = layers[index]
            alpha = layer.getchannel('A').point(lambda a: 255 if a >= opacity/2 else 0)
            mask.paste(alpha, (x-x0, y-y0), alpha)
        background = Image.new('RGB', canvas.size, 'white')
        draw = ImageDraw.Draw(background)
        for (r, c), value in (fills or {}).items():
            left = round((grid.x(c-1)-sheet_x)*unit)-x0
            top = round((grid.y(r-1)-sheet_y)*unit)-y0
            if left >= canvas.width or top >= canvas.height:
                continue
            right = round((grid.x(c)-sheet_x)*unit)-x0
            bottom = round((grid.y(r)-sheet_y)*unit)-y0
            if right > max(0, left) and bottom > max(0, top):
                draw.rectangle((left, top, right-1, bottom-1), fill=cell_color(value, 'white'))
        canvas.paste(background, (0, 0), mask)
    for layer,x,y in layers:
        if layer is None:
            connector(ImageDraw.Draw(canvas), [(a-x0,b-y0) for a,b in x], y[2], y[0], y[1])
        else:
            canvas.alpha_composite(layer, (x-x0,y-y0))
    if not canvas.getbbox():
        return None
    output = io.BytesIO()
    canvas.save(output, 'PNG')
    return output.getvalue(), round(canvas.width/scale)
