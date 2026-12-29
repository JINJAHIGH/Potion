"""追加ブロックの保存検査と、スクリプトを含まない書き出し。"""
import base64
import re
from html import escape
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

INKS = {'default': 'inherit', 'gray': '#787774', 'brown': '#9f6b53', 'orange': '#d9730d',
        'yellow': '#b58b00', 'green': '#0f7b6c', 'blue': '#0b6e99', 'purple': '#7952dc',
        'pink': '#ad1a72', 'red': '#d44c47'}
TONES = {'default': 'transparent', 'brown': '#f5e6db', 'orange': '#fae4cc', 'pink': '#f5e0e9', 'gray': '#f1f1ef', 'blue': '#e7f3f8', 'yellow': '#fbf3db',
         'green': '#edf3ec', 'red': '#fdebec', 'purple': '#f6f3f9'}
LIMITS = {'callout': {'icon': 48, 'tone': 10}, 'equation': {'formula': 4096, 'mathml': 131072},
          'bookmark': {'url': 4096, 'title': 300, 'description': 800, 'caption': 500},
          'attachment': {'filename': 255, 'caption': 500, 'data': 11184812}}
LIMITS['pdf'] = LIMITS['attachment']


def palette_color(palette, value):
    if isinstance(value, str) and re.fullmatch(r'#[a-fA-F0-9]{6}', value):
        return value
    return palette.get(value) if isinstance(value, str) else None


def validate_block(node):
    kind = node['type']
    a = node.get('attrs', {})
    if kind in ('details', 'callout'):
        for key, palette in [('ink', INKS), ('tone', TONES)]:
            color = a.get(key, 'default')
            if palette_color(palette, color) is None:
                raise ValueError('ブロックの色が不正です。')
    if kind == 'detailsSummary' and a.get('level') not in (None, 1, 2, 3):
        raise ValueError('トグル見出しの段階が不正です。')
    if kind not in LIMITS and kind != 'breadcrumb':
        return
    if kind != 'callout' and node.get('content'):
        raise ValueError('ブロックの内容が不正です。')
    for name, limit in LIMITS.get(kind, {}).items():
        if not isinstance(a.get(name), str) or len(a[name]) > limit:
            raise ValueError('ブロックの設定またはサイズを確認してください。')
    if kind == 'equation' and (not a['formula'].strip() or '$$' in a['formula']):
        raise ValueError('数式は区切り文字なしで入力してください。')
    if kind == 'callout' and not node.get('content'):
        raise ValueError('コールアウトの内容を確認してください。')
    if kind == 'bookmark':
        url = urlsplit(a['url'])
        if any(ord(c)<32 for c in a['url']) or url.scheme not in ('http', 'https') or not url.hostname or url.username is not None or re.search(r'[\s\\]', a['url']):
            raise ValueError('ブックマークのURLが不正です。')
    if kind in ('pdf', 'attachment'):
        raw = base64.b64decode(a['data'], validate=True)
        if not a['filename'] or re.search(r'[\\/:*?"<>|\x00-\x1f]', a['filename']) or len(raw) > 8 * 1024**2:
            raise ValueError('添付名を確認し、8MB以下のファイルを指定してください。')
        if kind == 'pdf' and not raw.startswith(b'%PDF-'):
            raise ValueError('PDF形式ではありません。')


def math_html(a):
    # 他の端末から届いた文書のHTMLは信用せず、数式の要素だけを再構築する。
    tags = set('math semantics annotation mrow mi mn mo mtext mspace mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mtable mtr mtd none mprescripts'.split())
    attrs = set('display mathvariant displaystyle scriptlevel stretchy fence separator accent accentunder largeop movablelimits symmetric lspace rspace width height depth linethickness rowspacing columnspacing columnalign rowalign encoding'.split())

    def emit(el, depth):
        tag = el.tag.removeprefix('{http://www.w3.org/1998/Math/MathML}')
        if tag not in tags or depth > 64:
            raise ValueError
        props = ''.join(f' {k}="{escape(v)}"' for k, v in el.items() if k in attrs)
        body = escape(el.text or '') + ''.join(emit(c, depth+1) + escape(c.tail or '') for c in el)
        return f'<{tag}{props}>{body}</{tag}>'

    try:
        if '<!' not in a['mathml']:
            return emit(ET.fromstring(a['mathml']), 0)
    except (ET.ParseError, ValueError):
        pass
    return '<pre>' + escape(a['formula']) + '</pre>'


def export_breadcrumbs(payload):
    from .storage import title_of
    folders = payload.get('folders', [])
    if not isinstance(folders, list) or any(not isinstance(f, str) for f in folders):
        raise ValueError('フォルダのパスが不正です。')
    path = ' / '.join([*folders, title_of(payload['document'])])
    def visit(node):
        if node['type'] == 'breadcrumb':
            return {**node, 'attrs': {'path': path}}
        if node.get('content'):
            return {**node, 'content': [visit(child) for child in node['content']]}
        return node
    return {**payload, 'document': visit(payload['document'])}


def block_html(kind, a, body):
    caption = '<figcaption>' + escape(a['caption']) + '</figcaption>' if a.get('caption') else ''
    picture = escape(a.get('picture', ''))
    if kind == 'callout':
        icon = f'<img width="24" src="{picture}" alt="">' if picture else escape(a['icon'])
        border = 'border:1px solid #ddd;' if a['tone']=='default' else ''
        badge = f'<span>{icon}</span>' if icon else ''
        return f'<aside style="{border}display:flex;gap:14px;padding:14px;border-radius:6px;color:{palette_color(INKS, a.get("ink","default"))};background:{palette_color(TONES, a["tone"])}">{badge}<div style="min-width:0;flex:1">{body}</div></aside>'
    if kind == 'equation':
        return math_html(a)
    if kind == 'breadcrumb':
        return '<nav>' + escape(a.get('path', '')) + '</nav>'
    if kind == 'bookmark':
        url = escape(a['url'])
        cover = f'<img style="float:right;max-height:84px;max-width:32%" src="{picture}" alt="">' if picture else ''
        return f'<figure><a style="display:block;padding:12px;border:1px solid #bbb;border-radius:6px" href="{url}">{cover}<strong>{escape(a["title"]) or url}</strong><br>{escape(a["description"])}<br><small>{url}</small></a>{caption}</figure>'
    name = escape(a['filename'])
    mime = 'application/pdf' if kind == 'pdf' else 'application/octet-stream'
    src = f'data:{mime};base64,' + escape(a['data'])
    preview = f'<object type="application/pdf" data="{src}" width="100%" height="540"></object>' if kind == 'pdf' else ''
    return f'<figure>{preview}<a download="{name}" href="{src}">{name}</a>{caption}</figure>'
