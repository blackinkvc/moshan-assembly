import Foundation
import Network

// 一个够用就好的 HTTP/1.1 服务：一个连接一个请求，回完即关。
// 不引第三方包（插件要能 `swiftc` 一把过，不依赖 SPM 缓存），也不做 keep-alive ——
// 这页是本地单用户，省下的那点握手时间不值得多写两百行状态机。

struct Request {
    var method: String
    var path: String
    var query: [String: String]
    var headers: [String: String]
    var body: Data
}

struct Response {
    var status: Int = 200
    var contentType: String = "text/plain; charset=utf-8"
    var cacheControl: String = "no-store"
    var body: Data = Data()

    static func json(_ obj: Any, status: Int = 200) -> Response {
        let data = (try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])) ?? Data("{}".utf8)
        return Response(status: status, contentType: "application/json; charset=utf-8",
                        cacheControl: "no-store", body: data)
    }

    static func text(_ t: String, status: Int = 200) -> Response {
        Response(status: status, contentType: "text/plain; charset=utf-8",
                 cacheControl: "no-store", body: Data(t.utf8))
    }

    static func html(_ t: String, status: Int = 200) -> Response {
        Response(status: status, contentType: "text/html; charset=utf-8",
                 cacheControl: "no-store", body: Data(t.utf8))
    }

    var statusText: String {
        switch status {
        case 200: return "OK"
        case 304: return "Not Modified"
        case 400: return "Bad Request"
        case 403: return "Forbidden"
        case 404: return "Not Found"
        case 500: return "Internal Server Error"
        default: return "OK"
        }
    }
}

final class MiniHTTP {
    typealias Handler = (Request) -> Response

    private let listener: NWListener
    private let handler: Handler

    init(port: UInt16, handler: @escaping Handler) throws {
        self.handler = handler
        let params = NWParameters.tcp
        // 只绑本机环回：这页是给自己看的，没必要开在局域网上。
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1",
                                                           port: NWEndpoint.Port(rawValue: port)!)
        params.allowLocalEndpointReuse = true
        listener = try NWListener(using: params)
    }

    func start() {
        listener.newConnectionHandler = { [weak self] conn in
            self?.accept(conn)
        }
        listener.start(queue: .global(qos: .userInitiated))
    }

    private func accept(_ conn: NWConnection) {
        conn.start(queue: .global(qos: .userInitiated))
        read(conn, buffer: Data())
    }

    /// 一直读到「头齐了 + body 也齐了」再处理。一次 receive 只拿到半截是常态。
    private func read(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] chunk, _, done, err in
            guard let self else { conn.cancel(); return }
            var buf = buffer
            if let chunk { buf.append(chunk) }

            if err != nil {
                conn.cancel(); return
            }
            if let req = Self.parse(buf) {
                let resp = self.handler(req)
                self.send(conn, req: req, resp: resp)
                return
            }
            if done || buf.count > 8 * 1024 * 1024 {
                conn.cancel(); return
            }
            self.read(conn, buffer: buf)
        }
    }

    private func send(_ conn: NWConnection, req: Request, resp: Response) {
        let head = "HTTP/1.1 \(resp.status) \(resp.statusText)\r\n"
            + "Content-Type: \(resp.contentType)\r\n"
            + "Content-Length: \(resp.body.count)\r\n"
            + "Cache-Control: \(resp.cacheControl)\r\n"
            + "Access-Control-Allow-Origin: *\r\n"
            + "Connection: close\r\n\r\n"
        var out = Data(head.utf8)
        if req.method != "HEAD" { out.append(resp.body) }
        conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
    }

    /// 头齐了就返回 Request；body 还没读全就返回 nil，让外层继续收。
    static func parse(_ buf: Data) -> Request? {
        guard let sep = buf.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let headText = String(decoding: buf[buf.startIndex..<sep.lowerBound], as: UTF8.self)
        var lines = headText.components(separatedBy: "\r\n")
        guard !lines.isEmpty else { return nil }
        let first = lines.removeFirst().split(separator: " ")
        guard first.count >= 2 else { return nil }
        let method = String(first[0])
        let target = String(first[1])

        var headers: [String: String] = [:]
        for l in lines {
            guard let i = l.firstIndex(of: ":") else { continue }
            let k = l[..<i].trimmingCharacters(in: .whitespaces).lowercased()
            let v = l[l.index(after: i)...].trimmingCharacters(in: .whitespaces)
            headers[k] = v
        }
        let want = Int(headers["content-length"] ?? "0") ?? 0
        let bodyStart = sep.upperBound
        let have = buf.distance(from: bodyStart, to: buf.endIndex)
        if have < want { return nil }
        let body = buf.subdata(in: bodyStart..<buf.index(bodyStart, offsetBy: want))

        var path = target
        var query: [String: String] = [:]
        if let q = target.firstIndex(of: "?") {
            path = String(target[..<q])
            for pair in target[target.index(after: q)...].split(separator: "&") {
                let kv = pair.split(separator: "=", maxSplits: 1)
                let k = String(kv[0]).removingPercentEncoding ?? String(kv[0])
                let v = kv.count > 1 ? (String(kv[1]).removingPercentEncoding ?? String(kv[1])) : ""
                query[k] = v
            }
        }
        return Request(method: method.uppercased(), path: path, query: query,
                       headers: headers, body: body)
    }
}
