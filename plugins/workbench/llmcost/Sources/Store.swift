import Foundation

// 数据与代码分家：代码跟着插件走，数据留在数据目录。
// 找目录的顺序和 Python 版一致，另外优先认基座给的 MOSHAN_DATA_DIR ——
// 那是「两条车道各一份数据」的保证（dev 车道给的是插件自己那份，不碰真数据）。
//
//   1. MOSHAN_DATA_DIR   基座给（中台 / 装配台）
//   2. LLMCOST_DIR       老变量，独立跑时还能用
//   3. plugin.json 的 data_default   「双击直接跑」时落在和老版本同一个地方
//   4. ~/.pocket-llmcost 都没有时的默认值

func dataRoot() -> String {
    let env = ProcessInfo.processInfo.environment
    for k in ["MOSHAN_DATA_DIR", "LLMCOST_DIR"] {
        if let v = env[k]?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty {
            return (v as NSString).expandingTildeInPath
        }
    }
    if let m = readJSON(pluginDir() + "/plugin.json") {
        let dd = s(m["data_default"]).trimmingCharacters(in: .whitespacesAndNewlines)
        if !dd.isEmpty { return (dd as NSString).expandingTildeInPath }
    }
    return NSHomeDirectory() + "/.pocket-llmcost"
}

/// 插件自己的目录（可执行文件所在目录的上一级）。web/ 与 seed/ 都在这儿。
func pluginDir() -> String {
    let exe = CommandLine.arguments.first ?? ""
    let binDir = ((exe as NSString).expandingTildeInPath as NSString).deletingLastPathComponent
    return (binDir as NSString).deletingLastPathComponent
}

let ROOT = dataRoot()
let DATA = ROOT + "/data"
let SNAP = DATA + "/snapshots"
let OUT = ROOT + "/out"

func ensureDirs() {
    let fm = FileManager.default
    for d in [DATA, SNAP, OUT] { try? fm.createDirectory(atPath: d, withIntermediateDirectories: true) }
}

/// 第一次跑把 seed/ 拷进数据目录，开出来不是空表。
/// 只补缺的，不覆盖已有的 —— 数据是用户的。
func seedIfNeeded() {
    let fm = FileManager.default
    ensureDirs()
    let seed = pluginDir() + "/seed"
    guard let names = try? fm.contentsOfDirectory(atPath: seed) else { return }
    for n in names where !n.hasPrefix(".") {
        let dst = DATA + "/" + n
        if fm.fileExists(atPath: dst) { continue }
        try? fm.copyItem(atPath: seed + "/" + n, toPath: dst)
    }
}

// MARK: - CSV

/// 带引号的 CSV 解析。表里的 note 字段经常含逗号和引号，不能按逗号硬切。
func parseCSV(_ text: String) -> [[String]] {
    var rows: [[String]] = []
    var row: [String] = []
    var field = ""
    var quoted = false
    var idx = text.startIndex
    while idx < text.endIndex {
        let c = text[idx]
        if quoted {
            if c == "\"" {
                let next = text.index(after: idx)
                if next < text.endIndex, text[next] == "\"" {
                    field.append("\""); idx = text.index(after: next); continue
                }
                quoted = false
            } else {
                field.append(c)
            }
        } else {
            switch c {
            case "\"": quoted = true
            case ",": row.append(field); field = ""
            case "\n": row.append(field); field = ""; rows.append(row); row = []
            case "\r": break
            default: field.append(c)
            }
        }
        idx = text.index(after: idx)
    }
    if !field.isEmpty || !row.isEmpty { row.append(field); rows.append(row) }
    return rows.filter { !($0.count == 1 && $0[0].isEmpty) }
}

/// 读成「一行一个字典」，键是表头。和 Python 版的 read_csv 等价。
func readCSV(_ path: String) -> [[String: String]] {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return [] }
    let rows = parseCSV(text)
    guard rows.count > 1 else { return [] }
    let header = rows[0].map { $0.trimmingCharacters(in: .whitespaces) }
    var out: [[String: String]] = []
    out.reserveCapacity(rows.count - 1)
    for r in rows.dropFirst() {
        var d: [String: String] = [:]
        for (i, k) in header.enumerated() where !k.isEmpty {
            d[k] = i < r.count ? r[i] : ""
        }
        out.append(d)
    }
    return out
}

func writeCSV(_ path: String, rows: [[String: String]], fields: [String]) {
    func esc(_ s: String) -> String {
        if s.contains(",") || s.contains("\"") || s.contains("\n") {
            return "\"" + s.replacingOccurrences(of: "\"", with: "\"\"") + "\""
        }
        return s
    }
    var lines = [fields.joined(separator: ",")]
    for r in rows { lines.append(fields.map { esc(r[$0] ?? "") }.joined(separator: ",")) }
    try? lines.joined(separator: "\n").appending("\n").write(toFile: path, atomically: true, encoding: .utf8)
}

func readJSON(_ path: String) -> [String: Any]? {
    guard let d = FileManager.default.contents(atPath: path) else { return nil }
    return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
}

// MARK: - 小工具

func s(_ v: Any?) -> String {
    if let x = v as? String { return x }
    if let x = v as? NSNumber { return x.stringValue }
    if v == nil || v is NSNull { return "" }
    return "\(v!)"
}

/// 空串 / 非数字一律当 nil —— 表里有大量留空的列，不能当 0 用，
/// 否则「没填缓存价」会被算成「缓存免费」。
func d(_ v: Any?) -> Double? {
    if let x = v as? NSNumber { return x.doubleValue }
    if let x = v as? String {
        let t = x.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return nil }
        return Double(t)
    }
    return nil
}

func d(_ v: Any?, _ fallback: Double) -> Double { d(v) ?? fallback }

func normKey(_ x: String) -> String {
    x.lowercased().filter { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" }
}

func today() -> String {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    let c = cal.dateComponents([.year, .month, .day], from: Date())
    return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
}

func nowStamp() -> String {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    let c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: Date())
    return String(format: "%04d-%02d-%02d %02d:%02d:%02d", c.year!, c.month!, c.day!, c.hour!, c.minute!, c.second!)
}

/// 距今天数：只认 YYYY-MM-DD 前缀，解析不了就返回 0（当「今天核验过」，
/// 宁可漏报过期，也不要把一条正常数据标成 stale）。
func daysOld(_ stamp: String) -> Int {
    let head = String(stamp.prefix(10))
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    f.timeZone = TimeZone(identifier: "Asia/Shanghai")
    guard let then = f.date(from: head) else { return 0 }
    let days = Calendar.current.dateComponents([.day], from: then, to: Date()).day ?? 0
    return max(0, days)
}
