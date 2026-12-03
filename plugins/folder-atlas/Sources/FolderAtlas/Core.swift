import AppKit
import Foundation

// MARK: - 基础类型

enum FileKind: String, CaseIterable {
    case code, doc, config, style, media, data, other

    var label: String {
        switch self {
        case .code: "代码"
        case .doc: "文档"
        case .config: "配置"
        case .style: "样式"
        case .media: "媒体"
        case .data: "数据"
        case .other: "其他"
        }
    }

    var color: NSColor {
        switch self {
        case .code: Theme.blue
        case .doc: Theme.green
        case .config: Theme.amber
        case .style: Theme.ochre
        case .media: Theme.violet
        case .data: Theme.teal
        case .other: Theme.grey
        }
    }
}

struct FNode: Hashable {
    let path: String
    let name: String
    let isDir: Bool
    var size: Int
    var mtime: Date?
    let ext: String
    var loc: Int
    var depth: Int
    var kind: FileKind
    var count: Int = 0
}

struct FEdge: Hashable {
    let s: String
    let t: String
    let inferred: Bool
}

/// 时间线的一个区间（月 / 周 / 日），空区间也会保留，柱子才连续
struct TlBucket: Identifiable {
    let key: String
    let label: String
    let start: Date
    let end: Date
    var total = 0
    var bytes = 0
    var kinds: [FileKind: Int] = [:]
    var files: [FNode] = []
    var id: String { key + "|" + start.timeIntervalSince1970.description }
}

struct Community {
    let id: Int
    let paths: [String]
    let size: Int
    let dominantDir: String
    var color: NSColor { Theme.commColors[id % Theme.commColors.count] }
}

struct Rule: Codable {
    var name: String
    var from: String
    var to: String
    var on: Bool = true
}

struct Violation {
    let rule: String
    let s: String
    let t: String
}

struct KindStat {
    let kind: FileKind
    let count: Int
    let bytes: Int
}

struct HubStat {
    let node: FNode
    let degree: Int
}

struct Snapshot: Codable {
    var id = UUID()
    let root: String
    let label: String
    let date: Date
    let files: Int
    let dirs: Int
    let bytes: Int
    let edges: Int
    let cycles: Int
}

/// 最近打开过的目录：拖进来、选进来、命令面板打开都记一份，重启后不丢
struct RecentFolder: Codable, Hashable {
    var path: String
    var name: String
    var files: Int = 0
    var date: Date = Date()
}

struct Project: Codable, Hashable {
    var id = UUID()
    var name: String
    var path: String
    var status: String = "进行中"
    var progress: Double = 0.5
    var tags: [String] = []
    var note: String = ""
}

// MARK: - 路径工具

enum P {
    static func dirOf(_ path: String) -> String {
        guard let i = path.lastIndex(of: "/") else { return "" }
        return String(path[path.startIndex..<i])
    }

    static func base(_ path: String) -> String {
        guard let i = path.lastIndex(of: "/") else { return path }
        return String(path[path.index(after: i)...])
    }

    static func ext(_ name: String) -> String {
        guard let i = name.lastIndex(of: "."), i != name.startIndex else { return "" }
        return String(name[i...]).lowercased()
    }

    static func stem(_ name: String) -> String {
        guard let i = name.lastIndex(of: "."), i != name.startIndex else { return name }
        return String(name[name.startIndex..<i])
    }

    static func depth(_ path: String) -> Int { path.split(separator: "/").count }

    static func parent(_ path: String, root: String) -> String? {
        if path.isEmpty || path == root { return nil }
        if path.contains("/") {
            let d = dirOf(path)
            return d.isEmpty ? root : d
        }
        return root
    }

    static func isIn(_ path: String, _ dir: String?) -> Bool {
        guard let dir, !dir.isEmpty else { return true }
        return path == dir || path.hasPrefix(dir + "/")
    }

    static func join(_ a: String, _ b: String) -> String {
        if a.isEmpty { return b }
        if b.isEmpty { return a }
        return a + "/" + b
    }

    static func normalize(_ path: String) -> String {
        var out: [String] = []
        for seg in path.split(separator: "/") {
            if seg == "." { continue }
            if seg == ".." { if !out.isEmpty { out.removeLast() }; continue }
            out.append(String(seg))
        }
        return out.joined(separator: "/")
    }
}

// MARK: - 格式化

enum Fmt {
    static func size(_ b: Int?) -> String {
        guard let b else { return "—" }
        if b < 1024 { return "\(b) B" }
        if b < 1_048_576 { return String(format: b < 10_240 ? "%.1f KB" : "%.0f KB", Double(b) / 1024) }
        if b < 1_073_741_824 { return String(format: b < 10_485_760 ? "%.2f MB" : "%.1f MB", Double(b) / 1_048_576) }
        return String(format: "%.2f GB", Double(b) / 1_073_741_824)
    }

    static func num(_ n: Int) -> String {
        n >= 10_000 ? String(format: "%.1fk", Double(n) / 1000) : String(n)
    }

    static let ymd: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f
    }()
    static let ym: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM"; return f
    }()
    static let md: DateFormatter = {
        let f = DateFormatter(); f.dateFormat = "MM-dd"; return f
    }()

    static func date(_ d: Date?) -> String { d.map { ymd.string(from: $0) } ?? "—" }

    /// 相对时间，卡片里比完整日期好读
    static func ago(_ d: Date?) -> String {
        guard let d else { return "—" }
        let s = -d.timeIntervalSinceNow
        if s < 60 { return "刚刚" }
        if s < 3600 { return "\(Int(s / 60)) 分钟前" }
        if s < 86400 { return "\(Int(s / 3600)) 小时前" }
        if s < 86400 * 7 { return "\(Int(s / 86400)) 天前" }
        return ymd.string(from: d)
    }
    static func month(_ d: Date) -> String { ym.string(from: d) }
}

// MARK: - 主题

enum Theme {
    static let paper    = NSColor(srgbRed: 0.980, green: 0.976, blue: 0.965, alpha: 1)
    static let panel    = NSColor.white
    static let ink      = NSColor(srgbRed: 0.133, green: 0.145, blue: 0.165, alpha: 1)
    static let ink2     = NSColor(srgbRed: 0.373, green: 0.396, blue: 0.424, alpha: 1)
    static let ink3     = NSColor(srgbRed: 0.573, green: 0.596, blue: 0.627, alpha: 1)
    static let line     = NSColor(srgbRed: 0.886, green: 0.867, blue: 0.820, alpha: 1)
    static let lineSoft = NSColor(srgbRed: 0.937, green: 0.925, blue: 0.894, alpha: 1)

    static let amber  = NSColor(srgbRed: 0.659, green: 0.455, blue: 0.102, alpha: 1)
    static let ochre  = NSColor(srgbRed: 0.753, green: 0.541, blue: 0.165, alpha: 1)
    static let green  = NSColor(srgbRed: 0.184, green: 0.435, blue: 0.369, alpha: 1)
    static let teal   = NSColor(srgbRed: 0.227, green: 0.431, blue: 0.549, alpha: 1)
    static let blue   = NSColor(srgbRed: 0.227, green: 0.353, blue: 0.549, alpha: 1)
    static let violet = NSColor(srgbRed: 0.416, green: 0.325, blue: 0.565, alpha: 1)
    static let grey   = NSColor(srgbRed: 0.573, green: 0.596, blue: 0.627, alpha: 1)
    static let red    = NSColor(srgbRed: 0.706, green: 0.278, blue: 0.180, alpha: 1)

    static let commColors: [NSColor] = [
        NSColor(srgbRed: 0.227, green: 0.353, blue: 0.549, alpha: 1),
        NSColor(srgbRed: 0.184, green: 0.435, blue: 0.369, alpha: 1),
        NSColor(srgbRed: 0.659, green: 0.455, blue: 0.102, alpha: 1),
        NSColor(srgbRed: 0.416, green: 0.325, blue: 0.565, alpha: 1),
        NSColor(srgbRed: 0.706, green: 0.278, blue: 0.180, alpha: 1),
        NSColor(srgbRed: 0.227, green: 0.431, blue: 0.549, alpha: 1),
        NSColor(srgbRed: 0.306, green: 0.420, blue: 0.200, alpha: 1),
        NSColor(srgbRed: 0.549, green: 0.353, blue: 0.227, alpha: 1),
    ]

    static func mono(_ size: CGFloat, _ weight: NSFont.Weight = .regular) -> NSFont {
        NSFont.monospacedSystemFont(ofSize: size, weight: weight)
    }

    static func sans(_ size: CGFloat, _ weight: NSFont.Weight = .regular) -> NSFont {
        NSFont.systemFont(ofSize: size, weight: weight)
    }
}

extension NSColor {
    convenience init(hex: UInt32) {
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
                  green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255,
                  alpha: 1)
    }
}

enum ExtColor {
    static let table: [String: NSColor] = [
        ".py": NSColor(hex: 0x3A5A8C), ".js": NSColor(hex: 0x6A5390), ".mjs": NSColor(hex: 0x75619C),
        ".cjs": NSColor(hex: 0x75619C), ".ts": NSColor(hex: 0x3E7C8A), ".tsx": NSColor(hex: 0x3E7C8A),
        ".jsx": NSColor(hex: 0x6A5390), ".go": NSColor(hex: 0x3E7C8A), ".rs": NSColor(hex: 0x8C5A3A),
        ".swift": NSColor(hex: 0xC25A28), ".java": NSColor(hex: 0x8C5A3A), ".sh": NSColor(hex: 0x4E6B33),
        ".command": NSColor(hex: 0x4E6B33), ".html": NSColor(hex: 0xB4472E), ".htm": NSColor(hex: 0xB4472E),
        ".css": NSColor(hex: 0xA8741A), ".scss": NSColor(hex: 0xA8741A), ".json": NSColor(hex: 0xC08A2A),
        ".toml": NSColor(hex: 0xC08A2A), ".yaml": NSColor(hex: 0xC08A2A), ".yml": NSColor(hex: 0xC08A2A),
        ".md": NSColor(hex: 0x2F6F5E), ".txt": NSColor(hex: 0x5C8A7C), ".sql": NSColor(hex: 0x3A6E8C),
        ".svg": NSColor(hex: 0xB4472E), ".xml": NSColor(hex: 0x8A7C5C),
    ]

    static func of(_ node: FNode) -> NSColor {
        table[node.ext] ?? node.kind.color
    }
}
