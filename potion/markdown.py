"""Markdown書出し。VBA2SRCのMIT実装を基にした変換。"""

import html
import re
from .html_export import render_html, needs_html_table
from .toc import headings, toc_html

def plain(node):
    return node.get("text", "") + "".join(plain(c) for c in node.get("content", []))


def markdown(document, assets, *, anchors=True):
    outline = headings(document)
    def inline(nodes):
        pieces = []
        for node in nodes:
            if any(m['type'] in ('underline','textColor','highlight') for m in node.get('marks',[])):
                pieces.append(render_html(node, assets, outline))
                continue
            if node["type"] == "hardBreak":
                pieces.append("  \n")
                continue
            value = html.escape(node.get("text", ""), quote=False)
            value = re.sub(r"([\\`*_\[\]~])", r"\\\1", value)
            marks = node.get("marks", [])
            if any(m["type"] == "code" for m in marks):
                value = node.get("text", "")
                fence = "`" * (1 + max((len(s) for s in re.findall(r"`+", value)), default=0))
                pad = " " if value.startswith(("`", " ")) or value.endswith(("`", " ")) else ""
                value = fence + pad + value + pad + fence
            for mark in marks:
                kind = mark["type"]
                wrapper = {"bold": "**", "italic": "*", "strike": "~~"}.get(kind)
                if wrapper:
                    match = re.fullmatch(r"(\s*)(.*?)(\s*)", value, re.S)
                    value = match[1] + (wrapper + match[2] + wrapper if match[2] else "") + match[3]
                elif kind == "underline":
                    value = "<u>" + value + "</u>"
                elif kind == "link":
                    href = mark.get("attrs", {}).get("href", "")
                    href = href.replace("\\", "%5C").replace("(", "%28").replace(")", "%29").replace("\n", "%0A").replace(" ", "%20")
                    value = f"[{value}]({href})"
            pieces.append(value)
        return "".join(pieces)

    def render(node):
        kind, attrs, children = node["type"], node.get("attrs", {}), node.get("content", [])
        text = inline(children) if kind in {"pageTitle", "paragraph", "heading", "detailsSummary"} else ""
        if kind == "pageTitle":
            text = (html.escape(document.get("attrs",{}).get("icon") or "",quote=False)+" "+text).strip()
            return "# " + text if text else ""
        if kind == "paragraph":
            text = re.sub(r"(?m)^( *)([#>+\-])(?=\s)", r"\1\\\2", text)
            text = re.sub(r"(?m)^( *\d+)([.)])(?=\s)", r"\1\\\2", text)
            return text or "<!-- note:empty -->"
        if kind == "tableOfContents":
            return toc_html(outline)
        if kind == "heading":
            anchor = '<a id="' + outline[id(node)][0] + '"></a>\n\n' if anchors else ''
            return anchor + "#" * max(1, min(6, int(attrs.get("level", 1)))) + " " + text
        if kind == "rawBlock":
            return render_html(node, assets, outline)
        if kind == "horizontalRule":
            return "---"
        if kind == "blockquote":
            return "\n".join("> " + line for line in blocks(children).split("\n"))
        if kind in {"bulletList", "orderedList", "taskList"}:
            result = []
            for i, child in enumerate(children, int(attrs.get("start", 1))):
                prefix = f"{i}. " if kind == "orderedList" else "- "
                if kind == "taskList":
                    prefix += "[x] " if child.get("attrs", {}).get("checked") else "[ ] "
                lines = blocks(child.get("content", [])).split("\n")
                result.append(prefix + lines[0] + "".join("\n" + " " * len(prefix) + line for line in lines[1:]))
            return "\n".join(result)
        if kind == "codeBlock":
            if attrs.get('lines') or attrs.get('wrap'):
                return render_html(node, assets, outline)
            code = plain(node)
            fence = "`" * max(3, 1 + max((len(s) for s in re.findall(r"`+", code)), default=0))
            lang = re.sub(r"[^\w+-]", "", attrs.get("language") or "text")
            return fence + lang + "\n" + code + ("" if code.endswith("\n") else "\n") + fence
        if kind == "equation":
            if '<' in attrs['formula'] or '\n\n' in attrs['formula']:
                return render_html(node, assets, outline)
            return "$$\n" + attrs["formula"] + "\n$$"
        if kind in {"columns", "image", "callout", "bookmark", "breadcrumb", "attachment", "pdf"}:
            return render_html(node, assets, outline)
        if kind == "details":
            return render_html(node, assets, outline)
        if kind == "table":
            if needs_html_table(node):
                return render_html(node, assets, outline)
            rows = []
            for row in children:
                cells = [blocks(c.get("content", [])).replace("<!-- note:empty -->", "").replace("|", "&#124;").replace("\n", "<br>") for c in row.get("content", [])]
                rows.append("| " + " | ".join(cells) + " |")
            if rows:
                rows.insert(1, "| " + " | ".join("---" for c in children[0].get("content", [])) + " |")
            return "\n".join(rows)
        return blocks(children)

    def blocks(nodes):
        return "\n\n".join(render(n) for n in nodes)

    return blocks(document["content"]).strip("\n") + "\n"
