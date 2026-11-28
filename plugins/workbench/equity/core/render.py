# -*- coding: utf-8 -*-
"""把 deal.json 按一份视图配置渲染成 docx。

视图配置是这个插件唯一的扩展点：加一份报告 = 加一个 views/*.json，
不改这里的渲染代码，也不改抽取逻辑。
"""

import json
import os

from . import ooxml
from .store import dig, status_of

MISSING = "〔待补〕"


def fmt(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, (int, float)):
        if float(value).is_integer() and abs(value) < 1e9:
            return "{:,}".format(int(value))
        return "{:,.2f}".format(value)
    return str(value)


def fmt_head(value):
    """表头里的整数如果是年份就原样输出，别写成 2,023。"""
    if isinstance(value, int) and 1900 <= value <= 2100:
        return str(value)
    return fmt(value)


def text_of(deal, path, blank=MISSING):
    value = dig(deal, path)
    if value is None or value == "" or value == [] or value == {}:
        return blank
    if isinstance(value, dict) and "value" in value:
        value = value["value"]
    return fmt(value)


def _numbered(items):
    lines = []
    for i, item in enumerate(items, 1):
        if isinstance(item, dict):
            title = item.get("title") or item.get("name") or ""
            detail = item.get("detail") or item.get("note") or ""
            fix = item.get("fix") or ""
            line = "%d. %s" % (i, ("%s：%s" % (title, detail)).strip("：") if title else detail)
            if fix:
                line += "　解决方案：%s" % fix
        else:
            line = "%d. %s" % (i, fmt(item))
        lines.append(line)
    return lines


def to_lines(deal, path, blank=MISSING):
    """把一个路径的取值铺成若干段文字，供单元格/正文使用。"""
    value = dig(deal, path)
    if value is None or value == "" or value == [] or value == {}:
        return [blank]
    if isinstance(value, dict) and "value" in value:
        value = value["value"]
    if isinstance(value, list):
        if all(not isinstance(x, (dict, list)) for x in value):
            return _numbered(value)
        return _numbered(value)
    return str(fmt(value)).split("\n")


def _label(label):
    return [{"t": part, "bold": True, "align": "left"} for part in str(label).split("\n")] or [""]


class Renderer(object):
    def __init__(self, deal, view):
        self.deal = deal
        self.view = view
        self.doc = ooxml.Docx()
        self.touched = []

    # ---------- 基础块 ----------

    def title(self):
        self.doc.p(self.view.get("title") or "项目登记表", size=32, bold=True,
                   align="center", after=8, ea="宋体")

    def meta_line(self, block):
        left = str(block.get("left", "")).format(**self._fmt_args())
        right = str(block.get("right", "")).format(**self._fmt_args())
        row = [[left, {"t": right, "align": "right"}]]
        self.doc.t(row, widths=[50, 50], borders=False, size=18)
        self.doc.p("", size=10)

    def _fmt_args(self):
        d = self.deal
        return {
            "meta": _Attrs({
                "accept_date": dig(d, "meta.accept_date") or "　　年　　月　　日",
                "serial": dig(d, "meta.serial") or "投资部　　　（　）号",
            })
        }

    def pair(self, block):
        items = block.get("items") or []
        cells = []
        widths = []
        for label, path in items:
            cells.append({"t": label, "bold": True})
            cells.append(text_of(self.deal, path))
            widths += [10, 23]
            self.touched.append(path)
        while len(cells) < 6:
            cells += ["", ""]
            widths += [10, 23]
        self.doc.t([cells], widths=widths[:6], size=18)

    def kv(self, block):
        rows = []
        for row in block.get("rows") or []:
            if isinstance(row, dict):
                label = row.get("label", "")
                paths = row.get("paths") or [row.get("path")]
            else:
                label, paths = row[0], [row[1]]
            lines = []
            for p in paths:
                if not p:
                    continue
                lines.extend(to_lines(self.deal, p))
                self.touched.append(p)
            cell = {"t": "\n".join(lines)}
            rows.append([{"t": label, "bold": True, "align": "center", "fill": "F7F6F2"}, cell])
        if rows:
            self.doc.t(rows, widths=[16, 84], size=18)

    def list_block(self, block):
        label = block.get("label", "")
        lines = to_lines(self.deal, block.get("from"))
        self.doc.t([[{"t": label, "bold": True, "align": "center", "fill": "F7F6F2"},
                     {"t": "\n".join(lines)}]], widths=[16, 84], size=18)

    # ---------- 表格块 ----------

    def _columns(self, block):
        cols = block.get("columns") or []
        return cols, [c.get("w", 100.0 / max(1, len(cols))) for c in cols]

    def grid(self, block):
        cols, widths = self._columns(block)
        data = dig(self.deal, block.get("from")) or []
        self.touched.append(block.get("from"))
        if not isinstance(data, list):
            data = []

        if block.get("raw_rows"):
            head = dig(self.deal, block.get("head_from")) or [c.get("label", "") for c in cols]
            rows = [[{"t": h, "bold": True, "align": "center"} for h in head]]
            for item in data:
                rows.append([fmt(x) for x in (item if isinstance(item, list) else [item])])
            self._caption(block.get("caption_from"))
            self.doc.t(rows, widths=widths, head_rows=1, size=16)
            return

        if block.get("subgrid"):
            for group in data:
                caption = dig(group, block.get("caption_from", "label")) or ""
                self.doc.p(str(caption), size=19, bold=True, before=2, after=0, keep=True)
                head = [{"t": c.get("label", ""), "bold": True,
                         "align": c.get("align", "left")} for c in cols]
                rows = [head]
                for item in dig(group, block.get("sub_from", "rows")) or []:
                    rows.append([{"t": text_of(item, c["path"], blank=""), "align": c.get("align", "left")}
                                 for c in cols])
                total = dig(group, block.get("total_from")) if block.get("total_from") else None
                if total is not None:
                    first = {"t": "合计", "bold": True, "align": "center"}
                    rest = [{"t": fmt(total), "bold": True, "align": "right"}]
                    rest += [""] * max(0, len(cols) - 2)
                    rows.append([first] + rest)
                self.doc.t(rows, widths=widths, head_rows=1, size=16)
                self.doc.p("", size=10, after=2)
            return

        head = [{"t": c.get("label", ""), "bold": True, "align": c.get("align", "left")}
                for c in cols]
        rows = [head]
        for item in data:
            rows.append([{"t": text_of(item, c["path"], blank=""), "align": c.get("align", "left")}
                         for c in cols])
        total = dig(self.deal, block["total_from"]) if block.get("total_from") else None
        if total is not None:
            first = {"t": block.get("total_label", "合计"), "bold": True, "align": "center"}
            tail = []
            for c in cols[1:]:
                v = dig(total, c["path"])
                tail.append({"t": fmt(v) if v not in (None, "") else "", "bold": True,
                             "align": c.get("align", "left")})
            rows.append([first] + tail)
        self._caption(block.get("caption_from"))
        self.doc.t(rows, widths=widths, head_rows=1, size=16)

    def _caption(self, path):
        if not path:
            return
        text = dig(self.deal, path)
        if isinstance(text, str) and text.strip():
            self.doc.p(text, size=18, bold=True, before=2, after=0, keep=True)

    def matrix(self, block):
        header = dig(self.deal, block.get("header_from")) or []
        rows = dig(self.deal, block.get("from")) or []
        first = block.get("first_label", "")
        cols = [first] + [fmt_head(h) for h in header]
        table = [[{"t": c, "bold": True, "align": "center" if i else "left"}
                  for i, c in enumerate(cols)]]
        for item in rows:
            values = item.get("values") or []
            line = [{"t": item.get("label", "")}]
            for v in values:
                line.append({"t": fmt(v) if v not in (None, "") else "", "align": "right"})
            while len(line) < len(cols):
                line.append("")
            table.append(line)
        if block.get("label"):
            self.doc.p(block["label"], size=19, bold=True, before=6, after=0, keep=True)
        widths = [22] + [78.0 / max(1, len(cols) - 1)] * (len(cols) - 1)
        self.doc.t(table, widths=widths, head_rows=1, size=16)
        note_path = block.get("note_from")
        if note_path:
            for line in to_lines(self.deal, note_path, blank=""):
                if line:
                    self.doc.p(line, size=16, before=2, after=0)

    # ---------- 装配 ----------

    def run(self):
        self.title()
        for block in self.view.get("blocks") or []:
            kind = block.get("type")
            handler = {
                "meta": self.meta_line,
                "pair": self.pair,
                "kv": self.kv,
                "list": self.list_block,
                "grid": self.grid,
                "matrix": self.matrix,
            }.get(kind)
            if handler:
                handler(block)
        return self.doc


class _Attrs(object):
    """给 str.format 提供一个属性可读的小盒子：{meta.accept_date} 这种写法能直接跑。"""

    def __init__(self, data):
        self.__dict__.update(data)


def load_view(view_id):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(here, "views", view_id + ".json")
    if not os.path.exists(path):
        raise FileNotFoundError("没有这份视图配置：%s" % view_id)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def list_views():
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = []
    for name in sorted(os.listdir(os.path.join(here, "views"))):
        if not name.endswith(".json"):
            continue
        try:
            v = json.load(open(os.path.join(here, "views", name), encoding="utf-8"))
        except Exception:
            continue
        out.append({"id": v.get("id", name[:-5]), "name": v.get("name", name[:-5]),
                    "format": v.get("format", "docx"),
                    "audience": v.get("audience", ""), "note": v.get("note", "")})
    return out


def render(deal, view_id, out_path):
    view = load_view(view_id)
    r = Renderer(deal, view)
    doc = r.run()
    doc.save(out_path)
    pending = sorted({p for p in r.touched if p and status_of(deal, p) in ("pending", "conflict")})
    return {"path": out_path, "view": view_id, "pending_in_view": pending}
