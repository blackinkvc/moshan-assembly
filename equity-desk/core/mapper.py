# -*- coding: utf-8 -*-
"""按「当前视图的表头」去认文件里的栏目，产出一份可审阅的填入方案。

它不做理解，只做对位：
  · 表单类表格 → (栏目, 值) 对；整行一个单元格的，首行当栏目
  · 数据类表格 → 表头逐列比对本视图 grid 的列名，命中后整表搬过去
  · 年度矩阵（财务 / 损益预测）→ 认表头里的年份，按行标签对齐
  · 最后才用正则兜底抓成立时间、编号、手机、邮箱这类固定格式

方案不落盘：前端给用户逐条勾选，确认后才写入。
"""

import difflib
import re
import unicodedata

# 视图里没有、但资料里常见的同义栏目。只补「靠字面相似度认不出」的那几个。
ALIASES = {
    "company.name": ["公司名称", "企业名称", "项目公司", "标的公司", "公司全称", "企业全称"],
    "company.registered_capital": ["注册资本", "注册资金", "实收资本", "认缴资本"],
    "company.address": ["地址", "注册地址", "办公地址", "公司地址", "住所"],
    "company.founded": ["成立时间", "成立日期", "设立日期", "注册时间"],
    "company.industry": ["行业", "所属行业", "行业分类"],
    "business.summary": ["主营业务", "业务概况", "业务简介", "公司简介", "主要业务", "业务描述"],
    "business.revenue_mix": ["盈利模式", "商业模式", "收入结构", "收入构成", "盈利构成"],
    "tech.points": ["关键技术", "核心技术", "技术壁垒", "技术特点"],
    "customers.summary": ["业务销售情况", "销售情况", "客户情况", "主要客户", "客户结构"],
    "orders.note": ["在手订单", "在手订单情况", "订单情况", "已签合同"],
    "market.industry": ["行业概况", "行业情况", "市场概况", "市场规模", "行业背景"],
    "market.growth": ["成长空间", "发展空间", "增长空间", "市场空间", "驱动因素"],
    "financing.summary": ["融资情况", "融资计划", "本轮融资", "融资需求", "融资历史"],
    "forecast.basis": ["盈利预测依据", "预测依据", "预测假设", "盈利预测基础"],
    "highlights": ["项目亮点", "投资亮点", "核心亮点", "亮点", "投资价值"],
    "risks": ["项目风险点", "风险点", "主要风险", "项目风险", "风险因素", "风险提示"],
    "contact.name": ["项目联系人", "联系人", "联系人姓名"],
    "contact.mobile": ["手机", "手机号", "联系电话", "电话", "联系方式"],
    "contact.email": ["邮箱", "电子邮箱", "邮件", "email"],
    "meta.owner": ["项目负责人", "负责人"],
    "meta.members": ["项目组成员", "项目组", "成员", "小组成员"],
    "meta.accept_date": ["受理时间", "受理日期", "接收时间"],
    "meta.serial": ["编号", "项目编号", "受理编号", "登记编号"],
}

LIST_PATHS = {"tech.points": "str", "market.growth": "str", "forecast.basis": "str",
              "highlights": "str", "meta.members": "str", "risks": "risk"}

# 表头里常见、但不是本视图栏目的词，不进「未匹配」清单，免得噪音太多
STOP_LABELS = {"序号", "项目", "名称", "金额", "备注", "说明", "时间", "合计",
               "客户", "客户名称", "合同金额", "签署部门", "单位：万元", "单位"}

NUM_RE = re.compile(r"^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$")
ENUM_RE = re.compile(r"^\s*(?:[（(]?\d{1,2}[)）、.．]|"
                     r"[（(]?[一二三四五六七八九十]{1,3}[)）、.．])")
YEAR_RE = re.compile(r"(19|20)\d{2}")


# ---------------------------------------------------------------- 文本工具

def norm(s):
    s = unicodedata.normalize("NFKC", str(s or ""))
    s = s.replace("\u3000", " ")
    s = re.sub(r"\s+", "", s)
    s = ENUM_RE.sub("", s)
    s = s.strip("：:、，,;；.。·-—_ ")
    s = re.sub(r"[（(][^）)]*[）)]", "", s)
    return s.strip("：:、，,;；.。·-—_ ")


def sim(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    if a in b or b in a:
        return 0.88 if min(len(a), len(b)) >= 3 else 0.55
    return difflib.SequenceMatcher(None, a, b).ratio()


def label_score(target, source, aliases):
    best = sim(target, source)
    for al in aliases or []:
        best = max(best, 1.0 if norm(al) == norm(source) else sim(al, source) * 0.98)
    return best


def to_number(text):
    s = str(text or "").strip().replace(",", "").replace("，", "")
    s = re.sub(r"[（(]?万元[）)]?$", "", s).strip()
    if not s or s in ("-", "—", "/", "－"):
        return None
    if NUM_RE.match(s):
        f = float(s)
        return int(f) if f.is_integer() and "." not in s else f
    m = re.match(r"^(-?\d+(?:\.\d+)?)%$", s)
    if m:
        return float(m.group(1))
    return None


def split_items(text):
    t = str(text or "").strip()
    if not t:
        return []
    lines = [x.strip() for x in t.split("\n") if x.strip()]
    if len(lines) > 1:
        merged, cur = [], ""
        for line in lines:
            if ENUM_RE.match(line) or not cur:
                if cur:
                    merged.append(cur)
                cur = line
            else:
                cur += "\n" + line
        if cur:
            merged.append(cur)
        lines = merged
    else:
        parts = re.split(r"(?=[（(]?\d{1,2}[)）、.．])|(?=[（(]?[一二三四五六七八九十]{1,3}[)）、])",
                         lines[0])
        lines = [p.strip() for p in parts if p.strip()]
    out = []
    for line in lines:
        line = ENUM_RE.sub("", line).strip().replace("\n", " ")
        if line:
            out.append(line)
    return out


def split_risks(text):
    items = []
    for raw in split_items(text):
        fix = ""
        m = re.search(r"(?:解决方案|应对措施|对策|缓解措施)[：:]\s*(.+)$", raw)
        if m:
            fix = m.group(1).strip()
            raw = raw[:m.start()].strip("　 ，,;；")
        title, detail = "", raw
        m2 = re.match(r"^([^：:，,。；;]{2,18})[：:]\s*(.+)$", raw, re.S)
        if m2:
            title, detail = m2.group(1).strip(), m2.group(2).strip()
        else:
            head = re.split(r"[。；;\n]", raw)[0]
            title = head[:14] + ("…" if len(head) > 14 else "")
            detail = raw[len(head):].lstrip("。；; \n") or raw
        items.append({"title": title, "detail": detail, "fix": fix})
    return items


def _split_by_labels(value, paths):
    """一个单元格对着多个栏目（如「主营业务／盈利模式」）时，只有出现下一个
    栏目名才切，否则整段归第一个栏目，其余留空——宁可少填，也不要填错位置。"""
    if len(paths) <= 1:
        return [value]
    lines = str(value).split("\n")
    cuts = [0]
    for k in range(1, len(paths)):
        keys = [norm(a) for a in ALIASES.get(paths[k], []) if norm(a)]
        for i in range(1, len(lines)):
            if any(norm(lines[i]).startswith(kk) or norm(lines[i]) == kk for kk in keys):
                cuts.append(i)
                break
    if len(cuts) <= 1:
        return [value] + [""] * (len(paths) - 1)
    out = []
    for i, start in enumerate(cuts):
        end = cuts[i + 1] if i + 1 < len(cuts) else len(lines)
        out.append("\n".join(lines[start:end]).strip())
    out += [""] * (len(paths) - len(out))
    return out[:len(paths)]


# ---------------------------------------------------------------- 视图 → 目标

def collect_targets(view):
    fields, tables = [], []
    for b in view.get("blocks", []):
        t = b.get("type")
        if t == "kv":
            for r in b.get("rows", []):
                if isinstance(r, list):
                    fields.append({"label": r[0], "paths": [r[1]]})
                else:
                    ps = [p for p in (r.get("paths") or [r.get("path")]) if p]
                    fields.append({"label": r.get("label", ""), "paths": ps})
        elif t == "pair":
            for item in b.get("items", []):
                fields.append({"label": item[0], "paths": [item[1]]})
        elif t == "meta":
            for slot, label in (("left", "受理时间"), ("right", "编号")):
                for p in re.findall(r"\{([\w.]+)\}", str(b.get(slot) or "")):
                    fields.append({"label": label, "paths": [p]})
        elif t == "grid":
            tables.append(dict(b, _kind="grid"))
        elif t == "matrix":
            tables.append(dict(b, _kind="matrix"))
    return fields, tables


# ---------------------------------------------------------------- 源 → 候选对

def _is_label(text):
    t = str(text or "").strip()
    if not t or len(t) > 24:
        return False
    if t.endswith(("。", "；", ";", "，", ",")):
        return False
    if t.count("\n") > 1:
        return False
    return True


def pairs_from_table(tb):
    out = []
    rows = tb["rows"]
    if not any(c["t"].strip() for r in rows for c in r):
        return out
    for ri, row in enumerate(rows, 1):
        cells = [c["t"] for c in row]
        filled = [c for c in cells if c.strip()]
        if not filled:
            continue
        # 表头行：整行都是短标签，且不止一个
        if ri == 1 and len(filled) >= 3 and all(_is_label(c) and len(norm(c)) <= 14 for c in filled):
            continue
        # 整行只有一个单元格：首行是栏目，其余是内容（登记表里常见）
        if len(filled) == 1:
            lines = [x for x in filled[0].split("\n") if x.strip()]
            if len(lines) >= 2 and _is_label(lines[0]):
                out.append({
                    "label": lines[0].strip(), "value": "\n".join(lines[1:]).strip(),
                    "conf": 1.0,
                    "locator": "%s 第 %d 行" % (tb["locator"], ri),
                    "quote": filled[0][:160],
                })
            continue
        i = 0
        while i < len(cells) - 1:
            a, b = cells[i], cells[i + 1]
            if _is_label(a) and b.strip() and len(norm(a)) >= 2:
                conf = 1.0 if (len(b) > 10 or re.search(r"\d", b)) else 0.85
                out.append({
                    "label": a.strip(), "value": b.strip(), "conf": conf,
                    "locator": "%s 第 %d 行" % (tb["locator"], ri),
                    "quote": ("%s %s" % (a, b))[:160],
                })
                i += 2
            else:
                i += 1
    return out


def pairs_from_paragraphs(doc):
    out = []
    blocks = doc["blocks"]
    for i, b in enumerate(blocks):
        if b["kind"] != "p":
            continue
        text = b["text"]
        m = re.match(r"^([^：:]{2,20})[：:]\s*(.+)$", text, re.S)
        if m:
            out.append({"label": m.group(1).strip(), "value": m.group(2).strip(),
                        "conf": 1.0, "locator": b["locator"], "quote": text[:160]})
            continue
        m = re.match(r"^([^\s]{2,14})[\s\u3000]{2,}(.+)$", text, re.S)
        if m:
            out.append({"label": m.group(1).strip(), "value": m.group(2).strip(),
                        "conf": 0.9, "locator": b["locator"], "quote": text[:160]})
            continue
        if _is_label(text) and len(text) <= 14 and i + 1 < len(blocks) \
                and blocks[i + 1]["kind"] == "p" and len(blocks[i + 1]["text"]) > 30:
            out.append({"label": text.strip(), "value": blocks[i + 1]["text"].strip(),
                        "conf": 0.75, "locator": b["locator"],
                        "quote": blocks[i + 1]["text"][:160]})
    return out


def expand_pairs(pairs, known):
    """一个单元格里塞了好几段内容（登记表常见），按已知栏目名切成多条候选。"""
    out = []
    keys = [(lb, norm(lb)) for lb in known if len(norm(lb)) >= 3]
    for p in pairs:
        lines = str(p["value"]).split("\n")
        if len(lines) < 2:
            out.append(p)
            continue
        cuts = []
        for i in range(1, len(lines)):
            n = norm(lines[i])
            if not n:
                continue
            for lb, nl in keys:
                if n == nl or (n.startswith(nl) and len(n) - len(nl) <= 3):
                    cuts.append((i, lb))
                    break
        if not cuts:
            out.append(p)
            continue
        segs, prev, label = [], 0, p["label"]
        for i, lb in cuts:
            segs.append((label, "\n".join(lines[prev:i]).strip()))
            prev, label = i, lb
        segs.append((label, "\n".join(lines[prev:]).strip()))
        for lb, v in segs:
            head = v.split("\n")[0]
            if norm(head) == norm(lb):          # 段首就是栏目名，去掉
                v = "\n".join(v.split("\n")[1:]).strip()
            if v:
                out.append(dict(p, label=lb, value=v))
    return out


# ---------------------------------------------------------------- 表格对位

def _header_of(tb):
    return [c["t"].strip() for c in tb["rows"][0]] if tb["rows"] else []


def match_grid(target, doc_tables, used):
    cols = [c for c in target.get("columns", []) if c.get("label")]
    if not cols:
        return None
    best = None
    for idx, tb in enumerate(doc_tables):
        if idx in used or len(tb["rows"]) < 2:
            continue
        head = _header_of(tb)
        if len([h for h in head if h]) < 3:      # 两列表基本是「标签-值」表单，跳过
            continue
        scores, assign = [], {}
        for col in cols:
            cand = sorted(((sim(col["label"], h), j) for j, h in enumerate(head)), reverse=True)
            s, j = cand[0] if cand else (0, None)
            scores.append(s)
            assign[col["path"]] = j
        score = sum(scores) / len(scores)
        cap, title = norm(tb.get("caption") or ""), norm(target.get("title") or "")
        if title and cap and (title in cap or cap in title):
            score += 0.12
        if score < 0.55:
            continue
        if best is None or score > best[0]:
            best = (score, idx, tb, assign, head)
    if not best:
        return None
    score, idx, tb, assign, head = best
    rows, total = [], None
    for raw in tb["rows"][1:]:
        cells = [c["t"].strip() for c in raw]
        if not any(cells):
            continue
        if norm(cells[0]) in ("合计", "总计", "小计"):
            total = {}
            for col in target.get("columns", []):
                j = assign.get(col["path"])
                total[col["path"]] = cells[j] if j is not None and j < len(cells) else ""
            continue
        row = {}
        for col in target.get("columns", []):
            j = assign.get(col["path"])
            row[col["path"]] = cells[j] if j is not None and j < len(cells) else ""
        if any(str(v).strip() for v in row.values()):
            rows.append(row)
    if not rows:
        return None
    return {"score": round(min(score, 1.0), 2), "index": idx, "locator": tb["locator"],
            "rows": rows, "header": head, "total": total}


def _spread(row, ncols):
    """把带 gridSpan 的行摊成固定列数：合并单元格的第一格留值，其余留空。"""
    out = []
    for c in row:
        out.append(c["t"].strip())
        for _ in range(int(c.get("span") or 1) - 1):
            out.append("")
    out += [""] * (ncols - len(out))
    return out[:ncols]


def match_raw(target, doc_tables, used):
    """无表头的对比表：首行标题、第二行表头、其余为数据。"""
    ncols = len(target.get("columns") or [])
    for idx, tb in enumerate(doc_tables):
        if idx in used or len(tb["rows"]) < 3:
            continue
        first = [c["t"].strip() for c in tb["rows"][0]]
        filled = [c for c in first if c]
        if len(filled) != 1 or len(filled[0]) < 4:
            continue
        head = _spread(tb["rows"][1], ncols)
        if len([h for h in head if h]) < 2:
            continue
        if not re.search(r"对比|比较|方案|路线|工艺|参数", filled[0] + "".join(head)):
            continue
        rows = [_spread(raw, ncols) for raw in tb["rows"][2:]]
        if not rows:
            continue
        return {"score": 0.72, "index": idx, "locator": tb["locator"],
                "caption": filled[0], "header": head[:ncols], "rows": rows}
    return None


def match_matrix(target, doc_tables, used, deal):
    from .store import dig
    labels = [r.get("label", "") for r in (dig(deal or {}, target.get("from")) or [])
              if isinstance(r, dict)]
    best = None
    for idx, tb in enumerate(doc_tables):
        if idx in used or len(tb["rows"]) < 3:
            continue
        head = _header_of(tb)
        year_idx = [j for j, h in enumerate(head) if j > 0 and YEAR_RE.search(h)]
        if not year_idx:
            continue
        body = tb["rows"][1:]
        named = sum(1 for r in body if r and not to_number(r[0]["t"]) and r[0]["t"].strip()
                    and norm(r[0]["t"]) not in ("单位", "单位：万元"))
        if named < 2:
            continue
        score = 0.5 + 0.1 * min(len(year_idx), 4)
        want_fc = "forecast" in str(target.get("from"))
        fc_mark = any(re.search(r"[Ee]\s*$|预测|预计", head[j]) for j in year_idx)
        if want_fc != fc_mark:
            score -= 0.45
        if labels:
            hits = sum(1 for r in body if any(sim(r[0]["t"], l) >= 0.8 for l in labels))
            score += 0.3 * (hits / max(1, len(body)))
        if score < 0.62:
            continue
        if best is None or score > best[0]:
            best = (score, idx, tb, head, year_idx)
    if not best:
        return None
    score, idx, tb, head, year_idx = best
    values = []
    for raw in tb["rows"][1:]:
        cells = [c["t"] for c in raw]
        label = cells[0].strip()
        if not label or norm(label) in ("单位", "单位：万元", "项目"):
            continue
        vals = []
        for j in year_idx:
            cell = cells[j] if j < len(cells) else ""
            n = to_number(cell)
            vals.append(n if n is not None else cell.strip())
        values.append({"label": label, "values": vals})
    if not values:
        return None
    return {"score": round(min(score, 1.0), 2), "index": idx, "locator": tb["locator"],
            "header": [head[j] for j in year_idx], "rows": values}


def match_customers(target, doc_tables, used):
    """「一年一张表」的客户结构：认标题里的年份，按列名找客户与金额。"""
    groups = []
    for idx, tb in enumerate(doc_tables):
        if idx in used or len(tb["rows"]) < 3:
            continue
        rows = tb["rows"]
        cap = tb.get("caption") or ""
        ctx = " ".join(([cap] if len(cap) <= 40 else []) + [c["t"] for c in rows[0]])
        m = re.search(r"((?:19|20)\d{2})\s*年.{0,10}(?:十大|前十大|客户)", ctx)
        if not m:
            continue
        year = m.group(1)
        head_i, cols = None, {"name": None, "amount": None}
        for ri, raw in enumerate(rows[:3]):
            cells = [c["t"].strip() for c in raw]
            if len([c for c in cells if c]) < 3:
                continue
            if not any(re.search(r"客户|单位名称", c) for c in cells):
                continue
            if not any(re.search(r"金额|合同额|收入", c) for c in cells):
                continue
            head_i = ri
            for j, c in enumerate(cells):
                if cols["name"] is None and re.search(r"客户|单位名称", c):
                    cols["name"] = j
                elif cols["amount"] is None and re.search(r"金额|合同额|收入", c):
                    cols["amount"] = j
            break
        if cols["name"] is None:
            cols["name"] = 1
        if cols["amount"] is None:
            cols["amount"] = 2
        data = []
        total = None
        for raw in rows[(head_i + 1) if head_i is not None else 1:]:
            cells = [c["t"].strip() for c in raw]
            if not any(cells):
                continue
            if norm(cells[0]) in ("合计", "总计", "小计") or \
                    norm(cells[cols["name"]] if cols["name"] < len(cells) else "") in ("合计", "总计"):
                nums = [to_number(c) for c in cells]
                total = next((n for n in reversed(nums) if n is not None), None)
                continue
            name = cells[cols["name"]] if cols["name"] < len(cells) else ""
            amount = to_number(cells[cols["amount"]]) if cols["amount"] < len(cells) else None
            if not name or norm(name) in STOP_LABELS:
                # 单元格纵向合并：同一客户第二行没有名字，金额要并进上一条
                if data and amount is not None:
                    prev = to_number(data[-1]["amount"])
                    data[-1]["amount"] = (prev or 0) + amount
                continue
            data.append({"rank": len(data) + 1, "name": name,
                         "amount": amount if amount is not None else
                         (cells[cols["amount"]] if cols["amount"] < len(cells) else "")})
        if not data:
            continue
        title = ""
        for raw in rows[:2]:
            f = [c["t"].strip() for c in raw if c["t"].strip()]
            if len(f) == 1 and re.search(r"客户", f[0]) and YEAR_RE.search(f[0]):
                title = f[0]
                break
        label = title or ("%s 年度前十大客户" % year)
        if "元" not in label:
            label += "（元）"
        groups.append({"label": label, "rows": data, "total": total,
                       "locator": tb["locator"]})
        used.add(idx)
    if not groups:
        return None
    groups.sort(key=lambda g: int(re.search(r"(19|20)\d{2}", g["label"]).group(0)))
    return {"score": 0.9, "locator": groups[0]["locator"], "groups": groups}


# ---------------------------------------------------------------- 兜底正则

def fallback_fields(doc, have):
    """固定格式的几项用正则兜底，命中率比标签匹配稳。"""
    alltext = doc["text"] + "\n" + "\n".join(
        c["t"] for b in doc["blocks"] if b["kind"] == "table" for r in b["rows"] for c in r)
    rules = [
        ("meta.serial", r"((?:投资部|登记|受理)?\s*\d{4}\s*[（(][^）)]{0,6}[）)]\s*号)", 0.8),
        ("company.founded", r"成立于\s*((?:19|20)\d{2})\s*[年.\-/]\s*(\d{1,2})", 0.8),
        ("contact.mobile", r"(?<!\d)(1[3-9]\d{9})(?!\d)", 0.75),
        ("contact.email", r"([\w.\-+]+@[\w\-]+\.[\w.]{2,})", 0.85),
    ]
    out = []
    for path, pattern, score in rules:
        if path in have:
            continue
        m = re.search(pattern, alltext)
        if not m:
            continue
        if path == "company.founded":
            value = "%s-%02d" % (m.group(1), int(m.group(2)))
        else:
            value = m.group(1) if m.lastindex else m.group(0)
        out.append({"path": path, "value": value.strip(), "score": score,
                    "locator": "全文正则", "quote": m.group(0)[:80]})
    return out


def _grid_sets(tgt, rows, got):
    out = {tgt["from"]: rows}
    tf = tgt.get("total_from")
    total = got.get("total") or {}
    if tf and total:
        if "cap_table" in str(tgt.get("from")):
            amt = to_number(total.get("amount"))
            out[tf] = {"amount": amt if amt is not None else total.get("amount"),
                       "pct": total.get("pct", "")}
        else:
            out[tf] = total
    return out


def _matrix_sets(tgt, got):
    from .store import dig
    out = {tgt["from"]: got["rows"]}
    hf = tgt.get("header_from")
    if hf:
        cells = []
        for h in got["header"]:
            m = YEAR_RE.search(h)
            if m and not re.search(r"[Ee]\s*$|预测|预计", h):
                cells.append(int(m.group(0)))
            else:
                cells.append(h)
        out[hf] = cells
    return out


def empty_paths(view, deal):
    """按视图列一遍，哪些栏目还是空的——新项目建档时就靠它生成待补清单。"""
    from .store import dig
    fields, tables = collect_targets(view)
    out = []
    for f in fields:
        if all(dig(deal, p) in (None, "", [], {}) for p in f["paths"]):
            out.extend(f["paths"])
    for t in tables:
        if dig(deal, t.get("from")) in (None, "", [], {}):
            out.append(t["from"])
    return sorted(set(out))


# ---------------------------------------------------------------- 组装方案

def _coerce(path, value):
    if path in LIST_PATHS:
        return split_risks(value) if LIST_PATHS[path] == "risk" else split_items(value)
    v = str(value).strip()
    if path.startswith("company.registered_capital"):
        return v
    return v


def plan(doc, view, deal=None):
    from .store import dig

    fields, tables_target = collect_targets(view)
    doc_tables = [b for b in doc["blocks"] if b["kind"] == "table"]
    used = set()
    table_plan = []

    for tgt in tables_target:
        if tgt.get("subgrid") and "customers" in str(tgt.get("from")):
            got = match_customers(tgt, doc_tables, used)
            if got:
                table_plan.append({
                    "from": tgt["from"], "title": tgt.get("title") or "客户结构",
                    "kind": "customers", "rows": sum(len(g["rows"]) for g in got["groups"]),
                    "detail": "、".join(re.sub(r"（元）", "", g["label"]) for g in got["groups"]),
                    "data": got["groups"], "score": got["score"], "locator": got["locator"],
                    "sets": {tgt["from"]: got["groups"]},
                })
            continue
        if tgt.get("_kind") == "matrix":
            got = match_matrix(tgt, doc_tables, used, deal)
            if got:
                used.add(got["index"])
                table_plan.append({
                    "from": tgt["from"], "title": tgt.get("label") or "财务表",
                    "kind": "matrix", "rows": len(got["rows"]),
                    "detail": "%d 期 × %d 行" % (len(got["header"]), len(got["rows"])),
                    "data": {"header": got["header"], "rows": got["rows"]},
                    "score": got["score"], "locator": got["locator"],
                    "sets": _matrix_sets(tgt, got),
                })
            continue
        if tgt.get("raw_rows"):
            got = match_raw(tgt, doc_tables, used)
            if got:
                used.add(got["index"])
                table_plan.append({
                    "from": tgt["from"], "title": tgt.get("title") or "对比表",
                    "kind": "raw", "rows": len(got["rows"]),
                    "detail": got["caption"][:40],
                    "data": {"caption": got["caption"], "head": got["header"],
                             "rows": got["rows"]},
                    "score": got["score"], "locator": got["locator"],
                    "sets": {tgt["from"]: got["rows"],
                             tgt.get("head_from") or (tgt["from"] + ".head"): got["header"],
                             tgt.get("caption_from") or (tgt["from"] + ".caption"): got["caption"]},
                })
            continue
        got = match_grid(tgt, doc_tables, used)
        if got:
            used.add(got["index"])
            rows = got["rows"]
            if "cap_table" in str(tgt.get("from")):
                fixed = []
                for r in rows:
                    amt = to_number(r.get("amount"))
                    fixed.append({"name": r.get("name", ""),
                                  "amount": amt if amt is not None else r.get("amount", ""),
                                  "pct": r.get("pct", ""), "note": r.get("note", "")})
                rows = fixed
            table_plan.append({
                "from": tgt["from"], "title": tgt.get("title") or "明细",
                "kind": "grid", "rows": len(rows),
                "detail": "列：" + "、".join(c for c in got["header"] if c)[:60],
                "data": rows, "score": got["score"], "locator": got["locator"],
                "sets": _grid_sets(tgt, rows, got),
            })

    pairs = pairs_from_paragraphs(doc)
    for idx, tb in enumerate(doc_tables):
        if idx in used:
            continue
        pairs.extend(pairs_from_table(tb))

    known = []
    for f in fields:
        known.extend(str(f["label"]).split("\n"))
        for pth in f["paths"]:
            known.extend(ALIASES.get(pth, []))
    pairs = expand_pairs(pairs, known)

    cand = []
    for target in fields:
        aliases = []
        for p in target["paths"]:
            aliases.extend(ALIASES.get(p, []))
        for label in str(target["label"]).split("\n"):
            aliases.append(label)
        best = None
        for i, pair in enumerate(pairs):
            score = label_score(target["label"].replace("\n", ""), pair["label"], aliases)
            score *= 0.75 + 0.25 * pair.get("conf", 1)
            if best is None or score > best[0]:
                best = (score, i, pair)
        if best and best[0] >= 0.66:
            cand.append((best[0], target, best[2]))

    cand.sort(key=lambda x: -x[0])
    chosen, taken = [], set()
    for score, target, pair in cand:
        if id(pair) in taken:
            continue
        taken.add(id(pair))
        paths = target["paths"]
        values = _split_by_labels(pair["value"], paths)
        for k, path in enumerate(paths):
            raw = values[k] if k < len(values) else ""
            if path == "meta.accept_date" and not re.search(r"\d{1,2}\s*月.*\d{1,2}\s*日", raw):
                raw = ""
            v = _coerce(path, raw) if raw else ""
            existing = dig(deal or {}, path) if deal else None
            state = "empty"
            if v not in ("", None, [], {}):
                if existing in (None, "", [], {}):
                    state = "new"
                elif str(existing).strip() == str(v).strip():
                    state = "same"
                else:
                    state = "overwrite"
            chosen.append({
                "path": path, "label": target["label"].replace("\n", " "),
                "value": v, "score": round(score, 2), "state": state,
                "existing": existing if not isinstance(existing, (dict, list)) else "",
                "locator": pair["locator"] if v else "",
                "quote": pair.get("quote", "")[:120] if v else "",
                "source_label": pair["label"] if v else "",
            })

    have = {c["path"] for c in chosen if c["value"] not in ("", None, [], {})}
    labels = {p: f["label"].replace("\n", " ") for f in fields for p in f["paths"]}

    # 预测依据常被排成一张小表（总销售额 / 总成本 …），整表转成条目文字
    if "forecast.basis" not in have:
        for tb in doc_tables:
            ctx = " ".join([tb.get("caption") or ""] + [c["t"] for c in tb["rows"][0]])
            if not re.search(r"预测依据|预测假设|盈利预测基础", ctx):
                continue
            items = []
            for raw in tb["rows"][1:]:
                cells = [c["t"].strip() for c in raw]
                name = cells[0]
                rest = [c for c in cells[1:] if c]
                if name and rest and not to_number(name):
                    items.append("%s：%s" % (name, " / ".join(rest)))
            if len(items) >= 2:
                chosen.append({"path": "forecast.basis", "label": "盈利预测依据",
                               "value": items, "score": 0.7, "state": "new", "existing": "",
                               "locator": tb["locator"], "quote": ctx[:80],
                               "source_label": "预测依据表"})
                break
    for fb in fallback_fields(doc, have):
        chosen.append({"path": fb["path"], "label": labels.get(fb["path"], fb["path"]),
                       "value": fb["value"],
                       "score": fb["score"], "state": "new", "existing": "",
                       "locator": fb["locator"], "quote": fb["quote"],
                       "source_label": "正则兜底"})

    unmatched = [{"label": p["label"], "value": p["value"][:60], "locator": p["locator"]}
                 for p in pairs
                 if id(p) not in taken
                 and norm(p["label"]) not in STOP_LABELS
                 and p.get("conf", 1) >= 0.9]
    return {
        "file": doc["file"], "kind": doc["kind"], "stats": doc["stats"],
        "fields": chosen,
        "tables": table_plan,
        "unmatched": unmatched[:40],
        "summary": {
            "fields": len([c for c in chosen if c["value"] not in ("", None, [], {})]),
            "tables": len(table_plan),
            "unmatched": len(unmatched),
        },
    }
