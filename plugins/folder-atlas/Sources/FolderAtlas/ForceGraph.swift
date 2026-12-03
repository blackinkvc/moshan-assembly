import AppKit
import Foundation

/// 力导向模拟（Fruchterman-Reingold 骨架，Swift 重写，参数自有）
final class GraphEngine {

    struct Node {
        let id: String
        let label: String
        let isDir: Bool
        let root: Bool
        let kind: FileKind
        let ext: String
        let size: Double
        var deg = 0
        var x = 0.0
        var y = 0.0
        var vx = 0.0
        var vy = 0.0
        var r = 6.0
        var color: NSColor = Theme.grey
        var paths: [String] = []
    }

    struct Link {
        let s: Int
        let t: Int
        let inferred: Bool
        let contains: Bool
    }

    var nodes: [Node] = []
    var links: [Link] = []
    var alpha = 0.0
    var zoom = 1.0
    var pan = CGPoint.zero
    var size = CGSize.zero
    var mode: GraphMode = .file
    var onTick: (() -> Void)?
    var settled = false
    private var didEarlyFit = false

    private var timer: Timer?

    deinit { timer?.invalidate() }

    // MARK: 构型

    func configure(atlas: Atlas, mode: GraphMode, showInferred: Bool, hideIsolated: Bool,
                   focus: String? = nil, hops: Int = 0) {
        self.mode = mode
        let old = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        nodes.removeAll(); links.removeAll()

        if mode == .file {
            var visible = atlas.files
            if let f = atlas.filterPath { visible = visible.filter { P.isIn($0.path, f) } }
            // 局部模式：只保留以 focus 为中心 hops 跳内的子图
            // 局部模式：只保留以 focus 为中心 hops 跳内的子图
            // focus 可能是绝对路径（外部传参）或相对路径（界面点击），这里统一对齐到扫描结果
            var focusPath = focus
            if let fo = focusPath, !atlas.files.contains(where: { $0.path == fo }) {
                focusPath = atlas.files.first { fo.hasSuffix("/" + $0.path) }?.path
                    ?? atlas.files.first { $0.path == (fo as NSString).lastPathComponent }?.path
                    ?? fo
            }
            if let focus = focusPath, hops > 0 {
                var keep: Set<String> = [focus]
                var frontier: [String] = [focus]
                for _ in 0..<hops {
                    var next: [String] = []
                    for e in atlas.edges {
                        if keep.contains(e.s), !keep.contains(e.t) {
                            keep.insert(e.t); next.append(e.t)
                        }
                        if keep.contains(e.t), !keep.contains(e.s) {
                            keep.insert(e.s); next.append(e.s)
                        }
                    }
                    frontier = next
                    if frontier.isEmpty { break }
                }
                let narrowed = visible.filter { keep.contains($0.path) }
                // 兜底：过滤后如果什么都不剩，就退回全量，别给一张空画布
                if !narrowed.isEmpty { visible = narrowed }
            }
            if hideIsolated {
                visible = visible.filter { (atlas.deg[$0.path] ?? 0) > 0 || atlas.selected == $0.path }
            }
            var idx: [String: Int] = [:]
            for (i, f) in visible.enumerated() {
                idx[f.path] = i
                let o = old[f.path]
                nodes.append(Node(id: f.path, label: f.name, isDir: false, root: false,
                                  kind: f.kind, ext: f.ext, size: Double(f.size),
                                  deg: atlas.deg[f.path] ?? 0,
                                  x: o?.x ?? 0, y: o?.y ?? 0,
                                  color: ExtColor.of(f)))
            }
            var seen = Set<String>()
            for e in atlas.edges {
                if e.inferred && !showInferred { continue }
                guard let s = idx[e.s], let t = idx[e.t] else { continue }
                let k = "\(s)-\(t)"
                if !seen.insert(k).inserted { continue }
                links.append(Link(s: s, t: t, inferred: e.inferred, contains: false))
            }
        } else {
            var group: [String: [String]] = [:]
            for f in atlas.files {
                if let fp = atlas.filterPath, !P.isIn(f.path, fp) { continue }
                let segs = f.path.split(separator: "/").map(String.init)
                let key = segs.count <= 2 ? P.dirOf(f.path) : segs.prefix(2).joined(separator: "/")
                group[key.isEmpty ? atlas.root : key, default: []].append(f.path)
            }
            var idx: [String: Int] = [:]
            for (i, k) in group.keys.sorted().enumerated() {
                idx[k] = i
                let fs = group[k] ?? []
                let bytes = fs.reduce(0.0) { $0 + Double(atlas.nodes[$1]?.size ?? 0) }
                let o = old[k]
                nodes.append(Node(id: k, label: k, isDir: true, root: false,
                                  kind: .other, ext: "", size: bytes, deg: 0,
                                  x: o?.x ?? 0, y: o?.y ?? 0,
                                  color: Theme.amber, paths: fs))
            }
            var agg: [String: Bool] = [:]
            for e in atlas.edges {
                if e.inferred && !showInferred { continue }
                guard let s = idx[e.s], let t = idx[e.t], s != t else { continue }
                let k = "\(s)-\(t)"
                agg[k] = (agg[k] ?? false) || e.inferred
            }
            for (k, inf) in agg {
                let parts = k.split(separator: "-").compactMap { Int($0) }
                guard parts.count == 2 else { continue }
                links.append(Link(s: parts[0], t: parts[1], inferred: inf, contains: false))
            }
            for (i, n) in nodes.enumerated() where n.id != atlas.root {
                if let p = idx[P.dirOf(n.id)], p != i {
                    links.append(Link(s: p, t: i, inferred: false, contains: true))
                }
            }
            if idx[atlas.root] == nil {
                nodes.append(Node(id: atlas.root, label: atlas.root, isDir: true, root: true,
                                  kind: .other, ext: "", size: 1, deg: 0,
                                  color: Theme.ink))
                let ri = nodes.count - 1
                idx[atlas.root] = ri
                for (i, n) in nodes.enumerated() where !n.root {
                    if idx[P.dirOf(n.id)] == nil {
                        links.append(Link(s: ri, t: i, inferred: false, contains: true))
                    }
                }
            }
        }

        var degree = [Int](repeating: 0, count: nodes.count)
        for l in links { degree[l.s] += 1; degree[l.t] += 1 }
        let maxDeg = max(1, degree.max() ?? 1)
        let maxSize = max(1.0, nodes.map(\.size).max() ?? 1)
        for i in nodes.indices {
            nodes[i].deg = degree[i]
            let base = mode == .module ? 8.0 : 4.5
            let r = base
                + (nodes[i].size / maxSize).squareRoot() * (mode == .module ? 12 : 8)
                + (Double(degree[i]) / Double(maxDeg)).squareRoot() * (mode == .module ? 6 : 5)
            nodes[i].r = min(mode == .module ? 26 : 17, max(mode == .module ? 9 : 4.5, r))
            if nodes[i].x == 0 && nodes[i].y == 0 {
                let ang = Double(i) / Double(max(1, nodes.count)) * .pi * 2
                let rad = 90 + Double(i + 1).squareRoot() * (mode == .module ? 26 : 17)
                nodes[i].x = cos(ang) * rad
                nodes[i].y = sin(ang) * rad * 0.78
            }
        }
        applyColors(atlas: atlas, mode: atlas.colorMode)
        alpha = 1
        settled = false
        didEarlyFit = false
        zoom = 1
        pan = .zero
        relax()
    }

    func applyColors(atlas: Atlas, mode: String) {
        for i in nodes.indices {
            let n = nodes[i]
            if mode == "kind" {
                nodes[i].color = n.isDir
                    ? (n.root ? Theme.ink : Theme.amber)
                    : (ExtColor.table[n.ext] ?? n.kind.color)
            } else if mode == "risk" {
                let base = n.paths.isEmpty ? [n.id] : n.paths
                if base.contains(where: { p in atlas.sccs.contains { $0.contains(p) } }) {
                    nodes[i].color = Theme.red
                } else if base.contains(where: { p in atlas.stats.isolated.contains { $0.path == p } }) {
                    nodes[i].color = Theme.grey
                } else {
                    nodes[i].color = Theme.green
                }
            } else {
                let src = n.paths.first ?? n.id
                let c = atlas.communities[src] ?? 0
                nodes[i].color = Theme.commColors[c % Theme.commColors.count]
            }
        }
        onTick?()
    }

    // MARK: 物理

    func start() { relax() }

    /// 一次性把布局算完：同步收敛 + 归一化，切页/切局部时不会先挤成一团再慢慢散开
    private func relax() {
        timer?.invalidate(); timer = nil
        guard !nodes.isEmpty else { settled = true; onTick?(); return }
        if size.width < 20 || size.height < 20 {
            size = CGSize(width: 760, height: 600)
        }
        let n = nodes.count
        let steps = n <= 240 ? 420 : (n <= 700 ? 260 : (n <= 1400 ? 170 : 110))
        var count = 0
        while alpha > 0.012 && count < steps {
            step(); step(); step()
            alpha *= 0.958
            count += 1
        }
        alpha = 0
        settled = true
        compact()
        fit()
        if ProcessInfo.processInfo.arguments.contains("--dump") {
            print("[relax] n=\(n) steps=\(count) settled=\(settled) size=\(Int(size.width))x\(Int(size.height))")
            for nb in nodes.prefix(4) {
                print("   node \(nb.label) x=\(String(format: "%.1f", nb.x)) y=\(String(format: "%.1f", nb.y)) r=\(String(format: "%.1f", nb.r))")
            }
        }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    /// 收敛后收拾离群叶子：几个度=1 的点飞在椭圆边缘，会把包围盒撑大，
    /// fit 之后主体被压成正中间一小团。这里把它们拉回主簇附近再归一化。
    private func compact() {
        let n = nodes.count
        guard n > 3 else { return }
        var cx = 0.0, cy = 0.0
        for nb in nodes { cx += nb.x; cy += nb.y }
        cx /= Double(n); cy /= Double(n)
        let (halfW, halfH) = ellipse()
        let limit = 0.40 * min(halfW, halfH)
        for i in nodes.indices where nodes[i].deg <= 1 {
            let dx = nodes[i].x - cx, dy = nodes[i].y - cy
            let d = (dx * dx + dy * dy).squareRoot()
            guard d > limit else { continue }
            nodes[i].x = cx + dx / d * limit
            nodes[i].y = cy + dy / d * limit
            nodes[i].vx = 0; nodes[i].vy = 0
        }
    }

    private func ellipse() -> (Double, Double) {
        (max(70.0, (Double(size.width) / 2 - 54) * 0.86),
         max(70.0, (Double(size.height) / 2 - 42) * 0.86))
    }

    private func step() {
        let n = nodes.count
        guard n > 1 else { return }
        let repBase = mode == .module ? 2600.0 : 1500.0
        let stride = n > 1200 ? 2 : 1

        var i = 0
        while i < n {
            var j = i + 1
            while j < n {
                var dx = nodes[i].x - nodes[j].x
                var dy = nodes[i].y - nodes[j].y
                var d2 = dx * dx + dy * dy
                if d2 < 1 {
                    dx = Double.random(in: -1...1); dy = Double.random(in: -1...1); d2 = 1
                }
                let d = d2.squareRoot()
                let rep = repBase / d2
                let fx = dx / d * rep, fy = dy / d * rep
                nodes[i].vx += fx; nodes[i].vy += fy
                nodes[j].vx -= fx; nodes[j].vy -= fy
                j += stride
            }
            i += 1
        }

        for l in links {
            var dx = nodes[l.t].x - nodes[l.s].x
            var dy = nodes[l.t].y - nodes[l.s].y
            let d = max(1, (dx * dx + dy * dy).squareRoot())
            dx /= d; dy /= d
            let rest = l.contains ? 82.0 : (mode == .module ? 104.0 : 56.0)
            let k = l.contains ? 0.05 : 0.085
            let f = (d - rest) * k * (d > 220 ? 2.4 : 1)
            let fx = dx * f, fy = dy * f
            nodes[l.s].vx += fx; nodes[l.s].vy += fy
            nodes[l.t].vx -= fx; nodes[l.t].vy -= fy
        }

        // 椭圆边界：按画布尺寸取，整图始终在画面内，且形状不会被拉成一条
        let (halfW, halfH) = ellipse()
        for k in nodes.indices {
            // 叶子节点向心更强，避免被斥力甩到画布边缘
            let pull = nodes[k].deg <= 1 ? 0.030 : 0.011
            nodes[k].vx -= nodes[k].x * pull
            nodes[k].vy -= nodes[k].y * pull
            let nx = nodes[k].x / halfW, ny = nodes[k].y / halfH
            let d = (nx * nx + ny * ny).squareRoot()
            if d > 1 {
                nodes[k].x /= d
                nodes[k].y /= d
                nodes[k].vx *= 0.35
                nodes[k].vy *= 0.35
            }
            nodes[k].vx *= 0.86; nodes[k].vy *= 0.86
            nodes[k].x += nodes[k].vx * 0.8
            nodes[k].y += nodes[k].vy * 0.8
        }
    }

    /// 坐标归一化到画布：幂等，比反复调 zoom 稳
    func fit() {
        guard !nodes.isEmpty, size.width > 10, size.height > 10 else { return }
        var minX = Double.infinity, maxX = -Double.infinity
        var minY = Double.infinity, maxY = -Double.infinity
        var maxR = 6.0
        for n in nodes {
            // 包围盒要含节点半径，否则圆点会被裁掉
            maxR = max(maxR, n.r)
            minX = min(minX, n.x - n.r); maxX = max(maxX, n.x + n.r)
            minY = min(minY, n.y - n.r); maxY = max(maxY, n.y + n.r)
        }
        let pad = 26.0 + maxR
        let bw = max(1, maxX - minX), bh = max(1, maxY - minY)
        let cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
        let availW = max(80, Double(size.width) - pad * 2)
        let availH = max(80, Double(size.height) - pad * 2 - 14)
        let raw = min(availW / bw, availH / bh)
        let s = min(6.0, max(0.05, raw))
        for i in nodes.indices {
            nodes[i].x = (nodes[i].x - cx) * s
            nodes[i].y = (nodes[i].y - cy) * s
            nodes[i].vx = 0; nodes[i].vy = 0
        }
        zoom = 1
        pan = .zero
        if ProcessInfo.processInfo.arguments.contains("--dump") {
            print("[fit] size=\(Int(size.width))x\(Int(size.height)) bbox=\(Int(bw))x\(Int(bh)) s=\(String(format: "%.2f", s))")
        }
        onTick?()
    }

    // MARK: 命中

    func hit(_ point: CGPoint) -> Int? {
        var best: (Int, Double)?
        for (i, n) in nodes.enumerated() {
            let dx = Double(point.x) - n.x
            let dy = Double(point.y) - n.y
            let d = (dx * dx + dy * dy).squareRoot()
            if d <= max(8, n.r + 5) {
                if best == nil || d < best!.1 { best = (i, d) }
            }
        }
        return best?.0
    }
}
