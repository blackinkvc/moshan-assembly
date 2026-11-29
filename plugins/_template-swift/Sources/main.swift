import Foundation
import Network

// 墨山插件骨架（Swift）。只做三件事：读环境、听端口、回 ping。
// 真正的插件在 route() 里加路由，其余不用改。
//
// 契约见 docs/PLUGIN-WORKFLOW.md 第 4.2 节：
//   1. 听 MOSHAN_PORT
//   2. ping 路径回 200
//   3. 数据写 MOSHAN_DATA_DIR
//   4. 不要多套一层进程

let env = ProcessInfo.processInfo.environment
let lane = env["MOSHAN_LANE"] ?? "unknown"
let dataDir = env["MOSHAN_DATA_DIR"] ?? ""

// 端口：基座给的 MOSHAN_PORT 优先；自己单跑时退到 plugin.json 里的 port。
let port = env["MOSHAN_PORT"].flatMap(Int.init) ?? 8798

// 数据目录：dev 车道给的是这份插件独有的一份，所以这里直接 mkdir 就行。
if !dataDir.isEmpty {
    try? FileManager.default.createDirectory(atPath: dataDir, withIntermediateDirectories: true)
}

func route(_ path: String) -> (String, String) {
    switch path {
    case "/api/ping":
        return ("application/json", "{\"ok\":true,\"lane\":\"\(lane)\"}")
    default:
        return ("text/html; charset=utf-8",
                "<!doctype html><meta charset=utf-8><h1>模板插件</h1><p>lane: \(lane)</p>")
    }
}

let listener = try NWListener(using: .tcp, on: NWEndpoint.Port(rawValue: UInt16(port))!)
listener.newConnectionHandler = { conn in
    conn.start(queue: .main)
    conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, _, _ in
        guard let data, let head = String(data: data, encoding: .utf8) else { conn.cancel(); return }
        // 只取请求行：GET /api/ping HTTP/1.1
        let raw = head.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        let path = raw.split(separator: "?").first.map(String.init) ?? "/"
        let (type, body) = route(path)
        let head_ = "HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\n"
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
