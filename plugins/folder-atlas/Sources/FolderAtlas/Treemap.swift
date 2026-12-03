import Foundation

/// 矩形式树图布局。
/// 算法：Bruls / Huizing / van Wijk, "Squarified Treemaps" (2000) 的 worst-ratio 贪心。
/// 公式为论文原式，代码按 Swift 重写。
struct Tile: Identifiable {
    var id: String { node.path + "@\(level)" }
    let node: FNode
    let rect: CGRect
    let level: Int
    let canNest: Bool
}

enum Treemap {

    static func value(_ n: FNode, mode: String) -> Double {
        if mode == "count" { return n.isDir ? Double(n.count) : 1 }
        return Double(n.size)
    }

    /// 两级布局：外层是当前目录的直接子项，内层是足够大的子目录继续下钻。
    static func layout(atlas: Atlas, base: String, size: CGSize, mode: String) -> [Tile] {
        guard size.width > 8, size.height > 8 else { return [] }
        var out: [Tile] = []
        nest(atlas: atlas, dir: base, rect: CGRect(origin: .zero, size: size),
             level: 0, mode: mode, into: &out)
        return out
    }

    private static func nest(atlas: Atlas, dir: String, rect: CGRect,
                            level: Int, mode: String, into out: inout [Tile]) {
        let kids = atlas.children(of: dir)
            .map { ($0, value($0, mode: mode)) }
            .filter { $0.1 > 0 }
        guard !kids.isEmpty, rect.width >= 6, rect.height >= 6 else { return }

        let placed = squarify(kids, in: rect)
        for (node, r) in placed {
            let canNest = node.isDir && level + 1 < 3 && r.width > 90 && r.height > 64
            out.append(Tile(node: node, rect: r, level: level, canNest: canNest))
            if canNest {
                // 给父级标题留一条 20pt 的带子，子块不压字
                let inner = CGRect(x: r.minX + 2.5, y: r.minY + 20,
                                   width: max(4, r.width - 5), height: max(4, r.height - 22.5))
                nest(atlas: atlas, dir: node.path, rect: inner,
                     level: level + 1, mode: mode, into: &out)
            }
        }
    }

    /// squarified treemap：按 worst aspect ratio 决定换行时机
    static func squarify(_ items: [(FNode, Double)], in rect: CGRect) -> [(FNode, CGRect)] {
        var out: [(FNode, CGRect)] = []
        let total = items.reduce(0) { $0 + $1.1 }
        guard total > 0, rect.width > 0, rect.height > 0 else { return out }

        var rest = items.sorted { $0.1 > $1.1 }
        var x = rect.minX, y = rect.minY, w = rect.width, h = rect.height
        let scale = (w * h) / total

        while !rest.isEmpty {
            var row: [(FNode, Double)] = []
            var rowSum = 0.0
            let short = min(w, h)

            for it in rest {
                let area = it.1 * scale
                if row.isEmpty {
                    row.append(it); rowSum = area; continue
                }
                let before = worst(row.map { $0.1 * scale }, rowSum, short)
                let after = worst((row + [it]).map { $0.1 * scale }, rowSum + area, short)
                if after <= before { row.append(it); rowSum += area } else { break }
            }

            let horiz = w >= h
            // 行厚不超过剩余空间，最后一行不会被挤到容器外
            let thick = min(horiz ? h : w, rowSum / max(0.0001, horiz ? w : h))
            var off = 0.0
            for it in row {
                let len = (it.1 * scale) / max(0.0001, thick)
                if horiz {
                    out.append((it.0, CGRect(x: x + off, y: y, width: len, height: thick)))
                } else {
                    out.append((it.0, CGRect(x: x, y: y + off, width: thick, height: len)))
                }
                off += len
            }
            if horiz { y += thick; h -= thick } else { x += thick; w -= thick }
            rest.removeFirst(row.count)
            if w <= 0.5 || h <= 0.5 { break }
        }
        return out
    }

    /// 论文里的 worst ratio：max(side²·max/sum², sum²/(side²·min))
    private static func worst(_ areas: [Double], _ sum: Double, _ side: Double) -> Double {
        guard !areas.isEmpty, sum > 0, side > 0,
              let mx = areas.max(), let mn = areas.min(), mn > 0 else { return .infinity }
        let s2 = sum * sum, side2 = side * side
        return max(side2 * mx / s2, s2 / (side2 * mn))
    }
}
