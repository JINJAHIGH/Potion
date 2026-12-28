"""DrawingMLの表示座標を親グループから変換し、重なり順にPNGへ合成する。"""
import io
import math
import os
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from .excel_layout import ARROWS, EMU, bounds, dimensions, route, transform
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
            if key in ('shade', 'lumMod'):
                rgb = [i * v for i in rgb]
            elif key == 'lumOff':
                rgb = [i + 255 * v for i in rgb]
            elif key == 'alpha':
                alpha = 255 * v
        return tuple(max(0, min(255, round(i))) for i in [*rgb, alpha])
    return default


@lru_cache(maxsize=80)
def font(size, bold):
    root = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
    for face, index in [('BIZ-UDGothicB.ttc' if bold else 'BIZ-UDGothicR.ttc', 1),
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
            face = font(size, attrs.get('b') in ('1', 'true'))
            fill = color(style, colors, ink)
            # 英数字を含む短いラベルはランごとに配置し、長い行だけ折り返す。
            for part in (text,) if face.getlength(text) <= right-left else text:
                length = face.getlength(part)
                if runs and width+length > (right-left)*1.04:
                    lines.append((runs, width, height, align))
                    runs, width, height = [], 0, 0
                runs.append((part, face, fill, length))
                height = max(height, size*1.18)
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


def render(group, children, picture, colors, cells, grid, fills):
    """シート座標で1つの連結図を描く。セルを最背面に置き、図形の重なり順を保つ。"""
    x0, y0, x1, y1 = bounds(group)
    scale = min(1.5, 2400*EMU/max(x1-x0, y1-y0, 1))
    unit = scale/EMU
    sheet_x, sheet_y = x0, y0
    translucent = set()
    layers = []
    pixels = 0

    def visit(node, cx, cy, sx, sy, depth, outer=None):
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
        rotation = -int(xf.get('rot', '0'))/60000
        flip_x, flip_y = (xf.get(k) in ('1', 'true') for k in ('flipH', 'flipV'))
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
                visit(child, cx+x, cy+y, dx, dy, depth+1)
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
            path = transform(node, cx, cy, width, height, route(node))
            if stroke:
                layers.append((None, path, (stroke, weight, line)))
            return
        pad = weight*4
        left, top, right, bottom = pad, pad, width+pad, height+pad
        box = (left, top, right, bottom)
        pixels += (width+2*pad)*(height+2*pad)
        if pixels > 16000000 or (width+2*pad)*(height+2*pad) > 5000000:
            raise ValueError('Excelの図形が大きすぎます。')
        layer = Image.new('RGBA', (width+2*pad, height+2*pad))
        draw = ImageDraw.Draw(layer)
        if node.tag.endswith('}pic'):
            photo = picture(node)
            if photo is None or not width or not height:
                return
            layer.alpha_composite(photo.resize((width,height), Image.Resampling.LANCZOS), (left,top))
        else:
            if kind == 'borderCallout1':
                values = [int(g.get('fmla').split()[-1])/100000 for g in geom.findall('.//{*}gd')
                          if g.get('fmla','').startswith('val ')]
                if len(values) >= 4 and stroke:
                    points = [(cx-width/2+width*x, cy-height/2+height*y)
                              for y,x in (values[:2], values[2:4])]
                    layers.append((None, points, (stroke, weight, None)))
            options = dict(fill=solid, outline=stroke, width=weight)
            if kind == 'ellipse':
                draw.ellipse(box, **options)
            elif kind == 'roundRect':
                draw.rounded_rectangle(box, min(width,height)/6, **options)
            elif kind in ARROWS:
                points = [(.25,0),(.75,0),(.75,.55),(1,.55),(.5,1),(0,.55),(.25,.55)]
                if kind in ('upDownArrow','leftRightArrow'):
                    points = [(.5,0),(1,.3),(.75,.3),(.75,.7),(1,.7),(.5,1),(0,.7),(.25,.7),(.25,.3),(0,.3)]
                if kind in ('upArrow','leftArrow'):
                    points = [(x,1-y) for x,y in points]
                if kind in ('leftArrow','rightArrow','leftRightArrow'):
                    points = [(y,x) for x,y in points]
                draw.polygon([(left+width*x, top+height*y) for x,y in points], **options)
            elif solid or stroke:
                dash = node.find('{*}spPr/{*}ln/{*}prstDash')
                if stroke and dash is not None and dash.get('val') != 'solid':
                    if solid:
                        draw.rectangle(box, fill=solid)
                    connector(draw, [(left,top),(right,top),(right,bottom),(left,bottom),(left,top)],
                              line, stroke, weight)
                else:
                    draw.rectangle(box, **options)
            body = node.find('{*}txBody')
            if body is not None:
                label(draw, body, box, scale, colors, color(node.find('{*}style/{*}fontRef'), colors, 'black'))
        if flip_x:
            layer = layer.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if flip_y:
            layer = layer.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        if rotation:
            layer = layer.rotate(rotation, expand=True, resample=Image.Resampling.BICUBIC)
        if not node.tag.endswith('}pic') and solid and 0 < solid[3] < 255:
            translucent.add(len(layers))
        layers.append((layer, round(cx-layer.width/2), round(cy-layer.height/2)))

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
        for index in translucent:
            layer, x, y = layers[index]
            alpha = layer.getchannel('A').point(lambda a: 255 if a else 0)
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
