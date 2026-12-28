"""本文の見出しから、書出しごとの目次とリンク先を作る。"""
from html import escape


def headings(document):
    result = []
    def visit(node):
        if node['type'] == 'heading' or (node['type'] == 'detailsSummary' and node.get('attrs', {}).get('level')): result.append(node)
        for child in node.get('content', []): visit(child)
    visit(document)
    return {id(node): (f'potion-heading-{index + 1}', node) for index, node in enumerate(result)}


def text(node):
    return node.get('text', '') + ''.join(text(child) for child in node.get('content', []))


def toc_html(outline):
    return '<ul class="potion-toc">' + ''.join(
        f'<li style="margin-left:{(max(1, min(6, node.get("attrs", {}).get("level", 1)))-1)*20}px">'
        f'<a href="#{anchor}">{escape(text(node) or "無題の見出し")}</a></li>'
        for anchor, node in outline.values()) + '</ul>'
