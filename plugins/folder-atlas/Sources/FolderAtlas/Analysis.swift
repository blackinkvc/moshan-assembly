import AppKit
import Combine
import Foundation

enum ViewKind: String, CaseIterable {
    case overview, tree, graph, size, timeline, compare, report

    var label: String {
        switch self {
        case .overview: "总览"
        case .tree: "目录树"
        case .graph: "结构图"
        case .size: "体量地图"
        case .timeline: "时间线"
        case .compare: "快照对比"
        case .report: "审计报告"
        }
    }

    var symbol: String {
        switch self {
        case .overview: "square.grid.2x2"
        case .tree: "list.bullet.indent"
        case .graph: "point.3.connected.trianglepath.dotted"
        case .size: "square.grid.3x3.topleft.filled"
        case .timeline: "chart.bar"
        case .compare: "arrow.left.arrow.right"
        case .report: "doc.text.magnifyingglass"
        }
    }
}

enum GraphMode { case file, module }

struct Stats {
    var totalBytes = 0
    var fileCount = 0
    var dirCount = 0
    var edgeCount = 0
    var extracted = 0
    var inferred = 0
    var avgSize: Double = 0
    var maxDepth = 0
    var isolated: [FNode] = []
    var hubs: [HubStat] = []
    var kinds: [KindStat] = []
    var exts: [(String, Int)] = []
    var largest: [FNode] = []
    var newest: Date?
    var oldest: Date?
    var health = 100
}

final class Atlas: ObservableObject {

    // 数据
    @Published var nodes: [String: FNode] = [:]
    @Published var files: [FNode] = []
    @Published var dirs: [FNode] = []
    @Published var edges: [FEdge] = []
    @Published var outNb: [String: [String]] = [:]
    @Published var inNb: [String: [String]] = [:]
    @Published var deg: [String: Int] = [:]
    @Published var sccs: [[String]] = []
    @Published var communities: [String: Int] = [:]
    @Published var commList: [Community] = []
    @Published var rules: [Rule] = []
    @Published var violations: [Violation] = []

    /// git 改动热度：key 是相对扫描根的文件路径。没有 git 时是空的
    @Published var churn: [String: ChurnStat] = [:]
    @Published var churnNote: String = ""
    /// 上次扫描的目录，重扫要用它（root 只是显示名，不是路径）
    var lastScanURL: URL?
    private var churnGeneration = 0
    @Published var stats = Stats()

    // 状态
    @Published var root: String = ""
    @Published var view: ViewKind = .overview
    @Published var selected: String?
    @Published var filterPath: String?
    @Published var graphMode: GraphMode = .file
    @Published var showLabels = true
    @Published var hideIsolated = true
    @Published var showInferred = true
    @Published var treeSort = "size"
    @Published var colorMode = "kind"
    @Published var tmPath = ""
    @Published var tmMode = "size"
    @Published var tlUnit = "day"
    /// 图谱局部模式：只显示选中节点的 2 跳邻域
    @Published var localMode = false
    /// 本次载入是否刚自动打了基线快照（用于提示）
    var justBaselined = false

    // 载入
    @Published var isScanning = false
    @Published var scanNote = ""
    @Published var truncated = false
    @Published var sourceName = ""
    @Published var elapsed: TimeInterval = 0
    @Published var dataVersion = 0

    // 项目卡 / 快照 / 最近打开
    @Published var projects: [Project] = []
    @Published var snapshots: [Snapshot] = []
    @Published var recent: [RecentFolder] = []

    init() {
        rules = Atlas.defaultRules
        loadPersisted()
    }

    static var defaultRules: [Rule] {
        [
            Rule(name: "视图层不得直连数据层", from: "views", to: "data"),
            Rule(name: "禁止子模块反向引用入口", from: "modules", to: "main"),
            Rule(name: "脚本不应引用打包产物", from: "scripts", to: "dist"),
        ]
    }

    // MARK: - 载入

    func load(_ r: Scanner.Result, sourceName: String) {
        root = r.root
        self.sourceName = sourceName
        truncated = r.truncated
        elapsed = r.elapsed
        nodes.removeAll(); files.removeAll(); dirs.removeAll()
        edges.removeAll(); outNb.removeAll(); inNb.removeAll(); deg.removeAll()
        communities.removeAll(); commList.removeAll(); sccs.removeAll()

        for var n in r.nodes {
            if n.isDir { n.kind = .other; dirs.append(n) } else { files.append(n) }
            nodes[n.path] = n
            outNb[n.path] = []
            inNb[n.path] = []
        }

        if nodes[root] == nil {
            let rn = FNode(path: root, name: root, isDir: true, size: 0, mtime: nil,
                           ext: "", loc: 0, depth: 1, kind: .other)
            nodes[root] = rn
            dirs.append(rn)
            outNb[root] = []; inNb[root] = []
        }

        var sizeAcc: [String: Int] = [:]
        var countAcc: [String: Int] = [:]
        for f in files {
            var p = P.parent(f.path, root: root)
            var guardSet = Set<String>()
            while let cur = p, guardSet.insert(cur).inserted {
                sizeAcc[cur, default: 0] += f.size
                countAcc[cur, default: 0] += 1
                p = P.parent(cur, root: root)
            }
        }
        // 目录的修改时间取子树里最新的文件时间，比 nil 有用
        var mtimeAcc: [String: Date] = [:]
        for f in files {
            guard let m = f.mtime else { continue }
            var p = P.parent(f.path, root: root)
            var guardSet = Set<String>()
            while let cur = p, guardSet.insert(cur).inserted {
                if (mtimeAcc[cur] ?? .distantPast) < m { mtimeAcc[cur] = m }
                p = P.parent(cur, root: root)
            }
        }
        for i in dirs.indices {
            let p = dirs[i].path
            dirs[i].size = sizeAcc[p] ?? dirs[i].size
            dirs[i].count = countAcc[p] ?? 0
            if dirs[i].mtime == nil { dirs[i].mtime = mtimeAcc[p] }
            nodes[p] = dirs[i]
        }

        var seen = Set<String>()
        var list: [FEdge] = []
        for (s, t) in r.edges where !s.isEmpty && !t.isEmpty && s != t {
            guard nodes[s] != nil, nodes[t] != nil else { continue }
            let key = s + "→" + t
            if seen.insert(key).inserted { list.append(FEdge(s: s, t: t, inferred: false)) }
        }

        // 推断边：同目录同类型中没有真实引用的文件，做弱关联（每个最多 2 条）
        var byDirKind: [String: [String]] = [:]
        var hasOut = Set<String>()
        for e in list { hasOut.insert(e.s) }
        for f in files where f.kind == .code && !hasOut.contains(f.path) {
            byDirKind[P.dirOf(f.path) + "|" + f.kind.rawValue, default: []].append(f.path)
        }
        for (_, group) in byDirKind where group.count >= 2 {
            let g = group.sorted()
            for i in g.indices {
                for j in 1...2 where i + j < g.count {
                    let key = g[i] + "~" + g[i + j]
                    if seen.contains(key) { continue }
                    seen.insert(key)
                    list.append(FEdge(s: g[i], t: g[i + j], inferred: true))
                }
            }
        }
        edges = list

        for e in list {
            outNb[e.s, default: []].append(e.t)
            inNb[e.t, default: []].append(e.s)
        }
        for (p, o) in outNb { deg[p] = o.count + (inNb[p]?.count ?? 0) }

        computeStats()
        computeCommunities()
        computeCycles()
        computeViolations()
        computeStats()   // 环数影响健康分，重算一次

        selected = nil
        filterPath = nil
        tmPath = ""

        // 这个目录还没有任何快照时，自动留一张基线，对比页一进去就有内容
        if snapshots.filter({ $0.root == root }).isEmpty {
            snapshots.append(Snapshot(root: root, label: "基线",
                                      date: Date(), files: stats.fileCount, dirs: stats.dirCount,
                                      bytes: stats.totalBytes, edges: stats.extracted, cycles: sccs.count))
            saveSnapshots()
            justBaselined = true
        }
    }

    // MARK: - 统计

    private func computeStats() {
        var s = Stats()
        s.totalBytes = files.reduce(0) { $0 + $1.size }
        s.fileCount = files.count
        s.dirCount = max(0, dirs.count - 1)
        s.edgeCount = edges.count
        s.extracted = edges.filter { !$0.inferred }.count
        s.inferred = edges.count - s.extracted
        s.avgSize = files.isEmpty ? 0 : Double(s.totalBytes) / Double(files.count)
        s.maxDepth = files.map(\.depth).max() ?? 0

        var kindCount: [FileKind: Int] = [:]
        var kindBytes: [FileKind: Int] = [:]
        var extCount: [String: Int] = [:]
        for f in files {
            kindCount[f.kind, default: 0] += 1
            kindBytes[f.kind, default: 0] += f.size
            extCount[f.ext.isEmpty ? "(无)" : f.ext, default: 0] += 1
        }
        s.kinds = FileKind.allCases.compactMap { k -> KindStat? in
            guard let c = kindCount[k], c > 0 else { return nil }
            return KindStat(kind: k, count: c, bytes: kindBytes[k] ?? 0)
        }.sorted { $0.count > $1.count }
        s.exts = extCount.sorted { $0.value > $1.value }.prefix(14).map { ($0.key, $0.value) }

        s.isolated = files.filter { $0.kind == .code && (deg[$0.path] ?? 0) == 0 }
        s.hubs = files.map { HubStat(node: $0, degree: deg[$0.path] ?? 0) }
            .filter { $0.degree > 0 }
            .sorted { $0.degree > $1.degree }
            .prefix(10).map { $0 }
        s.largest = files.sorted { $0.size > $1.size }.prefix(10).map { $0 }
        let times = files.compactMap(\.mtime)
        s.oldest = times.min()
        s.newest = times.max()

        var score = 100.0
        score -= min(30, Double(sccs.count) * 6)
        if !files.isEmpty {
            score -= min(20, Double(s.isolated.count) / Double(files.count) * 100 * 0.5)
        }
        score -= min(15, Double(max(0, s.maxDepth - 8)) * 1.5)
        score -= min(20, Double(violations.count) * 1.5)
        if files.count > 6000 { score -= 8 }
        s.health = Int(max(0, min(100, score)).rounded())
        stats = s
    }

    // MARK: - 社区（加权标签传播）

    private func computeCommunities() {
        let ids = files.map(\.path)
        guard !ids.isEmpty else { return }
        var label: [String: String] = [:]
        for p in ids { label[p] = p }

        var nb: [String: [String]] = [:]
        for e in edges where !e.inferred {
            nb[e.s, default: []].append(e.t)
            nb[e.t, default: []].append(e.s)
        }
        var dirGroups: [String: [String]] = [:]
        for f in files { dirGroups[P.dirOf(f.path), default: []].append(f.path) }

        for _ in 0..<12 {
            var changed = 0
            for p in ids {
                var cnt: [String: Double] = [:]
                for q in nb[p] ?? [] {
                    if let l = label[q] { cnt[l, default: 0] += 1 }
                }
                for q in dirGroups[P.dirOf(p)] ?? [] where q != p {
                    if let l = label[q] { cnt[l, default: 0] += 0.5 }
                }
                guard !cnt.isEmpty else { continue }
                let best = cnt.max { $0.value < $1.value }?.key
                if let best, best != label[p] { label[p] = best; changed += 1 }
            }
            if changed == 0 { break }
        }

        var groups: [String: [String]] = [:]
        for p in ids { groups[label[p] ?? p, default: []].append(p) }
        let sorted = groups.values.map { ps -> (String, [String], Int) in
            let bytes = ps.reduce(0) { $0 + (nodes[$1]?.size ?? 0) }
            return (commonPrefix(ps), ps, bytes)
        }.sorted { $0.2 > $1.2 }

        commList = sorted.enumerated().map { i, item in
            Community(id: i, paths: item.1, size: item.2, dominantDir: item.0)
        }
        communities.removeAll()
        for c in commList {
            for p in c.paths { communities[p] = c.id }
        }
    }

    private func commonPrefix(_ paths: [String]) -> String {
        guard let first = paths.first else { return "" }
        var acc = first.split(separator: "/").map(String.init)
        for p in paths.dropFirst() {
            let seg = p.split(separator: "/").map(String.init)
            var i = 0
            while i < acc.count, i < seg.count, acc[i] == seg[i] { i += 1 }
            acc = Array(acc.prefix(i))
            if acc.isEmpty { break }
        }
        return acc.joined(separator: "/")
    }

    // MARK: - 循环依赖（Tarjan，迭代）

    private func computeCycles() {
        var index: [String: Int] = [:]
        var low: [String: Int] = [:]
        var onStack = Set<String>()
        var stack: [String] = []
        var counter = 0
        var result: [[String]] = []

        for start in files.map(\.path) where index[start] == nil {
            var callStack: [(String, Int)] = [(start, 0)]
            index[start] = counter; low[start] = counter; counter += 1
            stack.append(start); onStack.insert(start)

            while let frame = callStack.popLast() {
                let v = frame.0
                let i = frame.1
                let succ = (outNb[v] ?? []).filter { nodes[$0] != nil }
                if i < succ.count {
                    let w = succ[i]
                    callStack.append((v, i + 1))
                    if index[w] == nil {
                        index[w] = counter; low[w] = counter; counter += 1
                        stack.append(w); onStack.insert(w)
                        callStack.append((w, 0))
                    } else if onStack.contains(w) {
                        low[v] = min(low[v]!, index[w]!)
                    }
                } else {
                    if low[v] == index[v] {
                        var comp: [String] = []
                        while let w = stack.popLast() {
                            onStack.remove(w)
                            comp.append(w)
                            if w == v { break }
                        }
                        if comp.count > 1 { result.append(comp) }
                    }
                    if let parent = callStack.last?.0 {
                        low[parent] = min(low[parent]!, low[v]!)
                    }
                }
            }
        }
        for f in files where (outNb[f.path] ?? []).contains(f.path) {
            result.append([f.path])
        }
        sccs = result
    }

    // MARK: - 分层规则

    private func computeViolations() {
        violations.removeAll()
        for r in rules where r.on {
            guard !r.from.isEmpty, !r.to.isEmpty else { continue }
            for e in edges where !e.inferred {
                let sSegs = e.s.split(separator: "/").map(String.init)
                let tSegs = e.t.split(separator: "/").map(String.init)
                if sSegs.contains(r.from), tSegs.contains(r.to) {
                    violations.append(Violation(rule: r.name, s: e.s, t: e.t))
                }
            }
        }
    }

    func refreshViolations() { computeViolations() }

    // MARK: - 查询

    func node(_ p: String?) -> FNode? {
        guard let p else { return nil }
        return nodes[p]
    }

    func children(of dir: String) -> [FNode] {
        let kids = nodes.values.filter { P.parent($0.path, root: root) == dir }
        switch treeSort {
        case "name": return kids.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        case "mtime": return kids.sorted { ($0.mtime ?? .distantPast) > ($1.mtime ?? .distantPast) }
        default: return kids.sorted { $0.size > $1.size }
        }
    }

    func isInCycle(_ p: String) -> Bool {
        sccs.contains { $0.contains(p) }
    }

    func dominantColor(_ dir: String) -> NSColor {
        var cnt: [Int: Int] = [:]
        for f in files where P.isIn(f.path, dir) {
            if let c = communities[f.path] { cnt[c, default: 0] += 1 }
        }
        guard let best = cnt.max(by: { $0.value < $1.value })?.key else { return Theme.grey }
        return Theme.commColors[best % Theme.commColors.count]
    }

    func setProject(_ p: Project?) {
        filterPath = p?.path
        selected = nil
        tmPath = ""
    }

    func timeline(unit: String) -> [(String, Int, Int)] {
        timelineBuckets(unit: unit).map { ($0.label, $0.total, $0.bytes) }
    }

    /// 连续时间桶：空档补零，柱状图才连得起来
    func timelineBuckets(unit: String) -> [TlBucket] {
        let cal = Calendar.current
        let dated = files.compactMap { f -> (FNode, Date)? in f.mtime.map { (f, $0) } }
        guard !dated.isEmpty else { return [] }
        let dates = dated.map(\.1)
        guard let minD = dates.min(), let maxD = dates.max() else { return [] }

        var edges: [Date] = []
        if unit == "month" {
            var c = cal.date(from: cal.dateComponents([.year, .month], from: minD)) ?? minD
            let end = cal.date(from: cal.dateComponents([.year, .month], from: maxD)) ?? maxD
            while c <= end, edges.count < 40 {
                edges.append(c)
                c = cal.date(byAdding: .month, value: 1, to: c) ?? c.addingTimeInterval(86400 * 31)
            }
        } else if unit == "week" {
            var c = cal.dateInterval(of: .weekOfYear, for: minD)?.start ?? minD
            let end = cal.dateInterval(of: .weekOfYear, for: maxD)?.start ?? maxD
            while c <= end, edges.count < 60 {
                edges.append(c)
                c = cal.date(byAdding: .weekOfYear, value: 1, to: c) ?? c.addingTimeInterval(86400 * 7)
            }
        } else {
            var c = cal.startOfDay(for: minD)
            let end = cal.startOfDay(for: maxD)
            while c <= end, edges.count < 400 {
                edges.append(c)
                c = cal.date(byAdding: .day, value: 1, to: c) ?? c.addingTimeInterval(86400)
            }
        }
        guard !edges.isEmpty else { return [] }

        var out: [TlBucket] = []
        for (i, start) in edges.enumerated() {
            let end = i + 1 < edges.count ? edges[i + 1] : (cal.date(byAdding: unit == "month" ? .month : .day, value: 1, to: start) ?? start.addingTimeInterval(86400))
            let label: String
            if unit == "month" { label = Fmt.ym.string(from: start) }
            else if unit == "week" { label = Fmt.md.string(from: start) }
            else { label = Fmt.md.string(from: start) }
            out.append(TlBucket(key: label, label: label, start: start, end: end))
        }

        // 归桶
        for (f, d) in dated {
            var idx = edges.count - 1
            for (i, e) in edges.enumerated() where d >= e {
                idx = i
            }
            if d < edges[0] { idx = 0 }
            guard idx < out.count else { continue }
            out[idx].total += 1
            out[idx].bytes += f.size
            out[idx].kinds[f.kind, default: 0] += 1
            out[idx].files.append(f)
        }
        // 只保留有数据的一段（前后各留 1 个空桶做呼吸）
        var lo = 0, hi = out.count - 1
        while lo < out.count && out[lo].total == 0 { lo += 1 }
        while hi >= 0 && out[hi].total == 0 { hi -= 1 }
        guard lo <= hi else { return out }
        lo = max(0, lo - 1); hi = min(out.count - 1, hi + 1)
        // 日视图最多展示最近 60 桶，避免挤成一片
        if unit == "day", hi - lo > 59 { lo = hi - 59 }
        return Array(out[lo...hi])
    }

    // MARK: - 持久化

    /// 固定 suite：直接跑二进制（域 = 进程名）和 `open .app`（域 = bundle id）会写到两个地方，
    /// 用户看到的就是「拖进去的东西一重启就没了」。这里统一到一个域，并把旧域的值迁过来。
    static let store: UserDefaults = {
        let suite = UserDefaults(suiteName: "local.folderatlas") ?? .standard
        let legacy = UserDefaults(suiteName: "FolderAtlas")
        let keys = ["fa.projects", "fa.snapshots", "fa.rules", "fa.recent", "fa.lastFolder"]
        for k in keys where suite.object(forKey: k) == nil {
            if let v = legacy?.object(forKey: k) { suite.set(v, forKey: k) }
        }
        return suite
    }()

    private static let projKey = "fa.projects"
    private static let snapKey = "fa.snapshots"
    private static let lastKey = "fa.lastFolder"
    private static let ruleKey = "fa.rules"
    private static let recentKey = "fa.recent"

    func loadPersisted() {
        let d = Self.store
        if let data = d.data(forKey: Self.projKey),
           let v = try? JSONDecoder().decode([Project].self, from: data) {
            projects = v
        }
        if let data = d.data(forKey: Self.snapKey),
           let v = try? JSONDecoder().decode([Snapshot].self, from: data) {
            snapshots = v
        }
        if let data = d.data(forKey: Self.ruleKey),
           let v = try? JSONDecoder().decode([Rule].self, from: data), !v.isEmpty {
            rules = v
        }
        if let data = d.data(forKey: Self.recentKey),
           let v = try? JSONDecoder().decode([RecentFolder].self, from: data) {
            recent = v
        }
    }

    func saveProjects() {
        if let data = try? JSONEncoder().encode(projects) {
            Self.store.set(data, forKey: Self.projKey)
        }
    }

    func saveSnapshots() {
        if let data = try? JSONEncoder().encode(snapshots) {
            Self.store.set(data, forKey: Self.snapKey)
        }
    }

    func saveRules() {
        if let data = try? JSONEncoder().encode(rules) {
            Self.store.set(data, forKey: Self.ruleKey)
        }
    }

    /// 规则改完立刻重算违规与健康分，不等重新扫描
    func applyRules(_ new: [Rule]) {
        rules = new
        saveRules()
        computeViolations()
        computeStats()
        dataVersion += 1
    }

    func resetRules() {
        applyRules(Atlas.defaultRules)
    }

    // MARK: - 改动热度

    func loadChurn(url: URL) {
        churnGeneration += 1
        let gen = churnGeneration
        churn.removeAll()
        churnNote = ""
        let paths = files.map(\.path)
        guard !paths.isEmpty else { return }
        Churn.collect(dir: url, filePaths: paths) { [weak self] r in
            guard let self, self.churnGeneration == gen else { return }
            guard let r else { self.churnNote = ""; return }
            self.churn = r.stats
            self.churnNote = "git · \(r.commits) 次提交"
            if ProcessInfo.processInfo.arguments.contains("--dump") {
                print("[churn] files=\(r.stats.count) commits=\(r.commits)")
            }
            self.dataVersion += 1
        }
    }

    func rememberFolder(_ path: String) {
        Self.store.set(path, forKey: Self.lastKey)
    }

    var lastFolder: String? {
        Self.store.string(forKey: Self.lastKey)
    }

    // MARK: - 最近打开

    func saveRecent() {
        if let data = try? JSONEncoder().encode(recent) {
            Self.store.set(data, forKey: Self.recentKey)
        }
    }

    /// 打开一个目录就记一笔：同路径提到最前，最多留 10 条
    func recordRecent(path: String, name: String, files: Int) {
        recent.removeAll { $0.path == path }
        recent.insert(RecentFolder(path: path, name: name, files: files, date: Date()), at: 0)
        if recent.count > 10 { recent = Array(recent.prefix(10)) }
        saveRecent()
        dataVersion += 1
    }

    func removeRecent(_ path: String) {
        recent.removeAll { $0.path == path }
        saveRecent()
        dataVersion += 1
    }

    func addSnapshot() {
        guard !root.isEmpty else { return }
        snapshots.append(Snapshot(root: root, label: "快照 \(snapshots.count + 1)",
                                  date: Date(), files: stats.fileCount, dirs: stats.dirCount,
                                  bytes: stats.totalBytes, edges: stats.extracted, cycles: sccs.count))
        saveSnapshots()
    }
}
