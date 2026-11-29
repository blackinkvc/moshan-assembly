import Foundation

// Token 价格追踪 · Swift 版（:8776）
//
// 数据目录、载荷字段、界面都跟 Python 版对齐，所以中台 / 装配台不用改任何东西：
// 入口是 run.command，认 MOSHAN_PORT / MOSHAN_DATA_DIR，ping 是 /api/ping。
//
// 还没迁的：8 张 SVG 图表、价格史、平台全景、LMArena 榜单、外部快照解析器。
// 那几块在载荷里给的是空壳，页面上对应页签会是空的。

let VERSION_FALLBACK = "0.0.0"

func pluginVersion() -> String {
    guard let m = readJSON(pluginDir() + "/plugin.json") else { return VERSION_FALLBACK }
    let v = s(m["version"])
    return v.isEmpty ? VERSION_FALLBACK : v
}

func argValue(_ name: String, _ args: [String]) -> String? {
    if let i = args.firstIndex(of: name), i + 1 < args.count { return args[i + 1] }
    return nil
}

let args = Array(CommandLine.arguments.dropFirst())

if args.contains("--version") {
    print(pluginVersion()); exit(0)
}

let port: UInt16 = {
    let env = ProcessInfo.processInfo.environment
    if let p = argValue("--port", args), let v = UInt16(p) { return v }
    if let p = env["MOSHAN_PORT"], let v = UInt16(p) { return v }
    if let m = readJSON(pluginDir() + "/plugin.json"), let v = d(m["port"]) { return UInt16(v) }
    return 8776
}()

if args.contains("--json") {
    let data = try! JSONSerialization.data(withJSONObject: buildPayload(),
                                           options: [.prettyPrinted, .sortedKeys])
    print(String(decoding: data, as: UTF8.self))
    exit(0)
}

// ---- 载荷缓存：算一遍 0.1 秒，但没必要每个请求都算
final class Cache {
    private var payload: [String: Any]?
    private var at: Date = .distantPast
    private var err = ""
    private let lock = NSLock()
    let ttl: TimeInterval = 180

    func get(force: Bool = false) -> ([String: Any]?, String) {
        lock.lock()
        defer { lock.unlock() }
        if !force, let p = payload, Date().timeIntervalSince(at) < ttl { return (p, err) }
        do {
            let p = try buildPayloadChecked()
            payload = p; at = Date(); err = ""
            return (p, "")
        } catch {
            err = "\(error)"
            return (payload, err)
        }
    }

    func stamp() -> Date { lock.lock(); defer { lock.unlock() }; return at }
}

/// buildPayload 本身不抛；包一层是为了将来加校验时不用改调用方。
func buildPayloadChecked() throws -> [String: Any] { buildPayload() }

let cache = Cache()

func uiFingerprint() -> String {
    let path = pluginDir() + "/web/llmcost_ui.html"
    guard let st = try? FileManager.default.attributesOfItem(atPath: path) else { return "0" }
    let mtime = (st[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
    let size = (st[.size] as? Int) ?? 0
    return String(format: "%x.%x", Int(mtime), size)
}

func route(_ req: Request) -> Response {
    switch (req.method, req.path) {
    case ("GET", "/"), ("GET", "/index.html"), ("HEAD", "/"):
        let path = pluginDir() + "/web/llmcost_ui.html"
        guard let html = try? String(contentsOfFile: path, encoding: .utf8) else {
            return .text("界面文件缺失：\(path)", status: 500)
        }
        return .html(html)

    case ("GET", "/api/ping"), ("HEAD", "/api/ping"):
        let at = cache.stamp()
        return .json(["ok": true, "app": "llmcost", "engine": "swift",
                      "version": pluginVersion(),
                      "at": at == .distantPast ? 0 : at.timeIntervalSince1970,
                      "ui": uiFingerprint(), "error": ""])

    case ("GET", "/api/data"):
        let force = (req.query["force"] ?? "0") == "1"
        let (p, err) = cache.get(force: force)
        guard let p else { return .json(["ok": false, "error": err.isEmpty ? "还没算出来" : err], status: 500) }
        return .json(p)

    case ("POST", "/api/refresh"):
        let t0 = Date()
        let (p, err) = cache.get(force: true)
        guard let p else { return .json(["ok": false, "error": err], status: 500) }
        return .json(["ok": true,
                      "ms": Int(Date().timeIntervalSince(t0) * 1000),
                      "meta": p["meta"] ?? [:],
                      "counts": p["counts"] ?? [:]])

    case ("GET", "/api/report"):
        let name = req.query["name"] ?? "accuracy"
        let files = ["accuracy": OUT + "/accuracy_report.md",
                     "tracking": OUT + "/tracking_report.md",
                     "changelog": OUT + "/changelog.md"]
        guard let f = files[name], let txt = try? String(contentsOfFile: f, encoding: .utf8) else {
            return .text("这份报告还没生成：Swift 版暂不产出 \(name) 报告", status: 404)
        }
        return .text(txt)

    default:
        return .text("没有这个地址", status: 404)
    }
}

let server: MiniHTTP
do {
    server = try MiniHTTP(port: port, handler: route)
} catch {
    FileHandle.standardError.write(Data("起不来（端口 \(port)）：\(error)\n".utf8))
    exit(1)
}
server.start()

print("Token 价格追踪 \(pluginVersion())（Swift）挂在 http://127.0.0.1:\(port)/ （数据 \(ROOT)）")
fflush(stdout)

// 首屏别是空白：后台先把数算好。算挂了也不耽误服务起来，页面上会显示错误。
DispatchQueue.global(qos: .utility).async {
    let (p, err) = cache.get(force: true)
    if let p, let meta = p["meta"] as? [String: Any] {
        print("首轮计算完成：\(meta["obs"] ?? 0) 条观测")
    } else {
        print("首轮计算失败：\(err)")
    }
    fflush(stdout)
}

// 基座停插件发的是 SIGTERM 到进程组，干净退出，别留孤儿。
signal(SIGTERM, SIG_IGN)
let bye = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
bye.setEventHandler { exit(0) }
bye.resume()

RunLoop.main.run()
