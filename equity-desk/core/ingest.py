# -*- coding: utf-8 -*-
"""把丢进来的文件解析成「段落 + 表格」两种块，供 mapper 按表头去对位。

只用标准库。docx / xlsx 本质是 zip + xml，直接读比装依赖更稳，
也让这个插件保持离线可安装（manifest 里不需要 net，也不需要 pip）。

输出结构：
  {"file","kind","size","blocks":[...],"text","stats"}
  block: {"kind":"p","text","locator"} 或
         {"kind":"table","rows":[[{"t":..,"span":n}]],"caption","locator"}
"""

import io
import re
import zipfile
import xml.etree.ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
S = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

MAX_BYTES = 24 * 1024 * 1024
SUPPORTED = (".docx", ".xlsx", ".csv", ".tsv", ".txt", ".md")


class IngestError(Exception):
    pass


# ---------------------------------------------------------------- docx

def _para_text(p):
    out = []
    for node in p.iter():
        tag = node.tag
        if tag == W + "t":
            out.append(node.text or "")
        elif tag == W + "tab":
            out.append("\t")
        elif tag in (W + "br", W + "cr"):
            out.append("\n")
    return "".join(out)


def _cell(tc):
    paras = []
    for p in tc.findall(W + "p"):
        t = _para_text(p).strip()
        if t:
            paras.append(t)
    span = 1
    pr = tc.find(W + "tcPr")
    if pr is not None:
        gs = pr.find(W + "gridSpan")
        if gs is not None:
            try:
                span = max(1, int(gs.get(W + "val") or 1))
            except (TypeError, ValueError):
                span = 1
    return {"t": "\n".join(paras), "span": span}


def _walk_table(tbl, caption, counter):
    """一张表 → 若干块。单元格里还套着表（登记表就是这样），递归摊平。

    子表的 caption 取父行标签（如「股权结构」「管理团队」「盈利预测」），
    这是后面对位时最有用的线索。
    """
    rows = []
    nested = []
    for tr in tbl.findall(W + "tr"):
        cells = []
        for tc in tr.findall(W + "tc"):
            c = _cell(tc)
            cells.append(c)
            for sub in tc.findall(W + "tbl"):
                label = (c["t"].split("\n")[0] or caption or "").strip()[:40]
                nested.append((sub, label))
        if cells:
            rows.append(cells)
    if not rows:
        return []
    counter[0] += 1
    blocks = [{
        "kind": "table",
        "rows": rows,
        "caption": caption if len(caption) <= 60 else "",
        "locator": "表 %d" % counter[0],
    }]
    for sub, label in nested:
        blocks.extend(_walk_table(sub, label, counter))
    return blocks


def _docx(raw, name):
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise IngestError("这个 .docx 打不开，可能不是 docx（旧版 .doc 请先另存为 .docx）")
    try:
        xml = z.read("word/document.xml")
    except KeyError:
        raise IngestError("docx 里没有正文（word/document.xml），可能是模板文件")
    root = ET.fromstring(xml)
    body = root.find(W + "body")
    if body is None:
        raise IngestError("docx 正文为空")

    blocks = []
    last_para = ""
    p_idx = 0
    counter = [0]
    for el in list(body):
        if el.tag == W + "p":
            text = _para_text(el).strip()
            if not text:
                continue
            p_idx += 1
            blocks.append({"kind": "p", "text": text, "locator": "第 %d 段" % p_idx})
            last_para = text
        elif el.tag == W + "tbl":
            blocks.extend(_walk_table(el, last_para, counter))
            last_para = ""
    return blocks


# ---------------------------------------------------------------- xlsx

def _col_index(ref):
    m = re.match(r"([A-Z]+)", ref or "")
    if not m:
        return 0
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def _xlsx(raw, name):
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise IngestError("这个 .xlsx 打不开（旧版 .xls 请先另存为 .xlsx）")

    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        rt = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in rt.findall(S + "si"):
            shared.append("".join(t.text or "" for t in si.iter(S + "t")))

    sheets = sorted(n for n in z.namelist()
                    if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
    if not sheets:
        raise IngestError("xlsx 里没有工作表")

    blocks = []
    sheet_no = 0
    for sname in sheets:
        sheet_no += 1
        rt = ET.fromstring(z.read(sname))
        grid = {}
        maxr = maxc = -1
        for c in rt.iter(S + "c"):
            ref = c.get("r") or ""
            m = re.match(r"([A-Z]+)(\d+)", ref)
            if not m:
                continue
            ci = _col_index(ref)
            ri = int(m.group(2)) - 1
            t = c.get("t")
            if t == "s":
                v = c.find(S + "v")
                try:
                    val = shared[int(v.text)]
                except (TypeError, ValueError, IndexError):
                    val = ""
            elif t == "inlineStr":
                val = "".join(x.text or "" for x in c.iter(S + "t"))
            else:
                v = c.find(S + "v")
                val = (v.text or "") if v is not None else ""
            if val == "":
                continue
            grid[(ri, ci)] = val
            maxr = max(maxr, ri)
            maxc = max(maxc, ci)
        if maxr < 0:
            continue

        # 合并单元格：把左上角的值铺到整个合并区，否则「公司名称」这种标签会丢
        for mc in rt.iter(S + "mergeCell"):
            ref = mc.get("ref") or ""
            if ":" not in ref:
                continue
            a, b = ref.split(":", 1)
            ma = re.match(r"([A-Z]+)(\d+)", a)
            mb = re.match(r"([A-Z]+)(\d+)", b)
            if not (ma and mb):
                continue
            r1, c1 = int(ma.group(2)) - 1, _col_index(a)
            r2, c2 = int(mb.group(2)) - 1, _col_index(b)
            head = grid.get((r1, c1), "")
            if not head:
                continue
            for rr in range(r1, r2 + 1):
                for cc in range(c1, c2 + 1):
                    grid.setdefault((rr, cc), head)
                    maxr = max(maxr, rr)
                    maxc = max(maxc, cc)

        # 连续空行切成多张表，避免整张表被当成一个巨大的块
        rows = []
        for r in range(maxr + 1):
            rows.append([{"t": str(grid.get((r, c), "")).strip(), "span": 1}
                         for c in range(maxc + 1)])

        chunks, cur = [], []
        for r, row in enumerate(rows, 1):
            if any(cell["t"] for cell in row):
                cur.append((r, row))
            elif cur:
                chunks.append(cur)
                cur = []
        if cur:
            chunks.append(cur)

        for ci, chunk in enumerate(chunks, 1):
            blocks.append({
                "kind": "table",
                "rows": [row for _, row in chunk],
                "caption": "%s%s" % (name.split(".")[0][:20],
                                     "" if sheet_no == 1 else " 表%d" % ci),
                "locator": "工作表%d 行%d-%d" % (sheet_no, chunk[0][0], chunk[-1][0]),
            })
    return blocks


# ---------------------------------------------------------------- 纯文本

def _plain(raw, name):
    for enc in ("utf-8-sig", "utf-8", "gb18030", "utf-16"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise IngestError("文本编码无法识别（试过 utf-8 / gb18030 / utf-16）")

    blocks = []
    if name.lower().endswith((".csv", ".tsv")):
        import csv
        delim = "\t" if name.lower().endswith(".tsv") else None
        if delim is None:
            head = text.split("\n", 1)[0]
            delim = max([",", ";", "\t", "|"], key=lambda d: head.count(d)) or ","
        rows = [[{"t": (c or "").strip(), "span": 1} for c in r]
                for r in csv.reader(io.StringIO(text), delimiter=delim)]
        rows = [r for r in rows if any(c["t"] for c in r)]
        if rows:
            blocks.append({"kind": "table", "rows": rows, "caption": "",
                           "locator": "CSV"})
        return blocks

    p_idx = 0
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        p_idx += 1
        blocks.append({"kind": "p", "text": line, "locator": "第 %d 行" % p_idx})
    return blocks


# ---------------------------------------------------------------- 入口

def parse(filename, raw):
    name = (filename or "未命名").replace("\\", "/").split("/")[-1]
    if len(raw) > MAX_BYTES:
        raise IngestError("文件超过 %d MB，先拆分或另存一份精简版" % (MAX_BYTES // 1048576))
    low = name.lower()
    if low.endswith(".docx"):
        kind, blocks = "docx", _docx(raw, name)
    elif low.endswith(".xlsx"):
        kind, blocks = "xlsx", _xlsx(raw, name)
    elif low.endswith((".csv", ".tsv", ".txt", ".md")):
        kind, blocks = "text", _plain(raw, name)
    elif low.endswith(".pdf"):
        raise IngestError(
            "PDF 暂不解析：本插件不联网、也不带 PDF 引擎，扫描件的表格会取错。"
            "请把资料另存为 .docx 或 .xlsx 再丢进来。")
    elif low.endswith(".doc"):
        raise IngestError("旧版 .doc 请用 Word 另存为 .docx 后再丢进来。")
    else:
        raise IngestError("暂不支持 %s，可用：%s" % (low.rsplit(".", 1)[-1], "、".join(SUPPORTED)))

    tables = [b for b in blocks if b["kind"] == "table"]
    text = "\n".join(b["text"] for b in blocks if b["kind"] == "p")
    if not blocks:
        raise IngestError("文件里没有可读的文字或表格")
    return {
        "file": name,
        "kind": kind,
        "size": len(raw),
        "blocks": blocks,
        "text": text,
        "stats": {
            "paragraphs": len(blocks) - len(tables),
            "tables": len(tables),
            "cells": sum(len(r) for t in tables for r in t["rows"]),
        },
    }
