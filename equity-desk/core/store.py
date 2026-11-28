# -*- coding: utf-8 -*-
"""项目档案的存取：deals/<id>.json 是唯一真源，导出物只落在 exports/ 下。

一条原则：磁盘上的 JSON 永远是权威，内存里不留状态。插件重启不需要迁移，
用户也可以直接拿编辑器改 deal.json，改完刷新页面就生效。
"""

import datetime
import json
import os
import re
import shutil

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES = os.path.join(HERE, "samples")


def now():
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def data_dir():
    raw = os.environ.get("EQUITY_DIR") or "~/Documents/AI项目/20-股权项目"
    path = os.path.expanduser(raw)
    for sub in ("deals", "exports"):
        os.makedirs(os.path.join(path, sub), exist_ok=True)
    return path


def deals_dir():
    return os.path.join(data_dir(), "deals")


def exports_dir():
    return os.path.join(data_dir(), "exports")


def safe_id(text, founded=""):
    """id 由公司名 + 成立年份拼成，人工可读，去重靠后缀。"""
    base = re.sub(r"[^a-z0-9\u4e00-\u9fa5]+", "-", (text or "deal").lower()).strip("-")
    base = re.sub(r"[\u4e00-\u9fa5]", "", base).strip("-") or "deal"
    year = ""
    m = re.search(r"(19|20)\d{2}", str(founded or ""))
    if m:
        year = m.group(0)
    return "%s-%s" % (base[:24], year or datetime.date.today().year)


def serialise(deal):
    return json.dumps(deal, ensure_ascii=False, indent=2, sort_keys=False) + "\n"


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save(deal, deal_id=None):
    did = deal_id or deal.get("id") or safe_id(deal.get("company", {}).get("name", ""))
    deal["id"] = did
    deal["updated_at"] = now()
    path = os.path.join(deals_dir(), did + ".json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(serialise(deal))
    os.replace(tmp, path)
    return did, path


def list_deals():
    out = []
    for name in sorted(os.listdir(deals_dir())):
        if not name.endswith(".json"):
            continue
        try:
            d = load(os.path.join(deals_dir(), name))
        except Exception:
            continue
        out.append({
            "id": d.get("id", name[:-5]),
            "name": dig(d, "company.name") or d.get("id"),
            "industry": dig(d, "company.industry") or "",
            "round": dig(d, "financing.round") or "",
            "updated_at": d.get("updated_at", ""),
            "pending": count_status(d, ("pending", "conflict")),
        })
    out.sort(key=lambda x: x.get("updated_at") or "", reverse=True)
    return out


def get(deal_id):
    path = os.path.join(deals_dir(), deal_id + ".json")
    if not os.path.exists(path):
        return None
    return load(path)


def delete(deal_id):
    path = os.path.join(deals_dir(), deal_id + ".json")
    if os.path.exists(path):
        os.remove(path)
        return True
    return False


def seed_from_samples():
    """首次运行时把样例项目放进 deals/，让页面一打开就有东西可看。"""
    if not os.path.isdir(SAMPLES):
        return 0
    existing = {n for n in os.listdir(deals_dir()) if n.endswith(".json")}
    copied = 0
    for name in sorted(os.listdir(SAMPLES)):
        if not name.endswith(".deal.json"):
            continue
        try:
            d = load(os.path.join(SAMPLES, name))
        except Exception:
            continue
        target = (d.get("id") or name.replace(".deal.json", "")) + ".json"
        if target in existing:
            continue
        shutil.copyfile(os.path.join(SAMPLES, name), os.path.join(deals_dir(), target))
        copied += 1
    return copied


# ---------- 路径工具：dot path 取值 / 赋值 ----------

def dig(obj, path, default=None):
    cur = obj
    for part in str(path).split("."):
        if part == "":
            continue
        if isinstance(cur, list):
            try:
                cur = cur[int(part)]
                continue
            except (ValueError, IndexError):
                return default
        if not isinstance(cur, dict) or part not in cur:
            return default
        cur = cur[part]
    return default if cur is None else cur


def poke(deal, path, value):
    parts = str(path).split(".")
    cur = deal
    for part in parts[:-1]:
        if isinstance(cur, list):
            cur = cur[int(part)]
        else:
            cur = cur.setdefault(part, {})
    if isinstance(cur, list):
        cur[int(parts[-1])] = value
    else:
        cur[parts[-1]] = value
    return deal


def status_of(deal, path):
    prov = (deal.get("provenance") or {}).get(path)
    if prov and prov.get("status"):
        return prov["status"]
    if path in (deal.get("pending") or []):
        return "pending"
    return "extracted"


def mark_manual(deal, path):
    prov = deal.setdefault("provenance", {})
    item = prov.setdefault(path, {})
    item["status"] = "manual"
    item["edited_at"] = now()
    if path in (deal.get("pending") or []):
        deal["pending"] = [p for p in deal["pending"] if p != path]


def count_status(deal, wanted):
    prov = deal.get("provenance") or {}
    n = sum(1 for v in prov.values() if isinstance(v, dict) and v.get("status") in wanted)
    n += sum(1 for p in (deal.get("pending") or []) if "pending" in wanted
             and status_of(deal, p) == "pending")
    return n
