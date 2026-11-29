import Foundation
import Network

// 阅读插件本体（Swift）。
//
// 契约（docs/PLUGIN-WORKFLOW.md 第 4.2 节）：
//   1. 听 MOSHAN_PORT（读不到退 dev.port，再退 port）
//   2. /api/ping 回 200 —— 两边基座靠它判「起来了没有」
//   3. 数据只写 MOSHAN_DATA_DIR
//   4. exec 真正的程序、自己处理 SIGTERM
//
// 两个出口都要有：
//   · GET /          网页版（中台 iframe 走 /px/reader/ 反代，手机的也看这个）
//   · /api/cards    墨山原生窗口画卡片，它不装浏览器引擎，看不到 HTML
//   · /api/items    原生窗口的列表

let env = ProcessInfo.processInfo.environment
let lane = env["MOSHAN_LANE"] ?? "unknown"
let pluginID = "reader"
let pluginName = "阅读"

// 端口：基座给的 MOSHAN_PORT 优先；自己单跑时退到 dev.port / port。
let port = env["MOSHAN_PORT"].flatMap(Int.init) ?? 8775

// 数据根：dev 车道给的是一份独立目录（插件自己的 .dev/data），绝不动真账本。
let dataDir = env["MOSHAN_DATA_DIR"] ?? (NSHomeDirectory() + "/Documents/Moshan/08-阅读")
let root = URL(fileURLWithPath: (dataDir as NSString).expandingTildeInPath)

let iso = ISO8601DateFormatter()
iso.formatOptions = [.withInternetDateTime]

// MARK: - 缓存
//
// /api/cards 每 60 秒被原生窗口拉一次，不能在里面扫盘 —— 24 篇现在快，
// 上千篇就是卡整个界面。所以：内存缓存 + 后台定时重扫，路由只读缓存。

var cache = Library()
var cachedStamp = ""
let cacheLock = NSLock()

func reload() {
    let lib = Store.scan(root: root)
    cacheLock.lock()
    cache = lib
    cacheLock.unlock()
}

func snapshot() -> Library {
    cacheLock.lock()
    defer { cacheLock.unlock() }
    return cache
}

/// 目录变了就重扫。`/api/data` 和轮询走这条，`/api/cards` 不调它。
func fresh() -> Library {
    let s = Store.stamp(root)
    cacheLock.lock()
    let same = (s == cachedStamp && !cache.articles.isEmpty)
    cacheLock.unlock()
    if same { return snapshot() }
    let lib = Store.scan(root: root)
    cacheLock.lock()
    cache = lib
    cachedStamp = s
    cacheLock.unlock()
    return lib
}

// MARK: - 出参

func kfmt(_ n: Int) -> String {
    if n <= 0 { return "" }
    if n < 1000 { return "\(n) 字" }
    return String(format: "%.1fk 字", Double(n) / 1000)
}

func cardsBody() -> String {
    let lib = snapshot()
    var card: [String: Any] = [
        "id": "\(pluginID)-main",
        "plugin": pluginID,
        "title": pluginName,
        "updated_at": iso.string(from: Date()),
    ]

    if lib.articles.isEmpty {
        card["subtitle"] = "数据目录是空的"
        card["status"] = "warn"
        card["message"] = "没找到文章：\(root.path)"
        card["value"] = 0
        card["unit"] = "篇"
    } else {
        let unread = lib.articles.count - lib.readCount
        let latest = lib.articles.first?.savedAt.prefix(10) ?? ""
        let bmN = Store.bookmarks(root).count
        card["subtitle"] = "\(lib.articles.count) 篇 · \(lib.topics.count) 个主题"
            + (bmN > 0 ? " · 书签 \(bmN)" : "")
            + (latest.isEmpty ? "" : " · 最近 \(latest)")
        card["value"] = unread
        card["unit"] = "篇"
        card["status"] = "ok"
    }

    card["actions"] = [
        ["id": "open", "label": "打开", "method": "GET", "path": "/"],
        ["id": "refresh", "label": "重扫", "method": "POST", "path": "/api/rebuild"],
    ]

    let wrap: [String: Any] = ["cards": [card]]
    guard let d = try? JSONSerialization.data(withJSONObject: wrap, options: [.sortedKeys]),
          let s = String(data: d, encoding: .utf8) else { return "{\"cards\":[]}" }
    return s
}

func itemsBody(_ limit: Int) -> String {
    let lib = snapshot()
    let rows = lib.articles.prefix(max(1, min(limit, 200))).map { a -> [String: String] in
        var sub = [a.author.isEmpty ? a.platform : a.author, a.topic, kfmt(a.chars)]
        sub = sub.filter { !$0.isEmpty }
        var it: [String: String] = [
            "id": a.rel,
            "title": a.title,
            "sub": sub.joined(separator: " · "),
        ]
        if !a.savedAt.isEmpty { it["time"] = String(a.savedAt.prefix(10)) }
        if let p = a.bmPct, p > 0.005 {
            it["badge"] = "读到 \(Int((p * 100).rounded()))%"
        } else if !a.isRead {
            it["badge"] = "未读"
        }
        return it
    }
    guard let d = try? JSONSerialization.data(withJSONObject: ["items": rows], options: [.sortedKeys]),
          let s = String(data: d, encoding: .utf8) else { return "{\"items\":[]}" }
    return s
}

func dataBody() -> String {
    let lib = fresh()
    let obj: [String: Any] = [
        "articles": lib.articles.map { $0.json() },
        "topics": lib.topics,
        "tags": lib.tags,
        "bookmarks": Store.bookmarks(root),
        "likes": Store.likes(root).sorted(),
        "generated_at": lib.generatedAt,
    ]
    guard let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]),
          let s = String(data: d, encoding: .utf8) else { return "{}" }
    return s
}

func bodyDict(_ req: Request) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: req.body)) as? [String: Any] ?? [:]
}

// MARK: - 路由

func handle(_ req: Request) -> Response {
    switch (req.method, req.path) {

    case ("GET", "/api/ping"):
        return .json(["ok": true, "id": pluginID, "lane": lane,
                      "root": root.path, "count": snapshot().articles.count])

    case ("GET", "/api/cards"):
        return Response(status: 200, contentType: "application/json; charset=utf-8",
                        cacheControl: "no-store", body: Data(cardsBody().utf8))

    case ("GET", "/api/items"):
        let n = Int(req.query["limit"] ?? "50") ?? 50
        return Response(status: 200, contentType: "application/json; charset=utf-8",
                        cacheControl: "no-store", body: Data(itemsBody(n).utf8))

    case ("GET", "/api/data"):
        return Response(status: 200, contentType: "application/json; charset=utf-8",
                        cacheControl: "no-store", body: Data(dataBody().utf8))

    case ("GET", "/api/stamp"):
        return .json(["ok": true, "sig": Store.stamp(root)])

    case ("GET", "/api/text"):
        let rel = req.query["rel"] ?? ""
        guard let t = Store.text(root, rel) else { return .json(["error": "没有这篇"], status: 404) }
        return Response(status: 200, contentType: "text/plain; charset=utf-8",
                        cacheControl: "no-store", body: Data(t.utf8))

    case ("GET", "/api/img"):
        let rel = req.query["rel"] ?? ""
        let f = req.query["f"] ?? ""
        guard let (data, mime) = Store.image(root, rel, f) else {
            return .json(["error": "图不存在"], status: 404)
        }
        return Response(status: 200, contentType: mime,
                        cacheControl: "private,max-age=86400", body: data)

    case ("POST", "/api/read"):
        let b = bodyDict(req)
        guard let rel = b["rel"] as? String, Store.safeRel(rel) != nil else {
            return .json(["ok": false, "error": "rel 不合法"], status: 400)
        }
        Store.setRead(root, rel, (b["on"] as? Bool) ?? true)
        reload()
        return .json(["ok": true])

    case ("POST", "/api/fav"):
        let b = bodyDict(req)
        guard let rel = b["rel"] as? String, Store.safeRel(rel) != nil else {
            return .json(["ok": false, "error": "rel 不合法"], status: 400)
        }
        Store.setFav(root, rel, (b["on"] as? Bool) ?? true)
        reload()
        return .json(["ok": true])

    case ("POST", "/api/rebuild"):
        reload()
        return .json(["ok": true, "count": snapshot().articles.count])

    // 书签：pct 为 null 表示取消
    case ("POST", "/api/bm"):
        let b = bodyDict(req)
        guard let rel = b["rel"] as? String, Store.safeRel(rel) != nil else {
            return .json(["ok": false, "error": "rel 不合法"], status: 400)
        }
        let pct: Double? = (b["pct"] == nil || b["pct"] is NSNull) ? nil : Store.num(b["pct"])
        let items = Store.setBookmark(root, rel, pct)
        reload()
        return .json(["ok": true, "pct": pct ?? -1, "bookmarks": items])

    // 喜欢作者：按作者名，一篇都不涉及
    case ("POST", "/api/like"):
        let b = bodyDict(req)
        guard let name = b["author"] as? String,
              !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .json(["ok": false, "error": "author 为空"], status: 400)
        }
        let s = Store.setLike(root, name, (b["on"] as? Bool) ?? true)
        reload()
        return .json(["ok": true, "likes": s.sorted()])

    // 划线 / 笔记
    case ("GET", "/api/annot"):
        let rel = req.query["rel"] ?? ""
        guard Store.safeRel(rel) != nil else {
            return .json(["ok": false, "error": "rel 不合法"], status: 400)
        }
        var o = Store.annot(root, rel)
        o["ok"] = true
        return .json(o)

    case ("POST", "/api/annot"):
        let b = bodyDict(req)
        guard let rel = b["rel"] as? String, Store.safeRel(rel) != nil else {
            return .json(["ok": false, "error": "rel 不合法"], status: 400)
        }
        let notes = (b["notes"] as? [Any]) ?? []
        let highs = (b["highlights"] as? [Any]) ?? []
        let r = Store.saveAnnot(root, rel, notes: notes, highlights: highs)
        reload()
        return .json(r, status: (r["ok"] as? Bool) == true ? 200 : 500)

    case ("GET", "/"), ("GET", "/index.html"):
        return .html(pageHTML())

    default:
        return .json(["error": "not found"], status: 404)
    }
}

// MARK: - 启动

try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
reload()

// 后台每 60 秒重扫一次：卡片读的是这份内存缓存，不能等请求到了再扫。
let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
timer.schedule(deadline: .now() + 60, repeating: 60)
timer.setEventHandler { reload() }
timer.resume()

// 基座停插件发的是 SIGTERM 到进程组，这里干净退出，别留孤儿。
signal(SIGTERM, SIG_IGN)
let bye = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
bye.setEventHandler { exit(0) }
bye.resume()

let server = try MiniHTTP(port: UInt16(port), handler: handle)
server.start()

print("listening \(port) lane=\(lane) root=\(root.path)")
RunLoop.main.run()
