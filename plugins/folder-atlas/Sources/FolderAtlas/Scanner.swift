import Foundation

/// 目录扫描：手写遍历 + 正则抽取引用，不依赖任何第三方解析器。
/// 说明：这是「正则近似」，不是 AST。复杂跨语言引用会漏，属于已知边界。
enum Scanner {

    static let skipNames: Set<String> = [
        ".git", "node_modules", "__pycache__", "dist", "build", ".next", ".nuxt",
        ".venv", "venv", "target", "vendor", "coverage", "Pods", ".gradle",
        ".idea", ".vscode", ".workbuddy", ".build", ".DS_Store", "DerivedData",
    ]

    static let textExts: Set<String> = [
        ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".htm",
        ".css", ".scss", ".json", ".md", ".txt", ".toml", ".yaml", ".yml",
        ".sh", ".c", ".h", ".cpp", ".go", ".rs", ".java", ".rb", ".php",
        ".sql", ".vue", ".svelte", ".xml", ".swift",
    ]

    static let probeExts = [
        "", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json",
        ".swift", ".py", ".css", ".scss", ".html", ".md",
    ]

    struct Result {
        var root: String
        var nodes: [FNode]
        var edges: [(String, String)]
        var truncated: Bool
        var elapsed: TimeInterval
    }

    // MARK: 遍历

    static func scan(url: URL, progress: @escaping (Int, String) -> Void) -> Result {
        let t0 = Date()
        let fm = FileManager.default
        let root = url.lastPathComponent
        // /tmp 这种目录会被解析成 /private/tmp，enumerator 回的是真实路径，
        // 只拿 url.path 做前缀剥离会把整棵树都当成「外部路径」丢掉。
        // URL.resolvingSymlinksInPath 不会把 /tmp -> /private/tmp 这种系统链接解开，用 realpath
        let base: String = {
            let raw = url.standardizedFileURL.path
            var buf = [CChar](repeating: 0, count: Int(PATH_MAX))
            if let p = raw.withCString({ realpath($0, &buf) }) { return String(cString: p) }
            return raw
        }()
        let baseComps = base.split(separator: "/")
        let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey,
                                      .contentModificationDateKey, .isSymbolicLinkKey]

        var nodes: [FNode] = []
        var filePaths = Set<String>()
        var textJobs: [(String, String)] = []   // (相对路径, 绝对路径)
        var truncated = false
        let maxFiles = 40_000
        var counter = 0

        let scanURL = URL(fileURLWithPath: base, isDirectory: true)
        guard let en = fm.enumerator(at: scanURL, includingPropertiesForKeys: keys,
                                     options: [.skipsHiddenFiles], errorHandler: { _, _ in true })
        else {
            return Result(root: root, nodes: [], edges: [], truncated: false,
                          elapsed: Date().timeIntervalSince(t0))
        }

        for case let item as URL in en {
            let name = item.lastPathComponent
            if skipNames.contains(name) {
                en.skipDescendants()
                continue
            }
            let rv = try? item.resourceValues(forKeys: Set(keys))
            if rv?.isSymbolicLink == true { continue }

            var rel = item.path
            if rel.hasPrefix(base + "/") {
                rel = String(rel.dropFirst(base.count + 1))
            } else if rel == base {
                continue
            } else {
                let ic = rel.split(separator: "/")
                guard ic.count > baseComps.count, ic.starts(with: baseComps) else { continue }
                rel = ic.dropFirst(baseComps.count).joined(separator: "/")
            }
            if rel.isEmpty || rel.hasPrefix("/") { continue }

            if rv?.isDirectory == true {
                nodes.append(FNode(path: rel, name: name, isDir: true, size: 0,
                                   mtime: rv?.contentModificationDate, ext: "", loc: 0,
                                   depth: P.depth(rel), kind: .other))
                if P.depth(rel) > 28 { en.skipDescendants() }
                continue
            }

            counter += 1
            if counter % 400 == 0 { progress(counter, rel) }
            if counter > maxFiles { truncated = true; break }

            let size = rv?.fileSize ?? 0
            let ext = P.ext(name)
            let kind = kindOf(ext: ext, name: name)
            nodes.append(FNode(path: rel, name: name, isDir: false, size: size,
                               mtime: rv?.contentModificationDate, ext: ext, loc: 0,
                               depth: P.depth(rel), kind: kind))
            filePaths.insert(rel)

            if textExts.contains(ext), size > 0, size < 220_000 {
                textJobs.append((rel, item.path))
            }
        }

        // 文本引用抽取（只对文本类、体积合理的文件）
        let pathSet = filePaths
        var byStem: [String: [String]] = [:]
        for p in pathSet {
            byStem[P.stem(P.base(p)), default: []].append(p)
        }

        var edges: [(String, String)] = []
        var seen = Set<String>()
        var done = 0

        for (rel, abs) in textJobs {
            done += 1
            if done % 200 == 0 { progress(counter, rel) }
            guard let text = try? String(contentsOfFile: abs, encoding: .utf8) else { continue }
            for spec in references(in: text, ext: P.ext(rel), name: P.base(rel)) {
                guard let target = resolve(spec, from: rel, pathSet: pathSet, byStem: byStem)
                else { continue }
                if target == rel { continue }
                let key = rel + "→" + target
                if seen.insert(key).inserted { edges.append((rel, target)) }
            }
        }

        progress(counter, "完成")
        return Result(root: root, nodes: nodes, edges: edges, truncated: truncated,
                      elapsed: Date().timeIntervalSince(t0))
    }

    static func kindOf(ext: String, name: String) -> FileKind {
        switch ext {
        case ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".go", ".rs",
             ".swift", ".java", ".c", ".h", ".cpp", ".rb", ".php", ".sh",
             ".command", ".vue", ".svelte", ".lua", ".kt", ".scala":
            return .code
        case ".md", ".txt", ".rst", ".pdf", ".doc", ".docx", ".adoc":
            return .doc
        case ".json", ".toml", ".yaml", ".yml", ".ini", ".plist", ".env", ".conf":
            return .config
        case ".css", ".scss", ".sass", ".less":
            return .style
        case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp4", ".mov",
             ".mp3", ".wav", ".ico", ".ttf", ".woff", ".woff2", ".heic":
            return .media
        case ".sql", ".csv", ".tsv", ".db", ".sqlite", ".parquet":
            return .data
        default:
            return name.hasPrefix(".") ? .config : .other
        }
    }

    // MARK: 引用抽取

    private static let jsRe = try! NSRegularExpression(
        pattern: #"(?:from|require\s*\(|import\s*\()\s*['"]([^'"\n]+)['"]"#)
    private static let pyFromRe = try! NSRegularExpression(
        pattern: #"^\s*from\s+([A-Za-z_][\w\.]*)\s+import"#, options: [.anchorsMatchLines])
    private static let pyImportRe = try! NSRegularExpression(
        pattern: #"^\s*import\s+([A-Za-z_][\w\.]*)"#, options: [.anchorsMatchLines])
    private static let htmlRe = try! NSRegularExpression(
        pattern: #"(?:href|src)\s*=\s*["']([^"'\n]+)["']"#)
    private static let mdRe = try! NSRegularExpression(
        pattern: #"\]\(\s*<?([^)>\s]+)>?\s*\)"#)
    private static let cssRe = try! NSRegularExpression(
        pattern: #"@import\s+(?:url\()?["']([^"')]+)["']"#)

    static func references(in text: String, ext: String, name: String) -> [String] {
        let ns = text as NSString
        let range = NSRange(location: 0, length: ns.length)
        var out: [String] = []

        func grab(_ re: NSRegularExpression, _ group: Int = 1) {
            for m in re.matches(in: text, options: [], range: range) {
                if m.numberOfRanges > group {
                    let s = ns.substring(with: m.range(at: group))
                    if !s.isEmpty { out.append(s) }
                }
            }
        }

        switch ext {
        case ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".vue", ".svelte":
            grab(jsRe)
        case ".py":
            grab(pyFromRe)
            // import a, b 形式逐个拆
            for m in pyImportRe.matches(in: text, options: [], range: range) {
                let s = ns.substring(with: m.range(at: 1))
                for part in s.split(separator: ",") {
                    let t = part.trimmingCharacters(in: .whitespaces)
                    let head = t.split(separator: " ").first.map(String.init) ?? t
                    if !head.isEmpty { out.append(head) }
                }
            }
        case ".html", ".htm":
            grab(htmlRe)
        case ".md", ".txt":
            grab(mdRe)
        case ".css", ".scss", ".sass", ".less":
            grab(cssRe)
        default:
            break
        }
        return out
    }

    // MARK: 引用解析

    static func resolve(_ spec: String, from: String,
                        pathSet: Set<String>, byStem: [String: [String]]) -> String? {
        var s = spec.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if s.hasPrefix("http://") || s.hasPrefix("https://") || s.hasPrefix("//")
            || s.hasPrefix("mailto:") || s.hasPrefix("tel:") || s.hasPrefix("#")
            || s.hasPrefix("data:") { return nil }
        if let cut = s.firstIndex(where: { $0 == "?" || $0 == "#" }) {
            s = String(s[s.startIndex..<cut])
        }
        s = s.removingPercentEncoding ?? s
        if s.isEmpty || s.hasSuffix("/") { return nil }

        let importerDir = P.dirOf(from)

        // 1) 相对路径
        if s.hasPrefix("./") || s.hasPrefix("../") {
            let joined = P.normalize(P.join(importerDir, s))
            if let hit = probe(joined, pathSet: pathSet) { return hit }
            return nil
        }

        // 2) TS/JS 的 @/ ~/ 别名 → 当根目录
        if s.hasPrefix("@/") || s.hasPrefix("~/") {
            let rel = String(s.dropFirst(2))
            if let hit = probe(rel, pathSet: pathSet) { return hit }
        }

        // 3) Python 点号包路径：a.b.c → a/b/c.py 或 a/b/c/__init__.py
        if from.hasSuffix(".py"), !s.contains("/") {
            let dotted = s.replacingOccurrences(of: ".", with: "/")
            for cand in [dotted, P.join(importerDir, dotted)] {
                for suffix in [".py", "/__init__.py", ""] {
                    let p = P.normalize(cand + suffix)
                    if pathSet.contains(p) { return p }
                }
            }
        }

        // 4) HTML/MD 里常见的不带 ./ 的相对写法
        if !s.contains("://") {
            let joined = P.normalize(P.join(importerDir, s))
            if let hit = probe(joined, pathSet: pathSet) { return hit }
        }

        // 5) 裸标识符：按 stem 匹配，取路径最短的那个
        let key = s.contains("/") ? P.stem(P.base(s)) : P.stem(s)
        if let cands = byStem[key], !cands.isEmpty {
            return cands.min { a, b in
                abs(a.count - from.count) + editDistanceLite(P.dirOf(a), importerDir)
                    < abs(b.count - from.count) + editDistanceLite(P.dirOf(b), importerDir)
            }
        }
        return nil
    }

    private static func probe(_ path: String, pathSet: Set<String>) -> String? {
        if pathSet.contains(path) { return path }
        for e in probeExts where !e.isEmpty {
            if pathSet.contains(path + e) { return path + e }
        }
        for e in probeExts where !e.isEmpty {
            let idx = path + "/index" + e
            if pathSet.contains(idx) { return idx }
        }
        return nil
    }

    /// 便宜的目录相似度：共同前缀段数越多越相近
    private static func editDistanceLite(_ a: String, _ b: String) -> Int {
        let x = a.split(separator: "/"), y = b.split(separator: "/")
        var i = 0
        while i < x.count, i < y.count, x[i] == y[i] { i += 1 }
        return (x.count - i) + (y.count - i)
    }
}
