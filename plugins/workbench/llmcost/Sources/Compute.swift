import Foundation

// 三张表 → 一个载荷。这一份是 core.py 里 api_costs / plan_costs / local_cost /
// verify_data 的移植：字段名一个字都不改，界面（web/llmcost_ui.html）不用动。
//
// 没迁过来的：8 张 SVG 图表、价格史、平台全景、LMArena 榜单、外部快照解析器。
// 载荷里给空壳（charts {} / history {} / panorama {} / leaderboard.ready=false），
// 页面那几个页签会是空的，但不影响主表和套餐/本地两张表。

let STATUS_ORDER = ["conflict", "unverified", "stale", "incomparable",
                    "uncovered", "single_source", "confirmed"]
let STATUS_CN = [
    "confirmed": "多源一致", "single_source": "单源待补", "stale": "数据过期",
    "unverified": "缺来源/核验日期", "conflict": "数值冲突",
    "incomparable": "口径不可比", "uncovered": "无交叉观测",
]
let STATUS_COLOR = [
    "confirmed": "#3f6b53", "single_source": "#8d6417", "stale": "#9c6b2f",
    "unverified": "#9aa1a6", "conflict": "#a33a26", "incomparable": "#6a5583",
    "uncovered": "#9aa1a6",
]

let FX_DEFAULT = 7.2
let TOL_DEFAULT = 0.12
let STALE_DEFAULT = 45.0
let MIN_SRC_DEFAULT = 2.0

func opt(_ v: Double?) -> Any { v.map { $0 as Any } ?? NSNull() }

// MARK: - 主表

func toCNY(_ r: [String: String], _ field: String, _ fx: Double) -> Double? {
    guard let v = d(r[field]) else { return nil }
    let cur = (r["currency"] ?? "CNY").uppercased()
    return cur == "USD" ? v * fx : v
}

func apiRows(_ fx: Double) -> [[String: Any]] {
    readCSV(DATA + "/api_prices.csv").map { r in
        [
            "provider": s(r["provider"]), "model": s(r["model"]), "display": s(r["display"]),
            "currency": s(r["currency"]),
            "input": opt(d(r["input"])), "output": opt(d(r["output"])),
            "cache_hit": opt(d(r["cache_hit"])), "batch_off": opt(d(r["batch_off"])),
            "input_cny": opt(toCNY(r, "input", fx)),
            "output_cny": opt(toCNY(r, "output", fx)),
            "cache_cny": opt(toCNY(r, "cache_hit", fx)),
            "price_kind": s(r["price_kind"]), "scope": s(r["provider_scope"]),
            "peak": s(r["peak_offpeak"]).isEmpty ? "no" : s(r["peak_offpeak"]),
            "promo_until": s(r["promo_until"]), "price_version": s(r["price_version"]),
            "source_url": s(r["source_url"]), "verified_at": s(r["verified_at"]),
            "source_type": s(r["source_type"]), "note": s(r["note"]),
            "key": [normKey(s(r["provider"])), normKey(s(r["model"]))],
        ]
    }
}

/// 套餐折算成「元 / 百万 token」。折不了要说清为什么 —— 页面上那列「不可折算」
/// 后面得跟一句人话，否则用户只会以为是程序坏了。
func planEffective(_ r: [String: String], cacheRatio: Double, outputRatio: Double) -> (Double?, String) {
    let total = d(r["total_credits"], 0)
    let monthly = d(r["monthly_cny"], 0)
    let kind = (r["unit_kind"] ?? "").trimmingCharacters(in: .whitespaces)
    let A = d(r["coeff_A"]), C = d(r["coeff_C"]), B = d(r["coeff_B"])
    let miss = max(0, 1 - cacheRatio - outputRatio)

    if kind == "credits", let a = A, let c = C, let b = B, (a + c + b) > 0 {
        let perM = a * miss + c * cacheRatio + b * outputRatio
        if total <= 0 { return (nil, "credits 总额度为空") }
        return (perM * (monthly / total), "三档系数折算")
    }
    if ["requests", "AFP", "fixed_tokens"].contains(kind), total > 0 {
        let tpc = d(r["token_per_credit"], 0)
        let totalTokens = total * tpc
        if totalTokens <= 0 { return (nil, "缺少每单位额度可换 token 数") }
        return (monthly / (totalTokens / 1e6), "固定额度折算（缓存不打折）")
    }
    if kind == "percent" { return (nil, "官方只给消耗百分比，无 token 明细，不可直接折算") }
    if kind == "credits_formula" { return (nil, "积分公式公开但系数未录入，需抓包拟合（见 audit-plans）") }
    if kind == "credits" { return (nil, "缺少三档系数，需 audit-plans 拟合或手工录入") }
    return (nil, "未知计费单位")
}

func planRows(_ fx: Double) -> [[String: Any]] {
    readCSV(DATA + "/plans.csv").map { r in
        let (c, why) = planEffective(r, cacheRatio: 0.95, outputRatio: 0.005)
        return [
            "platform": s(r["platform"]), "plan": s(r["plan"]),
            "monthly_cny": opt(d(r["monthly_cny"], 0)),
            "total_credits": opt(d(r["total_credits"], 0)),
            "unit_kind": s(r["unit_kind"]), "window": s(r["window_rule"]),
            "cny_per_1m": opt(c), "convertible": c != nil, "why": why,
            "source_url": s(r["source_url"]), "verified_at": s(r["verified_at"]),
            "source_type": s(r["source_type"]), "note": s(r["note"]),
            "limit_5h": s(r["limit_5h"]), "promo_until": s(r["promo_until"]),
        ]
    }
}

/// (月折旧 + 月电费) / (利用率 × 月秒数 × tok/s) × 1e6 → 元/百万 token
func localCost(_ r: [String: String], _ utilization: Double) -> Double? {
    let hw = d(r["hardware_cny"], 0)
    let years = d(r["depreciation_years"], 3)
    let power = d(r["power_w"], 0)
    let price = d(r["electricity_cny_kwh"], 0.55)
    let tok = d(r["tok_s"], 0)
    if tok <= 0 || utilization <= 0 { return nil }
    let monthlyKwh = power / 1000.0 * 24 * 30
    let fixed = hw / (years * 12) + monthlyKwh * price
    let monthlyTokens = tok * 3600 * 24 * 30 * utilization
    return fixed / (monthlyTokens / 1e6)
}

func rigRows() -> [[String: Any]] {
    var out: [[String: Any]] = []
    for r in readCSV(DATA + "/local_rigs.csv") {
        let util = d(r["utilization"], 0.3)
        out.append([
            "rig": s(r["rig"]), "model": s(r["model"]), "quant": s(r["quant"]),
            "hardware": opt(d(r["hardware_cny"], 0)),
            "years": opt(d(r["depreciation_years"], 3)),
            "power": opt(d(r["power_w"], 0)),
            "kwh": opt(d(r["electricity_cny_kwh"], 0.55)),
            "tok_s": opt(d(r["tok_s"], 0)),
            "util": opt(util),
            "cost": opt(localCost(r, util)), "cost_full": opt(localCost(r, 1.0)),
            "url": s(r["source_url"]), "at": s(r["verified_at"]),
            "kind": s(r["source_type"]), "note": s(r["note"]),
        ])
    }
    out.sort { a, b in
        let x = d(a["cost"]), y = d(b["cost"])
        if x == nil && y == nil { return false }
        if x == nil { return false }
        if y == nil { return true }
        return x! < y!
    }
    return out
}

// MARK: - 观测

func observations() -> [[String: Any]] {
    var out: [[String: Any]] = []
    var seen = Set<String>()
    for r in readCSV(DATA + "/observations_builtin.csv") {
        guard let v = d(r["value"]) else { continue }
        let o: [String: Any] = [
            "source_id": s(r["source_id"]), "provider": s(r["provider"]),
            "model": s(r["model"]), "metric": s(r["metric"]), "value": v,
            "currency": s(r["currency"]).isEmpty ? "USD" : s(r["currency"]),
            "unit": s(r["unit"]), "scope": s(r["scope"]).isEmpty ? "first_party" : s(r["scope"]),
            "price_kind": s(r["price_kind"]).isEmpty ? "standard" : s(r["price_kind"]),
            "captured_at": s(r["captured_at"]).isEmpty ? today() : s(r["captured_at"]),
            "url": s(r["url"]), "note": s(r["note"]),
        ]
        // 同一来源 + 模型 + 指标 + 数值去重（内置表与快照会有重叠）
        let k = [s(o["source_id"]), normKey(s(o["model"])), s(o["metric"]),
                 String(format: "%.6f", v), s(o["currency"]), s(o["price_kind"])].joined(separator: "|")
        if seen.contains(k) { continue }
        seen.insert(k)
        out.append(o)
    }
    return out
}

// MARK: - 交叉核验

func verify(_ api: [[String: Any]], _ obs: [[String: Any]],
            tol: Double, staleDays: Double, minSrc: Double) -> ([[String: Any]], [String: Int]) {
    var results: [[String: Any]] = []

    for row in api {
        var kinds = Set((s(row["price_kind"]).isEmpty ? "standard" : s(row["price_kind"]))
            .replacingOccurrences(of: "+", with: ",").split(separator: ",").map(String.init))
        if kinds.isEmpty { kinds = ["standard"] }
        var flags: [String] = []
        var notes: [String] = []
        var agreeing: [String] = []
        var conflicts: [[String: Any]] = []
        var spreads: [[String: Any]] = []
        let modelKey = (row["key"] as? [String])?.last ?? normKey(s(row["model"]))
        var matched = 0

        for o in obs {
            let metric = s(o["metric"])
            if !["input", "output", "cache_hit"].contains(metric) { continue }
            if normKey(s(o["model"])) != modelKey { continue }
            matched += 1

            if s(o["currency"]) != s(row["currency"]) {
                notes.append("币种不同（\(s(row["currency"])) vs \(s(o["currency"]))），不混比：\(s(o["source_id"]))")
                flags.append("incomparable")
                continue
            }
            let okind = Set((s(o["price_kind"]).isEmpty ? "standard" : s(o["price_kind"]))
                .replacingOccurrences(of: "+", with: ",").split(separator: ",").map(String.init))
            if okind.isDisjoint(with: kinds) {
                notes.append("口径不同（\(s(row["price_kind"])) vs \(s(o["price_kind"]))），不参与比对：\(s(o["source_id"]))")
                flags.append("incomparable")
                continue
            }
            guard let mainV = d(row[metric]), mainV != 0 else { continue }
            let value = d(o["value"], 0)
            let rel = abs(value - mainV) / mainV

            if s(o["scope"]) == "reseller" {
                spreads.append(["source": s(o["source_id"]), "metric": metric,
                                "value": value, "main": mainV, "rel": rel,
                                "note": s(o["note"])])
                continue
            }
            if rel > tol {
                conflicts.append(["source": s(o["source_id"]), "metric": metric,
                                  "value": value, "main": mainV, "rel": rel,
                                  "note": s(o["note"]), "url": s(o["url"])])
            } else {
                agreeing.append(s(o["source_id"]))
            }
        }

        if s(row["source_url"]).isEmpty || s(row["verified_at"]).isEmpty || s(row["source_type"]).isEmpty {
            flags.append("unverified")
        }
        if Double(daysOld(s(row["verified_at"]))) > staleDays { flags.append("stale") }

        let nSources = Set(agreeing).count
        if !conflicts.isEmpty {
            flags.append("conflict")
        } else if Double(nSources) >= minSrc {
            flags.append("confirmed")
        } else if nSources == 1 {
            flags.append("single_source")
        } else if matched == 0 {
            flags.append("uncovered")
        }

        // 总体状态按「信息价值」判：有同口径一致来源时优先显示一致/单源，
        // 口径不可比只作附注，免得把「有一个来源对上了」误报成不可比。
        let overall: String
        if !conflicts.isEmpty {
            overall = "conflict"
        } else if flags.contains("unverified") {
            overall = "unverified"
        } else if flags.contains("stale") {
            overall = "stale"
        } else if Double(nSources) >= minSrc {
            overall = "confirmed"
        } else if nSources == 1 {
            overall = "single_source"
        } else if matched > 0 {
            overall = "incomparable"
        } else {
            overall = "uncovered"
        }

        let sortedFlags = Array(Set(flags)).sorted {
            (STATUS_ORDER.firstIndex(of: $0) ?? 99) < (STATUS_ORDER.firstIndex(of: $1) ?? 99)
        }
        var out = row
        out["status"] = overall
        out["all_flags"] = sortedFlags
        out["agreeing_sources"] = Array(Set(agreeing)).sorted()
        out["n_sources"] = nSources
        out["n_matched"] = matched
        out["conflicts"] = conflicts
        out["reseller_spreads"] = spreads
        out["notes"] = Array(notes.prefix(6))
        out["age"] = daysOld(s(row["verified_at"]))
        out["status_cn"] = STATUS_CN[overall] ?? overall
        results.append(out)
    }

    var counts: [String: Int] = [:]
    for st in STATUS_ORDER { counts[st] = results.filter { s($0["status"]) == st }.count }
    return (results, counts)
}

// MARK: - 套餐 / 本地 的准确性

func auxRows(_ plans: [[String: Any]], _ rigs: [[String: Any]], staleDays: Double) -> [[String: Any]] {
    var aux: [[String: Any]] = []
    for p in plans {
        var st = "confirmed"
        var why: [String] = []
        if s(p["source_url"]).isEmpty || s(p["verified_at"]).isEmpty {
            st = "unverified"; why = ["缺来源或核验日期"]
        } else if Double(daysOld(s(p["verified_at"]))) > staleDays {
            st = "stale"; why = ["超过 \(Int(staleDays)) 天未复核"]
        }
        if s(p["source_type"]).contains("community") { why.append("含社区实测/推算，非官方承诺") }
        let promo = s(p["promo_until"])
        if !promo.isEmpty, promo < today() { why.append("活动已到期：\(promo)") }
        aux.append(["kind": "plan", "name": "\(s(p["platform"])) · \(s(p["plan"]))",
                    "status": st, "convertible": p["convertible"] as? Bool ?? false,
                    "cny_per_1m": p["cny_per_1m"] ?? NSNull(),
                    "why": why.isEmpty ? "—" : why.joined(separator: "；"),
                    "source_url": s(p["source_url"]), "verified_at": s(p["verified_at"])])
    }
    for r in rigs {
        var st = "confirmed"
        var why: [String] = []
        let kind = s(r["kind"])
        if kind.contains("estimate") || kind.contains("community") { why.append("社区实测/估算，非受控基准") }
        if s(r["url"]).isEmpty || s(r["at"]).isEmpty { st = "unverified" }
        if Double(daysOld(s(r["at"]))) > staleDays { st = "stale" }
        aux.append(["kind": "local", "name": s(r["rig"]), "status": st, "convertible": true,
                    "cny_per_1m": r["cost"] ?? NSNull(),
                    "why": why.isEmpty ? "—" : why.joined(separator: "；"),
                    "source_url": s(r["url"]), "verified_at": s(r["at"])])
    }
    return aux
}

// MARK: - 调价 diff（与上一份快照比）

func changesAgainstSnapshot() -> [[String: Any]] {
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: SNAP) else { return [] }
    let todays = "api_prices_\(today()).csv"
    let snaps = names.filter { $0.hasPrefix("api_prices_") && $0.hasSuffix(".csv") && $0 != todays }.sorted()
    var changes: [[String: Any]] = []

    if let last = snaps.last {
        let old = readCSV(SNAP + "/" + last)
        var oldMap: [String: [String: String]] = [:]
        for r in old {
            oldMap[normKey(s(r["provider"])) + "|" + normKey(s(r["model"]))] = r
        }
        let cur = readCSV(DATA + "/api_prices.csv")
        var curKeys = Set<String>()
        for r in cur {
            let k = normKey(s(r["provider"])) + "|" + normKey(s(r["model"]))
            curKeys.insert(k)
            guard let o = oldMap[k] else {
                changes.append(["type": "新增", "model": s(r["model"]), "detail": "新纳入追踪", "at": today()])
                continue
            }
            for f in ["input", "output", "cache_hit"] {
                let a = d(o[f]), b = d(r[f])
                if let a, let b, abs(a - b) > 1e-9 {
                    changes.append(["type": "调价", "model": s(r["model"]),
                                    "detail": "\(f) \(a) → \(b) \(s(r["currency"]))", "at": today()])
                }
            }
        }
        for (k, r) in oldMap where !curKeys.contains(k) {
            changes.append(["type": "下线", "model": s(r["model"]), "detail": "已移出追踪", "at": today()])
        }
    }

    // 存今天的基线：下次启动就有得比了。没快照就什么都不做，不写盘。
    let base = readCSV(DATA + "/api_prices.csv")
    if let first = base.first {
        writeCSV(SNAP + "/" + todays, rows: base, fields: Array(first.keys))
    }
    return changes
}

// MARK: - 载荷

func events() -> [[String: Any]] {
    readCSV(DATA + "/price_events.csv").map { r in
        ["date": s(r["date"]), "model": s(r["model"]), "type": s(r["type"]),
         "detail": s(r["detail"]), "src": "本地登记", "url": s(r["source_url"])]
    }.sorted { s($0["date"]) > s($1["date"]) }
}

func crosses(_ api: [[String: Any]], _ plans: [[String: Any]]) -> [[String: Any]] {
    let outs = api.compactMap { d($0["output_cny"]) }.sorted()
    let apiLine = outs.count > 2 ? outs[2] : (outs.first ?? 4.0)
    let convertible = plans.filter { ($0["convertible"] as? Bool ?? false) && d($0["cny_per_1m"]) != nil }
        .sorted { (d($0["cny_per_1m"]) ?? 9e9) < (d($1["cny_per_1m"]) ?? 9e9) }
    var out: [[String: Any]] = []
    for p in convertible.prefix(7) {
        let eff = d(p["cny_per_1m"]) ?? 0
        if eff >= apiLine { continue }
        let inc = d(p["monthly_cny"], 0) / max(1e-9, apiLine - eff)
        let promo = s(p["promo_until"])
        out.append(["plan": s(p["plan"]), "platform": s(p["platform"]),
                    "monthly": p["monthly_cny"] ?? NSNull(), "cny_per_1m": p["cny_per_1m"] ?? NSNull(),
                    "break_even": Int(inc), "limit_5h": s(p["limit_5h"]),
                    "promo": promo, "expired": !promo.isEmpty && promo < today()])
    }
    out.sort { (d($0["cny_per_1m"]) ?? 9e9) < (d($1["cny_per_1m"]) ?? 9e9) }
    return out
}

func buildPayload() -> [String: Any] {
    let t0 = Date()
    seedIfNeeded()
    let cfg = readJSON(DATA + "/sources.json") ?? [:]
    let fx = d(cfg["fx_usd_cny"], FX_DEFAULT)
    let policy = cfg["accuracy_policy"] as? [String: Any] ?? [:]
    let tol = d(policy["conflict_tolerance"], TOL_DEFAULT)
    let staleDays = d(policy["stale_days"], STALE_DEFAULT)
    let minSrc = d(policy["min_sources_for_confirmed"], MIN_SRC_DEFAULT)

    let api = apiRows(fx)
    let obs = observations()
    let (results, counts) = verify(api, obs, tol: tol, staleDays: staleDays, minSrc: minSrc)
    let plans = planRows(fx)
    let rigs = rigRows()
    let aux = auxRows(plans, rigs, staleDays: staleDays)
    let changes = changesAgainstSnapshot()

    var coverage: [String: Any] = [:]
    var sourceMeta: [String: Any] = [:]
    for src in (cfg["sources"] as? [[String: Any]] ?? []) {
        let sid = s(src["id"])
        coverage[sid] = [
            "name": s(src["name"]), "weight": src["weight"] ?? NSNull(),
            "kind": s(src["kind"]), "covers": src["covers"] ?? [],
            "n_obs": obs.filter { s($0["source_id"]) == sid }.count,
            "n_events": 0,
        ]
        sourceMeta[sid] = ["url": s(src["url"]), "note": s(src["note"]), "update": s(src["update"])]
    }

    let cheapest = results.filter { d($0["output_cny"]) != nil }
        .min { (d($0["output_cny"]) ?? 9e9) < (d($1["output_cny"]) ?? 9e9) }
    // 「标准档最便宜」和「最便宜」是两个数：促销价 / 批价混进来会误导选型，
    // 页面①那张卡说的是标准档这一条。
    let cheapestStd = results.filter {
        d($0["output_cny"]) != nil && (s($0["price_kind"]).isEmpty || s($0["price_kind"]) == "standard")
    }.min { (d($0["output_cny"]) ?? 9e9) < (d($1["output_cny"]) ?? 9e9) }

    func pickOf(_ r: [String: Any]?) -> Any {
        guard let r else { return NSNull() }
        return ["display": s(r["display"]), "cny": r["output_cny"] ?? NSNull(),
                "status": s(r["status"])]
    }
    let planX = crosses(results, plans)
    let bestPlan: Any = (planX.first(where: { !($0["expired"] as? Bool ?? false) }) ?? planX.first)
        .map { $0 as Any } ?? NSNull()

    let meta: [String: Any] = [
        "date": today(), "at": nowStamp(),
        "ms": Int(Date().timeIntervalSince(t0) * 1000),
        "fx": fx, "obs": obs.count, "n_sources": coverage.count,
        "policy": policy,
        "snapshots": [],
        "root": ROOT,
        "changes": changes,
        "engine": "swift",
        "cheapest": cheapest.map { s($0["display"]) } ?? "",
    ]

    return [
        "ok": true,
        "meta": meta,
        "counts": counts,
        "status_order": STATUS_ORDER,
        "status_cn": STATUS_CN,
        "status_color": STATUS_COLOR,
        "api": results,
        "plans": plans,
        "rigs": rigs,
        "aux": aux,
        "sources": coverage,
        "source_meta": sourceMeta,
        "events": events(),
        "crosses": planX,
        "pick": ["cheapest": pickOf(cheapest), "cheapest_std": pickOf(cheapestStd),
                 "best_plan": bestPlan],
        "timeline": ["dates": [], "daily": [:], "series": [], "versions": [], "cumulative": []],
        "history": [:],
        "panorama": [:],
        "charts": [:],
        "leaderboard": ["ready": false, "error": "Swift 版还没迁 LMArena 榜单"],
        "tasks": [],
    ]
}
