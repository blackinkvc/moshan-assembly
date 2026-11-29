import Foundation

// 数据层：只认 08-阅读 那套目录约定，一个字的契约都不改。
//
//   <root>/<主题>/<文章>/article.json   元数据
//   <root>/<主题>/<文章>/正文.md        正文（Markdown 极简五种块）
//   <root>/<主题>/<文章>/images/*.png   正文里的图
//   <root>/_已读.json {"rels":[...]}            已读
//   <root>/_收藏.json {"dirs":[...]}            收藏
//   <root>/_喜欢作者.json {"authors":[...]}     喜欢作者
//   <root>/_书签.json {"items":{rel:{pct,at}}}  读到哪（滚动比例 0~1）
//   <root>/<主题>/<文章>/annotations.json       划线 + 笔记
//
// 跟 Python 版共用同一批文件：谁写的另一边都认，可以并存对照。
//
// 划线 offset 的口径（别自己发明）：Python 版全在浏览器里算，用的是 JS 的
// `Range.toString().length` 与 `String.slice()`，也就是 **UTF-16 索引**，
// 不是 Unicode 标量。Swift 这边只做透传和清洗，绝不用 String.count /
// unicodeScalars 去碰 start / end —— 一碰就整体错位。

struct Article {
    var rel: String          // "科技/xxx"
    var topic: String
    var title: String
    var author: String
    var platform: String
    var url: String
    var chars: Int
    var savedAt: String
    var publishedAt: String
    var tags: [String]
    var noteCount: Int
    var hlCount: Int
    var mtime: Double
    var isRead: Bool = false
    var isFav: Bool = false
    var isLiked: Bool = false      // 喜欢作者（按作者名，不是按篇）
    var bmPct: Double? = nil       // 有书签才有值

    func json() -> [String: Any] {
        var o: [String: Any] = [
            "rel": rel, "topic": topic, "title": title, "author": author,
            "platform": platform, "url": url, "chars": chars,
            "saved_at": savedAt, "published_at": publishedAt, "tags": tags,
            "note_count": noteCount, "hl_count": hlCount,
            "read": isRead, "fav": isFav, "liked": isLiked,
        ]
        if let p = bmPct { o["bm"] = p }
        return o
    }
}

struct Library {
    var articles: [Article] = []
    var topics: [String] = []
    var tags: [String] = []
    var readCount: Int = 0
    var generatedAt: String = ""
}

enum Store {
    static let fm = FileManager.default

    // MARK: - 小工具

    static func nowISO() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ssZZZZZ"
        return f.string(from: Date())
    }

    /// Python 版写的是 `%Y-%m-%d %H:%M:%S`，状态文件的 `at` 一律照这个，别混两种。
    static func stampNow() -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return f.string(from: Date())
    }

    static func isDir(_ u: URL) -> Bool {
        var d: ObjCBool = false
        return fm.fileExists(atPath: u.path, isDirectory: &d) && d.boolValue
    }

    static func mtime(_ u: URL) -> Double {
        let a = try? fm.attributesOfItem(atPath: u.path)
        return (a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
    }

    static func dict(_ u: URL) -> [String: Any] {
        guard let d = try? Data(contentsOf: u),
              let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return [:] }
        return o
    }

    /// 纯数组格式的老文件也要认（favstore 的 `_load` 就兼容这一种）。
    static func stringList(_ u: URL, _ keys: [String]) -> [String] {
        guard let d = try? Data(contentsOf: u) else { return [] }
        if let arr = (try? JSONSerialization.jsonObject(with: d)) as? [Any] {
            return arr.compactMap { $0 as? String }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        }
        guard let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return [] }
        for k in keys {
            if let arr = o[k] as? [Any] {
                return arr.compactMap { $0 as? String }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
            }
        }
        return []
    }

    static func num(_ v: Any?) -> Double {
        if let d = v as? Double { return d }
        if let i = v as? Int { return Double(i) }
        if let s = v as? String, let d = Double(s) { return d }
        if let n = v as? NSNumber { return n.doubleValue }
        return 0
    }

    /// `_已读.json` / `_收藏.json` 都是 {"<key>":[...]}，取出来当集合用。
    static func stringSet(_ u: URL, _ key: String) -> Set<String> {
        let o = dict(u)
        let arr = (o[key] as? [Any]) ?? (o["rels"] as? [Any]) ?? (o["dirs"] as? [Any]) ?? []
        return Set(arr.compactMap { $0 as? String })
    }

    /// 原子写：先写临时文件再 rename，中途断电不会留下半截 JSON。
    static func writeJSON(_ u: URL, _ obj: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj,
                                                    options: [.prettyPrinted, .sortedKeys]) else { return }
        let tmp = u.deletingLastPathComponent().appendingPathComponent(".\(u.lastPathComponent).tmp")
        do {
            try data.write(to: tmp)
            _ = try? fm.replaceItemAt(u, withItemAt: tmp)
        } catch {
            try? data.write(to: u)
            try? fm.removeItem(at: tmp)
        }
    }

    // MARK: - 扫盘

    static func scan(root: URL) -> Library {
        var lib = Library()
        lib.generatedAt = nowISO()

        let readRels = stringSet(root.appendingPathComponent("_已读.json"), "rels")
        let favRels = stringSet(root.appendingPathComponent("_收藏.json"), "dirs")
        let likedAuthors = likes(root)
        let bms = bookmarks(root)

        guard let names = try? fm.contentsOfDirectory(atPath: root.path) else { return lib }
        var arts: [Article] = []

        for tn in names.sorted() {
            if tn.hasPrefix("_") || tn.hasPrefix(".") { continue }
            let tdir = root.appendingPathComponent(tn)
            guard isDir(tdir) else { continue }
            lib.topics.append(tn)

            guard let docs = try? fm.contentsOfDirectory(atPath: tdir.path) else { continue }
            for dn in docs {
                if dn.hasPrefix(".") { continue }
                let ddir = tdir.appendingPathComponent(dn)
                guard isDir(ddir) else { continue }

                let rel = tn + "/" + dn
                let meta = dict(ddir.appendingPathComponent("article.json"))

                // 字数以正文文件为准：article.json 里的 chars 是旧缓存，早就对不上。
                let body = ddir.appendingPathComponent("正文.md")
                var chars = 0
                if let t = try? String(contentsOf: body, encoding: .utf8) {
                    chars = t.unicodeScalars.count
                }
                if chars == 0 { chars = (meta["chars"] as? Int) ?? 0 }

                let ann = dict(ddir.appendingPathComponent("annotations.json"))
                let notes = (ann["notes"] as? [Any])?.count ?? 0
                let hls = (ann["highlights"] as? [Any])?.count ?? 0

                var a = Article(
                    rel: rel,
                    topic: tn,
                    title: (meta["title"] as? String) ?? dn,
                    author: (meta["author"] as? String) ?? "",
                    platform: (meta["platform"] as? String) ?? "",
                    url: (meta["url"] as? String) ?? "",
                    chars: chars,
                    savedAt: (meta["saved_at"] as? String) ?? "",
                    publishedAt: (meta["published_at"] as? String) ?? "",
                    tags: (meta["tags"] as? [Any])?.compactMap { $0 as? String } ?? [],
                    noteCount: notes,
                    hlCount: hls,
                    mtime: mtime(ddir)
                )
                a.isRead = readRels.contains(rel)
                a.isFav = favRels.contains(rel)
                a.isLiked = !a.author.isEmpty && likedAuthors.contains(a.author)
                a.bmPct = bms[rel]
                arts.append(a)
            }
        }

        // 新的在前。mtime 读不到（云盘/File Provider）时退到 saved_at 字符串比较。
        arts.sort { l, r in
            if l.mtime != r.mtime { return l.mtime > r.mtime }
            return l.savedAt > r.savedAt
        }
        lib.articles = arts
        lib.readCount = arts.filter { $0.isRead }.count
        lib.tags = Array(Set(arts.flatMap { $0.tags })).sorted()
        return lib
    }

    // MARK: - 取内容

    /// rel 只接受「主题/文章」两段，且不许越界 —— 路径来自 URL，必须挡。
    static func safeRel(_ rel: String) -> [String]? {
        let parts = rel.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2 else { return nil }
        for p in parts {
            if p.isEmpty || p == "." || p == ".." || p.hasPrefix("_") || p.hasPrefix(".") { return nil }
        }
        return parts
    }

    static func articleDir(_ root: URL, _ rel: String) -> URL? {
        guard let p = safeRel(rel) else { return nil }
        let d = root.appendingPathComponent(p[0]).appendingPathComponent(p[1])
        return isDir(d) ? d : nil
    }

    static func text(_ root: URL, _ rel: String) -> String? {
        guard let d = articleDir(root, rel) else { return nil }
        return try? String(contentsOf: d.appendingPathComponent("正文.md"), encoding: .utf8)
    }

    static func image(_ root: URL, _ rel: String, _ name: String) -> (Data, String)? {
        guard let d = articleDir(root, rel) else { return nil }
        // 正文里写的是 images/01.png；也允许只给文件名。
        var u = d.appendingPathComponent(name)
        if !fm.fileExists(atPath: u.path) {
            u = d.appendingPathComponent("images").appendingPathComponent(name)
        }
        guard u.standardizedFileURL.path.hasPrefix(d.standardizedFileURL.path) else { return nil }
        guard let data = try? Data(contentsOf: u) else { return nil }
        let ext = u.pathExtension.lowercased()
        let mime: String
        switch ext {
        case "png": mime = "image/png"
        case "jpg", "jpeg": mime = "image/jpeg"
        case "gif": mime = "image/gif"
        case "webp": mime = "image/webp"
        case "svg": mime = "image/svg+xml"
        default: mime = "application/octet-stream"
        }
        return (data, mime)
    }

    /// 目录指纹：只看「主题/文章名 + mtime」，不读正文，够快。
    /// 前端拿它轮询：指纹不变就不重新拉列表。
    static func stamp(_ root: URL) -> String {
        var h: UInt64 = 5381
        func mix(_ s: String) {
            for b in s.utf8 { h = (h &* 33) &+ UInt64(b) }
        }
        guard let names = try? fm.contentsOfDirectory(atPath: root.path) else { return "0" }
        for tn in names.sorted() {
            if tn.hasPrefix("_") || tn.hasPrefix(".") { continue }
            let tdir = root.appendingPathComponent(tn)
            guard isDir(tdir) else { continue }
            guard let docs = try? fm.contentsOfDirectory(atPath: tdir.path) else { continue }
            for dn in docs.sorted() {
                if dn.hasPrefix(".") { continue }
                let ddir = tdir.appendingPathComponent(dn)
                guard isDir(ddir) else { continue }
                mix(rel(tn, dn))
                mix(String(Int(mtime(ddir))))
            }
        }
        return String(h, radix: 16)
    }

    private static func rel(_ a: String, _ b: String) -> String { a + "/" + b }

    // MARK: - 写状态（跟 Python 版同一批文件）

    static func setRead(_ root: URL, _ rel: String, _ on: Bool) {
        let u = root.appendingPathComponent("_已读.json")
        var rels = stringSet(u, "rels")
        if on { rels.insert(rel) } else { rels.remove(rel) }
        writeJSON(u, ["rels": rels.sorted(), "at": stampNow()])
    }

    static func setFav(_ root: URL, _ rel: String, _ on: Bool) {
        let u = root.appendingPathComponent("_收藏.json")
        var dirs = stringSet(u, "dirs")
        if on { dirs.insert(rel) } else { dirs.remove(rel) }
        writeJSON(u, ["dirs": dirs.sorted(), "at": stampNow()])
    }

    // MARK: - 喜欢作者

    /// 键名以 `authors` 为准，老文件里的 likes / names、以及纯数组格式都照读。
    static func likes(_ root: URL) -> Set<String> {
        Set(stringList(root.appendingPathComponent("_喜欢作者.json"),
                       ["authors", "likes", "names"]))
    }

    @discardableResult
    static func setLike(_ root: URL, _ name: String, _ on: Bool) -> Set<String> {
        var s = likes(root)
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if !n.isEmpty {
            if on { s.insert(n) } else { s.remove(n) }
        }
        writeJSON(root.appendingPathComponent("_喜欢作者.json"),
                  ["authors": s.sorted(), "at": stampNow()])
        return s
    }

    // MARK: - 书签（记「读到哪」）
    //
    // 存的是滚动比例而不是字符偏移：正文没有稳定的「第几段」，图片懒加载还会
    // 不停改高度，比例比偏移经得住。

    static func bookmarks(_ root: URL) -> [String: Double] {
        let o = dict(root.appendingPathComponent("_书签.json"))
        guard let items = o["items"] as? [String: Any] else { return [:] }
        var out: [String: Double] = [:]
        for (rel, v) in items {
            guard let d = v as? [String: Any] else { continue }
            out[rel] = max(0, min(1, num(d["pct"])))
        }
        return out
    }

    /// pct = nil → 删掉这条书签。
    @discardableResult
    static func setBookmark(_ root: URL, _ rel: String, _ pct: Double?) -> [String: Double] {
        var items = bookmarks(root)
        if let p = pct { items[rel] = max(0, min(1, p)) } else { items.removeValue(forKey: rel) }
        let at = stampNow()
        var obj: [String: Any] = [:]
        for (k, v) in items { obj[k] = ["pct": v, "at": at] }
        writeJSON(root.appendingPathComponent("_书签.json"), ["items": obj, "at": at])
        return items
    }

    // MARK: - 划线 / 笔记（每篇一个 annotations.json）

    static let emptyAnnot: [String: Any] = ["notes": [], "highlights": [], "updated_at": ""]

    static func annot(_ root: URL, _ rel: String) -> [String: Any] {
        guard let d = articleDir(root, rel) else { return emptyAnnot }
        let o = dict(d.appendingPathComponent("annotations.json"))
        if o.isEmpty { return emptyAnnot }
        let notes = (o["notes"] as? [Any])?.compactMap { $0 as? [String: Any] } ?? []
        let highs = (o["highlights"] as? [Any])?.compactMap { $0 as? [String: Any] } ?? []
        return [
            "notes": notes,
            "highlights": highs,
            "updated_at": (o["updated_at"] as? String) ?? "",
        ]
    }

    /// 整体覆盖保存（内容不大，整体覆盖最不容易出岔子，跟 Python 版一致）。
    /// start / end 只做搬运，不重算 —— 见文件头的 offset 口径说明。
    static func saveAnnot(_ root: URL, _ rel: String, notes: [Any], highlights: [Any]) -> [String: Any] {
        guard let d = articleDir(root, rel) else { return ["ok": false, "error": "找不到这篇文章"] }

        func str(_ v: Any?, _ max: Int) -> String {
            let s = (v as? String) ?? ""
            return String(s.prefix(max))
        }
        func idx(_ v: Any?) -> Int { max(0, Int(num(v))) }

        var cn: [[String: Any]] = []
        for x in notes {
            guard let n = x as? [String: Any] else { continue }
            let text = str(n["text"], 8000)
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            cn.append([
                "id": str(n["id"], 64),
                "text": text,
                "created_at": str(n["created_at"], 32),
                "updated_at": str(n["updated_at"], 32),
            ])
        }

        var ch: [[String: Any]] = []
        for x in highlights {
            guard let h = x as? [String: Any] else { continue }
            let text = str(h["text"], 2000)
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            var color = str(h["color"], 12)
            if color.isEmpty { color = "yellow" }
            ch.append([
                "id": str(h["id"], 64),
                "start": idx(h["start"]),
                "end": idx(h["end"]),
                "text": text,
                "note": str(h["note"], 4000),
                "color": color,
                "created_at": str(h["created_at"], 32),
            ])
        }

        let clean: [String: Any] = [
            "schema": 1, "notes": cn, "highlights": ch, "updated_at": stampNow(),
        ]
        writeJSON(d.appendingPathComponent("annotations.json"), clean)
        return ["ok": true, "notes": cn.count, "highlights": ch.count]
    }
}
