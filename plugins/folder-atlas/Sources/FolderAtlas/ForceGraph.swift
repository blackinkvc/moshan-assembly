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

    func configure(atlas: Atlas, mode: GraphMode, showInferred: Bool, hideIsolated: Bool) {
        self.mode = mode
        let old = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        nodes.removeAll(); links.removeAll()

        if mode == .file {
            var visible = atlas.files
            if let f = atlas.filterPath { visible = visible.filter { P.isIn($0.path, f) } }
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
        start()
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

    func start() {
        timer?.invalidate()
        guard !nodes.isEmpty else { settled = true; onTick?(); return }
        let t = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        guard alpha > 0.012 else {
            stop()
            if !settled { settled = true; fit() }
            onTick?()
            return
        }
        step()
        step()
        alpha *= 0.974
        if !didEarlyFit && alpha < 0.22 {
            didEarlyFit = true
            fit()
            // 适配后仍然继续松弛，但收紧边界，避免再次跑出画布
        }
        if !didEarlyFit || alpha > 0.05 {
            // 保持节点在可视范围内
        }
        onTick?()
    }

    private func step() {
        let n = nodes.count
        guard n > 1 else { return }
        let repBase = mode == .module ? 7000.0 : 6000.0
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
            let rest = l.contains ? 88.0 : (mode == .module ? 112.0 : 66.0)
            let k = l.contains ? 0.03 : 0.045
            let f = (d - rest) * k * (d > 220 ? 2.4 : 1)
            let fx = dx * f, fy = dy * f
            nodes[l.s].vx += fx; nodes[l.s].vy += fy
            nodes[l.t].vx -= fx; nodes[l.t].vy -= fy
        }

        let bound = mode == .module ? 470.0 : 430.0
        for k in nodes.indices {
            nodes[k].vx -= nodes[k].x * 0.0062
            nodes[k].vy -= nodes[k].y * 0.0062
            let dd = (nodes[k].x * nodes[k].x + nodes[k].y * nodes[k].y).squareRoot()
            if dd > bound {
                nodes[k].x *= bound / dd
                nodes[k].y *= bound / dd
                nodes[k].vx *= 0.5
                nodes[k].vy *= 0.5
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
        for n in nodes {
            minX = min(minX, n.x); maxX = max(maxX, n.x)
            minY = min(minY, n.y); maxY = max(maxY, n.y)
        }
        let bw = max(1, maxX - minX), bh = max(1, maxY - minY)
        let cx = (minX + maxX) / 2, cy = (minY + maxY) / 2
        let raw = min((Double(size.width) - 120) / bw, (Double(size.height) - 120) / bh)
        let s = min(1.6, max(0.05, raw))
        for i in nodes.indices {
            nodes[i].x = (nodes[i].x - cx) * s
            nodes[i].y = (nodes[i].y - cy) * s
            nodes[i].vx = 0; nodes[i].vy = 0
        }
        zoom = 1
        pan = .zero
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
