# -*- coding: utf-8 -*-
"""最小 OOXML 写出器：零依赖生成 .docx。

为什么不用 python-docx：这个插件要能在任何一台装了 python3 的机器上直接跑，
装机时不该出现 pip install 这一步。docx 本质就是一个装着几份 XML 的 zip，
自己写 300 行比带一个依赖更划算，代价是自己要对 schema 的顺序负责。
"""

import zipfile
from xml.sax.saxutils import escape as _esc

A4_W, A4_H = 11906, 16838          # twips
MARGIN = 1134                      # 2cm
CONTENT_W = A4_W - MARGIN * 2      # 9638

BORDER = "808080"


def esc(s):
    return _esc("" if s is None else str(s), {'"': "&quot;"})


def _rpr(size=21, bold=False, color=None, ea="宋体", latin="Times New Roman"):
    out = ['<w:rPr><w:rFonts w:ascii="%s" w:hAnsi="%s" w:eastAsia="%s"/>' % (latin, latin, ea)]
    if bold:
        out.append("<w:b/><w:bCs/>")
    if color:
        out.append('<w:color w:val="%s"/>' % color)
    out.append('<w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr>' % (size, size))
    return "".join(out)


def run(text, size=21, bold=False, color=None, ea="宋体"):
    rpr = _rpr(size, bold, color, ea)
    chunks = str(text if text is not None else "").split("\n")
    out = []
    for i, seg in enumerate(chunks):
        if i:
            out.append("<w:r>%s<w:br/></w:r>" % rpr)
        out.append('<w:r>%s<w:t xml:space="preserve">%s</w:t></w:r>' % (rpr, esc(seg)))
    return "".join(out)


def para(text="", size=21, bold=False, align=None, before=0, after=0,
         line=None, ind_left=0, ind_first=0, keep=False, color=None, ea="宋体"):
    p = ["<w:pPr>"]
    if keep:
        p.append("<w:keepNext/>")
    if line:
        p.append('<w:spacing w:before="%d" w:after="%d" w:line="%d" w:lineRule="auto"/>'
                 % (before * 20, after * 20, line))
    elif before or after:
        p.append('<w:spacing w:before="%d" w:after="%d"/>' % (before * 20, after * 20))
    if ind_left or ind_first:
        p.append('<w:ind w:left="%d" w:firstLine="%d"/>' % (ind_left, ind_first))
    if align:
        p.append('<w:jc w:val="%s"/>' % align)
    p.append("</w:pPr>")
    return "<w:p>%s%s</w:p>" % ("".join(p), run(text, size, bold, color, ea))


def _norm_cell(cell, head, size):
    if isinstance(cell, dict):
        fill = cell.get("fill")
        if head and fill is None:
            fill = "F2F2F2"
        return {
            "t": cell.get("t", ""),
            "span": int(cell.get("span", 1) or 1),
            "fill": fill,
            "bold": bool(cell.get("bold", False)),
            "align": cell.get("align", "left"),
            "size": int(cell.get("size", size)),
            "ea": cell.get("ea", "宋体"),
        }
    return {
        "t": "" if cell is None else str(cell),
        "span": 1,
        "fill": "F2F2F2" if head else None,
        "bold": False,
        "align": "left",
        "size": size,
        "ea": "宋体",
    }


def table(rows, widths=None, head_rows=0, size=18, head_fill="F2F2F2",
          borders=True, total_w=CONTENT_W, top_fill=None):
    """rows: [[cell, ...], ...]，cell 可以是 str 或 {"t","span","fill","bold","align","size"}。
    widths: 百分比列表（合计 100）或 twips 列表。"""
    ncol = 0
    for r in rows:
        n = sum(_norm_cell(c, False, size)["span"] for c in r)
        ncol = max(ncol, n)
    if widths is None:
        widths = [100.0 / ncol] * ncol
    if sum(widths) <= 100.5:
        tw = [int(round(total_w * w / 100.0)) for w in widths]
    else:
        tw = [int(w) for w in widths]
    if len(tw) < ncol:
        tw += [tw[-1]] * (ncol - len(tw))

    b = ['<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="%d"/>' % total_w]
    if borders:
        b.append('<w:tblBorders>')
        for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
            b.append('<w:%s w:val="single" w:sz="4" w:space="0" w:color="%s"/>' % (side, BORDER))
        b.append("</w:tblBorders>")
    b.append('<w:tblLayout w:type="fixed"/>')
    b.append('<w:tblCellMar><w:top w:w="34" w:type="dxa"/><w:left w:w="85" w:type="dxa"/>'
             '<w:bottom w:w="34" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar>')
    b.append("</w:tblPr><w:tblGrid>")
    for w in tw:
        b.append('<w:gridCol w:w="%d"/>' % w)
    b.append("</w:tblGrid>")

    for ri, r in enumerate(rows):
        head = ri < head_rows
        cells = []
        ci = 0
        for c in r:
            c = _norm_cell(c, head, size)
            span = min(c["span"], ncol - ci) or 1
            w = sum(tw[ci:ci + span])
            ci += span
            shd = ('<w:shd w:val="clear" w:color="auto" w:fill="%s"/>' % c["fill"]) if c["fill"] else ""
            gs = ('<w:gridSpan w:val="%d"/>' % span) if span > 1 else ""
            body = "".join(
                para(seg, size=c["size"], bold=c["bold"], align=c["align"], ea=c["ea"])
                for seg in str(c["t"]).split("\n")
            ) or para("", size=c["size"])
            cells.append(
                '<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="%d"/>%s%s'
                '<w:vAlign w:val="center"/></w:tcPr>%s</w:tc>' % (w, gs, shd, body)
            )
        b.append('<w:tr><w:trPr><w:cantSplit/></w:trPr>%s</w:tr>' % "".join(cells))
    b.append("</w:tbl>")
    return "".join(b)


_STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    "<w:docDefaults><w:rPrDefault><w:rPr>"
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/>'
    '<w:sz w:val="21"/><w:szCs w:val="21"/>'
    "</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>"
    '<w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>'
    '<w:qFormat/></w:style>'
    "</w:styles>"
)

_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="xml" ContentType="application/xml"/>'
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    "</Types>"
)

_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    "</Relationships>"
)

_DOC_RELS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    "</Relationships>"
)

_SECT = (
    '<w:sectPr><w:pgSz w:w="%d" w:h="%d"/>'
    '<w:pgMar w:top="%d" w:right="%d" w:bottom="%d" w:left="%d" w:header="851" w:footer="992" w:gutter="0"/>'
    '<w:cols w:space="425"/><w:docGrid w:type="lines" w:linePitch="312"/></w:sectPr>'
    % (A4_W, A4_H, MARGIN + 200, MARGIN, MARGIN + 200, MARGIN)
)


class Docx(object):
    def __init__(self):
        self.body = []

    def add(self, xml):
        if xml:
            self.body.append(xml)
        return self

    def p(self, text="", **kw):
        return self.add(para(text, **kw))

    def t(self, rows, **kw):
        return self.add(table(rows, **kw))

    def save(self, path):
        doc = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body>%s%s</w:body></w:document>" % ("".join(self.body), _SECT)
        )
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("[Content_Types].xml", _CONTENT_TYPES)
            z.writestr("_rels/.rels", _RELS)
            z.writestr("word/_rels/document.xml.rels", _DOC_RELS)
            z.writestr("word/document.xml", doc)
            z.writestr("word/styles.xml", _STYLES)
        return path
