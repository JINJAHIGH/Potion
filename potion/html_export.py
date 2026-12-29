"""Markdownで表せないブロックを、外部読込みのないHTMLへ変換する。"""
import html
import re
from .storage import image_info
from .table_format import cell_style, table_html
from .toc import headings, toc_html


def escape(value):
    return html.escape(str(value or ''), quote=True)


def render_html(node, assets, outline=None):
    if outline is None: outline = headings(node)
    kind, attrs = node['type'], node.get('attrs', {})
    children = node.get('content', [])
    body = ''.join(render_html(child, assets, outline) for child in children)
    if kind == 'detailsSummary' and attrs.get('level'):
        level = attrs['level']
        anchor = outline.get(id(node), ('', None))[0]
        return f'<summary><h{level} style="display:inline" id="{anchor}">{body}</h{level}></summary>'
    if kind in {'callout', 'equation', 'bookmark', 'breadcrumb', 'attachment', 'pdf'}:
        from .blocks import block_html
        return block_html(kind, attrs, body)
    if kind == 'tableOfContents': return toc_html(outline)
    if kind == 'pageTitle':
        return f'<h1 id="potion-heading-0">{body}</h1>'
    if kind == 'heading':
        anchor = outline.get(id(node), ('', None))[0]
        level = max(1, min(6, int(attrs.get('level', 1))))
        return f'<h{level} id="{anchor}">{body}</h{level}>'
    if kind == 'text':
        body = escape(node.get('text', ''))
        for mark in node.get('marks', []):
            tag = {'bold':'strong', 'italic':'em', 'underline':'u', 'strike':'del', 'code':'code'}.get(mark['type'])
            if tag:
                body = f'<{tag}>{body}</{tag}>'
            elif mark['type']=='textColor':
                color=mark.get('attrs',{}).get('color','')
                if re.fullmatch(r'#[0-9a-fA-F]{6}',color):body=f'<span style="color:{color}">{body}</span>'
            elif mark['type']=='highlight':
                color=next((m.get('attrs',{}).get('color','') for m in node.get('marks',[]) if m['type']=='textColor'),'#29231b')
                if not re.fullmatch(r'#[0-9a-fA-F]{6}',color):color='#29231b'
                background = mark.get('attrs', {}).get('color', '#fff2a8')
                if not re.fullmatch(r'#[0-9a-fA-F]{6}', background): background = '#fff2a8'
                body=f'<mark style="background-color:{background};color:{color}">{body}</mark>'
            elif mark['type'] == 'link':
                href = mark.get('attrs', {}).get('href', '')
                if re.match(r'^(https?://|mailto:|#potion-heading-\d{1,5}\Z)', href, re.I):
                    body = f'<a href="{escape(href)}">{body}</a>'
        return body
    if kind=='columns':return '<div style="display:flex;gap:24px">'+body+'</div>'
    if kind=='column':return f'<div style="flex:{int(attrs.get("weight",1000))};min-width:0">{body}</div>'
    if kind == 'image':
        source = assets.get(attrs.get('src'), attrs.get('src', ''))
        if attrs.get('reference'):source=attrs['reference']
        else:image_info(source)
        width = max(48, min(4096, int(attrs.get('width') or 600)))
        align=attrs.get('align','center');style='display:block;margin-left:'+('0' if align=='left' else 'auto')+';margin-right:'+('0' if align=='right' else 'auto')
        image = f'<img style="{style}" src="{escape(source)}" width="{width}" alt="{escape(attrs.get("alt"))}">'
        return f'<figure>{image}<figcaption>{escape(attrs["alt"])}</figcaption></figure>' if attrs.get('alt') else image
    if kind == 'codeBlock':
        code = ''.join(child.get('text', '') for child in children)
        lang = re.sub(r'[^\w+-]', '', attrs.get('language') or 'text')
        style = 'white-space:pre-wrap;overflow-wrap:anywhere' if attrs.get('wrap') else 'white-space:pre;overflow:auto'
        if attrs.get('lines'):
            lines = ''.join(f'<li><code>{escape(line) or "&#8203;"}</code></li>' for line in code.split('\n'))
            return f'<ol class="language-{lang}" style="{style};font-family:monospace">{lines}</ol>'
        return f'<pre style="{style}"><code class="language-{lang}">{escape(code)}</code></pre>'
    if kind == 'rawBlock':
        return '<pre>' + escape(''.join(child.get('text','') for child in children)) + '</pre>'
    if kind == 'details':
        from .blocks import INKS, TONES, palette_color
        style = ''
        if attrs.get('ink', 'default') != 'default' or attrs.get('tone', 'default') != 'default':
            style = f' style="color:{palette_color(INKS, attrs.get("ink","default"))};background:{palette_color(TONES, attrs.get("tone","default"))}"'
        return '<details' + (' open' if attrs.get('open') else '') + style + '>' + body + '</details>'
    if kind == 'tableRow' and attrs.get('height'):
        return f'<tr style="height:{int(attrs["height"])}px">{body}</tr>'
    if kind in {'tableCell','tableHeader'}:
        tag = 'th' if kind == 'tableHeader' else 'td'
        span = ''.join(f' {name}="{int(attrs[name])}"' for name in ('colspan','rowspan') if attrs.get(name,1)>1)
        style = 'border:1px solid #999;padding:6px;vertical-align:top'
        widths = attrs.get('colwidth')
        if widths and sum(widths):
            style += f';width:{sum(widths)}px'
            span += ' colwidth="' + ','.join(str(int(w)) for w in widths) + '"'
        if fmt := cell_style(attrs): style += ';'+fmt
        return f'<{tag}{span} style="{style}">{body}</{tag}>'
    if kind == 'table':
        return table_html(children, body, attrs.get('calculations'))
    if kind == 'orderedList':
        return f'<ol start="{int(attrs.get("start",1))}">{body}</ol>'
    if kind == 'taskItem':
        return '<li><input type="checkbox" disabled'+(' checked' if attrs.get('checked') else '')+'>'+body+'</li>'
    if kind == 'hardBreak': return '<br>'
    if kind == 'horizontalRule': return '<hr>'
    tag = {'paragraph':'p','pageTitle':'h1','heading':'h'+str(max(1,min(6,int(attrs.get('level',1))))),
           'detailsSummary':'summary','detailsContent':'div','bulletList':'ul','taskList':'ul',
           'listItem':'li','tableRow':'tr','blockquote':'blockquote'}.get(kind)
    return f'<{tag}>{body}</{tag}>' if tag else body


def needs_html_table(node):
    if node.get('attrs', {}).get('calculations'): return True
    rows = node.get('content', [])
    widths = {len(row.get('content', [])) for row in rows}
    if len(widths) != 1: return True
    for i, row in enumerate(rows):
        if row.get('attrs', {}).get('height'): return True
        for cell in row.get('content', []):
            attrs, content = cell.get('attrs', {}), cell.get('content', [])
            if attrs.get('colspan',1)>1 or attrs.get('rowspan',1)>1 or attrs.get('colwidth') or cell_style(attrs): return True
            if cell['type'] != ('tableHeader' if i == 0 else 'tableCell'): return True
            if len(content)!=1 or content[0]['type']!='paragraph': return True
    return False
