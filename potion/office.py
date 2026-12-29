"""WordとPowerPointを、ページ・スライドの順序を守ってMarkdownに変換する。"""
import io
import re
from pathlib import PurePosixPath
from zipfile import ZipFile

from .excel_drawings import _shapes
from .excel_layout import components, geometry
from .excel_markdown import escape
from .excel_xml import relationships, xml
from .office_parts import Part, attr, enabled, placed, runs, tag, visible_text

WORD = 'word/document.xml'
PRESENTATION = 'ppt/presentation.xml'


def _word_blocks(parent, depth=0):
    if depth > 20:
        raise ValueError('文書の入れ子が深すぎます。')
    for node in parent:
        if tag(node) in ('p', 'tbl'):
            yield node
        elif tag(node) in ('sdt', 'sdtContent', 'customXml', 'ins'):
            yield from _word_blocks(node, depth+1)


def _word_pages(archive):
    # ページ長は用紙やフォントで変わるため、Wordが保存した区切りだけを使う。
    body = xml(archive, WORD).find('{*}body')
    pages = [[]]
    for block in _word_blocks(body):
        if tag(block) == 'tbl':
            pages[-1].append((block, None))
            continue
        if enabled(block.find('{*}pPr/{*}pageBreakBefore')) and pages[-1]:
            pages.append([])
        current = []
        for element in runs(block):
            item = element[0]
            if tag(item) == 'lastRenderedPageBreak' or tag(item) == 'br' and attr(item, 'type') == 'page':
                if current:
                    pages[-1].append((block, current))
                    current = []
                if pages[-1]:
                    pages.append([])
            else:
                current.append(element)
        if current:
            pages[-1].append((block, current))
        section = block.find('{*}pPr/{*}sectPr')
        if section is not None and attr(section.find('{*}type')) not in ('continuous', 'nextColumn') and pages[-1]:
            pages.append([])
    result = {}
    for index, page in enumerate(pages, 1):
        if not page:
            continue
        snippet = next((''.join(n.text or '' for n, _, _ in items if tag(n) == 't')
                        for _, items in page if items), '')
        result[f'{index} ページ　{" ".join(snippet.split())[:52]}'.strip()] = page
    return result


def _numbered(archive):
    if 'word/numbering.xml' not in archive.NameToInfo:
        return set()
    definitions = xml(archive, 'word/numbering.xml')
    formats = {attr(num, 'abstractNumId'): {attr(level, 'ilvl') for level in num.findall('{*}lvl')
               if attr(level.find('{*}numFmt')) not in ('bullet', 'none', '')}
               for num in definitions.findall('{*}abstractNum')}
    return {(attr(n, 'numId'), level) for n in definitions.findall('{*}num')
            for level in formats.get(attr(n.find('{*}abstractNumId')), ())}


def _word_prefix(block, styles, numbered):
    style_id = attr(block.find('{*}pPr/{*}pStyle'))
    style = styles.get(style_id, style_id)
    if style.lower() in ('title', 'タイトル'):
        return '## '
    match = re.fullmatch(r'(?:heading|見出し)\s*([1-9])', style, re.I)
    if match:
        return '#' * min(6, int(match[1])+1)+' '
    listing = block.find('{*}pPr/{*}numPr')
    if listing is not None:
        num_id = attr(listing.find('{*}numId'))
        if num_id != '0':
            level = attr(listing.find('{*}ilvl'), default='0')
            return '1. ' if (num_id, level) in numbered else '- '
    if 'bullet' in style.lower() or '箇条書き' in style:
        return '- '
    if 'list number' in style.lower():
        return '1. '
    return ''


def _word_text(archive, pages, names, extra):
    part = Part(archive, WORD, extra)
    styles = {}
    if 'word/styles.xml' in archive.NameToInfo:
        styles = {attr(style, 'styleId'): attr(style.find('{*}name'))
                  for style in xml(archive, 'word/styles.xml').findall('{*}style')}
    numbered = _numbered(archive)
    for name in names:
        if len(names) > 1:
            yield '## ' + name.split('　')[0]
        for block, items in pages[name]:
            if items is None:
                yield part.table(block)
                continue
            prefix = _word_prefix(block, styles, numbered)
            text, drawings = [], []
            for item in items:
                if tag(item[0]) == 'drawing':
                    if text:
                        yield prefix + part.text(text)
                        text, prefix = [], ''
                    drawings.append(item[0])
                else:
                    if drawings:
                        yield from part.word_drawings(drawings)
                        drawings = []
                    text.append(item)
            if drawings:
                yield from part.word_drawings(drawings)
            if text and (value := part.text(text)):
                yield prefix + value


def _title(node):
    return attr(node.find('*/{*}nvPr/{*}ph'), 'type') in ('title', 'ctrTitle')


def _slides(archive):
    links = relationships(archive, PRESENTATION)
    slides = {}
    used = set()
    for i, element in enumerate(xml(archive, PRESENTATION).findall('{*}sldIdLst/{*}sldId'), 1):
        # p:sldIdには数値idとリレーションのr:idが共存する。
        ref = next((v for k, v in element.items() if k.endswith('}id')), None)
        path = links.get(ref, '')
        if path in used or not path.startswith('ppt/slides/') or not path.endswith('.xml'):
            continue
        used.add(path)
        slide = xml(archive, path)
        if slide.get('show') in ('0', 'false'):
            continue
        tree = slide.find('{*}cSld/{*}spTree')
        if tree is None:
            continue
        title = next((visible_text(sp) for sp in _shapes(tree) if _title(sp)), '')
        label = f'スライド {i}　{" ".join(title.split())[:52]}'.strip()
        slides[label] = path
    return slides


def _slide_text(archive, slides, names, extra):
    targets = {slides[name]: f'#potion-heading-{i}' for i, name in enumerate(names, 1)}
    for name in names:
        path = slides[name]
        part = Part(archive, path, extra, targets)
        tree = xml(archive, path).find('{*}cSld/{*}spTree')
        if tree is None:
            continue
        title = next((s for s in _shapes(tree) if _title(s)), None)
        heading = ''
        if title is not None and (body := title.find('{*}txBody')) is not None:
            heading = ' '.join(part.text(runs(p)) for p in body.findall('{*}p')).strip()
        yield '## ' + (heading or escape(name))
        blocks, shapes = [], []
        for node in _shapes(tree):
            if node is title:
                continue
            kind = tag(node)
            text_body = node.find('{*}txBody')
            if kind == 'sp' and text_body is not None and (
                    node.find('*/{*}nvPr/{*}ph') is not None
                    or attr(node.find('*/{*}cNvSpPr'), 'txBox') in ('true', '1')
                    or geometry(node) == 'rect' and node.find('{*}spPr/{*}prstGeom') is None):
                placeholder = attr(node.find('*/{*}nvPr/{*}ph'), 'type')
                if placeholder in ('dt', 'ftr', 'sldNum'):
                    continue
                parts = []
                for p in text_body.findall('{*}p'):
                    if text := part.text(runs(p)):
                        mark = '- ' if p.find('{*}pPr/{*}buChar') is not None else ''
                        if p.find('{*}pPr/{*}buAutoNum') is not None:
                            mark = '1. '
                        parts.append(mark+text)
                blocks.append((placed(node).rect[1], '\n\n'.join(parts)))
            else:
                shapes.append(placed(node))
        for group in components(shapes):
            blocks.append((min(item.rect[1] for item in group), part.drawing(group)))
        for frame in tree.findall('{*}graphicFrame'):
            table = frame.find('{*}graphic/{*}graphicData/{*}tbl')
            if table is not None:
                y = int(attr(frame.find('{*}xfrm/{*}off'), 'y', '0'))
                blocks.append((y, part.table(table)))
        for _, value in sorted(blocks, key=lambda pair: pair[0]):
            yield value


def office_markdown(data, filename, extra, selected=None, preview=False):
    word = filename.lower().endswith('.docx')
    unit = 'ページ' if word else 'スライド'
    with ZipFile(io.BytesIO(data)) as archive:
        pages = _word_pages(archive) if word else _slides(archive)
        if not pages:
            raise ValueError(f'読み込める{unit}がありません。')
        if selected is not None and (not isinstance(selected, list) or not selected or len(selected)>len(pages)
                or any(not isinstance(name, str) or name not in pages for name in selected)):
            raise ValueError(f'取り込む{unit}を選び直してください。')
        names = list(pages) if selected is None else [n for n in pages if n in selected]
        if preview:
            return names
        read = _word_text if word else _slide_text
        parts = [value for value in read(archive, pages, names, extra) if value.strip()]
        if not parts:
            raise ValueError('本文や図を読み取れませんでした。')
        return '# '+escape(PurePosixPath(filename).stem)+'\n\n'+'\n\n'.join(parts)
