import Foundation
import Network

// 墨山插件骨架（Swift）。只做三件事：读环境、听端口、回 ping 和 card。
// 真正的插件在 route() 里加路由，其余不用改。
//
// 契约见 docs/PLUGIN-WORKFLOW.md 第 4.2 节 + docs/PLUGIN-PROMPT.md：
//   1. 听 MOSHAN_PORT
//   2. ping 路径回 200
//   3. 数据写 MOSHAN_DATA_DIR
//   4. 不要多套一层进程
//   5. /api/cards 给墨山原生窗口画（形状见 schema/card.schema.json）

let env = ProcessInfo.processInfo.environment
let lane = env["MOSHAN_LANE"] ?? "unknown"
let dataDir = env["MOSHAN_DATA_DIR"] ?? ""
let pluginID = "template-swift"
let pluginName = "模板（Swift）"

// 端口：基座给的 MOSHAN_PORT 优先；自己单跑时退到 plugin.json 里的 port。
let port = env["MOSHAN_PORT"].flatMap(Int.init) ?? 8798

// 数据目录：dev 车道给的是这份插件独有的一份，所以这里直接 mkdir 就行。
if !dataDir.isEmpty {
    try? FileManager.default.createDirectory(atPath: dataDir, withIntermediateDirectories: true)
}

let iso = ISO8601DateFormatter()

/// 原生界面要的那张卡。字段一个都不能多（schema 是 additionalProperties:false），
/// 一个也不能少（id/plugin/title/status 四项必填）。
func cardsBody() -> String {
    let card: [String: Any] = [
        "id": "\(pluginID)-main",
        "plugin": pluginID,
        "title": pluginName,
        "subtitle": "lane \(lane) · \(dataDir.isEmpty ? "无数据目录" : "数据已就绪")",
        "value": 1,
        "unit": "个",
        "status": "ok",
        "updated_at": iso.string(from: Date())
    ]
    let data = try! JSONSerialization.data(withJSONObject: ["cards": [card]])
    return String(data: data, encoding: .utf8)!
}

/// HTML 用 `#"""` 原始字符串：里面的 \( ) 不会被当成插值，写 CSS/JS 不用一路转义。
func pageHTML() -> String {
    return #"""
    <!doctype html><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>\#(pluginName)</title>
    <style>
     :root{color-scheme:light dark}
     body{margin:0;min-height:100vh;display:grid;place-items:center;
          background:#faf9f6;font:13px/1.6 -apple-system,'PingFang SC',system-ui,sans-serif;color:#2b2b28}
     @media (prefers-color-scheme:dark){body{background:#10141a;color:#e9ecf3}}
     .c{width:min(520px,88vw)}
     h1{margin:0 0 6px;font-size:18px;font-weight:600}
     p{margin:0 0 12px;opacity:.7}
     code{background:rgba(127,127,127,.12);border-radius:5px;padding:1px 5px}
    </style>
    <div class=c>
      <h1>\#(pluginName)</h1>
      <p>这一页能打开，说明端口、数据目录、启动方式三件都对了。</p>
      <p>lane <code>\#(lane)</code> · port <code>\#(port)</code><br>
         data <code>\#(dataDir)</code></p>
    </div>
    """#
}

/// 返回 (content-type, body, status)。状态码要跟着走，不然 404 也是 200，
/// 原生那边分不出「没有这条路由」和「真的有内容」。
func route(_ method: String, _ path: String) -> (String, String, Int) {
    switch (method, path) {
    case ("GET", "/api/ping"):
        return ("application/json; charset=utf-8",
                "{\"ok\":true,\"id\":\"\(pluginID)\",\"lane\":\"\(lane)\"}", 200)
    case ("GET", "/api/cards"):
        return ("application/json; charset=utf-8", cardsBody(), 200)
    case ("GET", "/"):
        return ("text/html; charset=utf-8", pageHTML(), 200)
    default:
        return ("application/json; charset=utf-8", "{\"error\":\"not found\"}", 404)
    }
}

let listener = try NWListener(using: .tcp, on: NWEndpoint.Port(rawValue: UInt16(port))!)
listener.newConnectionHandler = { conn in
    conn.start(queue: .main)
    conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, _, _ in
        guard let data, let head = String(data: data, encoding: .utf8) else { conn.cancel(); return }
        // 请求行：GET /api/ping HTTP/1.1（method 也要取，POST 路由靠它分流）
        let line = head.split(separator: "\r\n").first.map(String.init) ?? ""
        let parts = line.split(separator: " ")
        let method = parts.first.map(String.init) ?? "GET"
        let raw = parts.count > 1 ? String(parts[1]) : "/"
        let path = raw.split(separator: "?").first.map(String.init) ?? "/"
        let (type, body, status) = route(method, path)
        let reason = status == 200 ? "OK" : (status == 404 ? "Not Found" : "Error")
        let head_ = "HTTP/1.1 \(status) \(reason)\r\nContent-Type: \(type)\r\n"
            + "Content-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n"
        conn.send(content: (head_ + body).data(using: .utf8),
                  completion: .contentProcessed { _ in conn.cancel() })
    }
}

// 基座停插件发的是 SIGTERM 到进程组，这里干净退出，别留孤儿。
signal(SIGTERM, SIG_IGN)
let bye = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
bye.setEventHandler { exit(0) }
bye.resume()

listener.start(queue: .main)
print("listening \(port) lane=\(lane)")
RunLoop.main.run()
