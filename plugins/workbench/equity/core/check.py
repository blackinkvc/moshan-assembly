# -*- coding: utf-8 -*-
"""纯规则校验：这一层不调模型，只做算术和一致性。

投资场景里「字段缺了」只是不方便，「数字对不上」是事故。所以这里宁可多报，
每条结果都带路径，界面上能直接点到出问题的那个格子。
"""

import re

REQUIRED = [
    ("company.name", "公司名称"),
    ("company.founded", "成立时间"),
    ("business.summary", "主营业务"),
    ("financials.rows", "财务数据"),
    ("cap_table.rows", "股权结构"),
    ("financing.summary", "融资情况"),
    ("team", "团队"),
    ("highlights", "项目亮点"),
    ("risks", "项目风险点"),
]


def _num(x):
    if isinstance(x, (int, float)):
        return float(x)
    if isinstance(x, str):
        s = x.replace(",", "").replace("，", "").strip()
        m = re.search(r"-?\d+(\.\d+)?", s)
        if m:
            return float(m.group(0))
    return None


def _pct(x):
    if isinstance(x, str) and "%" in x:
        return _num(x.replace("%", ""))
    return _num(x)


def _find_row(rows, keyword):
    for item in rows or []:
        if isinstance(item, dict) and keyword in str(item.get("label", "")):
            return item
    return None


def run(deal):
    issues = []

    def add(level, code, path, message):
        issues.append({"level": level, "code": code, "path": path, "message": message})

    # 1. 必备字段
    for path, label in REQUIRED:
        cur = deal
        for part in path.split("."):
            cur = cur.get(part) if isinstance(cur, dict) else None
        if cur in (None, "", [], {}):
            add("warn", "missing", path, "未抽取到「%s」" % label)

    # 2. 股权结构：比例合计、出资额合计
    cap = deal.get("cap_table") or {}
    rows = cap.get("rows") or []
    if rows:
        pct = sum(_pct(r.get("pct")) or 0 for r in rows)
        if abs(pct - 100) > 0.6:
            add("error", "cap_pct", "cap_table.rows", "股权比例合计 %.2f%%，与 100%% 差 %.2f" % (pct, 100 - pct))
        amt = sum(_num(r.get("amount")) or 0 for r in rows)
        declared = _num((cap.get("total") or {}).get("amount"))
        if declared and abs(amt - declared) > max(0.5, declared * 0.002):
            add("error", "cap_amount", "cap_table.rows",
                "出资额合计 %.2f 万，表内写 %.2f 万" % (amt, declared))
        reg = _num(deal.get("company", {}).get("registered_capital"))
        if reg and declared and abs(reg - declared) > max(0.5, reg * 0.01):
            add("warn", "cap_vs_regcap", "company.registered_capital",
                "注册资本 %.2f 万与股权表合计 %.2f 万不一致" % (reg, declared))

    # 3. 客户：历年 Top10 金额与合计
    for group in (deal.get("customers") or {}).get("years") or []:
        items = group.get("rows") or []
        if not items:
            continue
        s = sum(_num(i.get("amount")) for i in items if _num(i.get("amount")) is not None)
        total = _num(group.get("total"))
        label = group.get("label", "")
        if total is None:
            add("warn", "cust_total_missing", "customers.years", "%s 没有合计行" % label)
        elif abs(s - total) > max(1.0, total * 0.001):
            add("warn", "cust_total", "customers.years",
                "%s 明细合计 %.2f 与表内合计 %.2f 差 %.2f" % (label, s, total, s - total))
        ranks = [i.get("rank") for i in items if isinstance(i.get("rank"), int)]
        if ranks and sorted(ranks) != list(range(1, max(ranks) + 1)):
            add("warn", "cust_rank", "customers.years", "%s 序号不连续" % label)

    # 4. 财务：列数与比率重算
    fin = deal.get("financials") or {}
    years = fin.get("years") or []
    for item in fin.get("rows") or []:
        vals = item.get("values") or []
        if years and len(vals) != len(years):
            add("error", "fin_shape", "financials.rows",
                "「%s」有 %d 列，年份有 %d 个" % (item.get("label"), len(vals), len(years)))
    rev = _find_row(fin.get("rows"), "营业收入") or _find_row(fin.get("rows"), "主营收入")
    net = _find_row(fin.get("rows"), "净利润")
    margin = _find_row(fin.get("rows"), "净利率")
    if rev and net and margin:
        for i, (r, n, m) in enumerate(zip(rev["values"], net["values"], margin["values"])):
            if _num(r) and _num(n) is not None and _pct(m) is not None:
                calc = float(n) / float(r) * 100
                if abs(calc - _pct(m)) > 1.2:
                    add("error", "net_margin", "financials.rows",
                        "%s 净利率写 %s%%，按净利/收入算应为 %.2f%%"
                        % (years[i] if i < len(years) else i + 1, m, calc))

    # 5. 净资产变动 vs 净利润（差额通常意味着增资、减资或口径调整）
    eq = _find_row(fin.get("rows"), "净资产")
    if eq and net and len(eq["values"]) == len(net["values"]) and len(eq["values"]) > 1:
        for i in range(1, len(eq["values"])):
            a, b = _num(eq["values"][i - 1]), _num(eq["values"][i])
            p = _num(net["values"][i])
            if None in (a, b, p):
                continue
            drift = (b - a) - p
            if abs(drift) > max(300.0, abs(b) * 0.2):
                add("warn", "equity_drift", "financials.rows",
                    "%s 净资产变动 %.2f 万，净利润 %.2f 万，差 %.2f 万；若非增资/减资需核对口径"
                    % (years[i] if i < len(years) else i, b - a, p, drift))

    # 6. 预测表：毛利率与利润结构
    fc = deal.get("forecast") or {}
    header = fc.get("header") or []
    for item in fc.get("rows") or []:
        vals = item.get("values") or []
        if header and len(vals) != len(header):
            add("error", "fc_shape", "forecast.rows",
                "「%s」有 %d 列，表头有 %d 个" % (item.get("label"), len(vals), len(header)))
    f_rev = _find_row(fc.get("rows"), "营业收入")
    f_gp = _find_row(fc.get("rows"), "毛利")
    f_gm = _find_row(fc.get("rows"), "毛利率")
    if f_rev and f_gp and f_gm:
        for i, (r, g, m) in enumerate(zip(f_rev["values"], f_gp["values"], f_gm["values"])):
            if _num(r) and _num(g) is not None and _pct(m) is not None:
                calc = float(g) / float(r) * 100
                if abs(calc - _pct(m)) > 1.5:
                    add("warn", "fc_margin", "forecast.rows",
                        "%s 毛利率写 %s%%，按毛利/收入算应为 %.2f%%"
                        % (header[i] if i < len(header) else i + 1, m, calc))

    # 7. 冲突：同一指标两处写得不一样
    for item in deal.get("conflicts") or []:
        add("error", "conflict", item.get("field", ""), item.get("note", "前后不一致"))

    # 8. 单位量级：收入明显是元却按万元记
    for item in fin.get("rows") or []:
        if "收入" in str(item.get("label")):
            for i, v in enumerate(item.get("values") or []):
                n = _num(v)
                if n and n > 5_000_000:
                    add("warn", "unit_scale", "financials.rows",
                        "「%s」第 %d 列为 %s，疑似单位为元而非万元" % (item.get("label"), i + 1, v))

    return issues
