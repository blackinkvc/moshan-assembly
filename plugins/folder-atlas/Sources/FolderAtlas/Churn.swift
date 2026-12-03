import Foundation

/// 单个文件的改动统计（来自 git log --numstat）
struct ChurnStat {
    var commits = 0
    var insertions = 0
    var deletions = 0
    var last: Date?
    var authors: Set<String> = []

    var touched: Int { insertions + deletions }
}

/// git 改动热度采集。
/// 只读、只在目录是 git 工作区时跑一次，失败就静默返回空——没有 git 不该影响任何其它视图。
enum Churn {

    struct Result {
        var stats: [String: ChurnStat]   // key: 相对扫描根的文件路径
        var repoRoot: String
        var commits: Int
    }

    /// 在后台队列里跑，回调回主线程
    static func collect(dir: URL, filePaths: [String], limit: Int = 800,
                        completion: @escaping (Result?) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            let out = read(dir: dir, filePaths: filePaths, limit: limit)
            DispatchQueue.main.async { completion(out) }
        }
    }

    private static func read(dir: URL, filePaths: [String], limit: Int) -> Result? {
        guard isGitWorkTree(dir) else { return nil }
        // git 的 numstat 路径相对仓库根；扫描路径相对被扫目录，两者差一个前缀
        let toplevel = run(dir: nil, args: ["git", "-C", dir.path, "rev-parse", "--show-toplevel"])
            .flatMap { String(data: $0, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) }
        var prefix = ""
        if let toplevel, !toplevel.isEmpty {
            let base = dir.standardizedFileURL.path
            if base != toplevel, base.hasPrefix(toplevel + "/") {
                prefix = String(base.dropFirst(toplevel.count + 1)) + "/"
            }
        }

        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        p.arguments = ["git", "-C", dir.path, "log", "--no-renames", "--numstat",
                       "--pretty=format:%x01%at", "-n", "\(limit)"]
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice

        do { try p.run() } catch { return nil }

        // 大仓库的 numstat 可能几十 MB，超过 8 秒就放弃，不让它拖住启动
        let deadline = Date().addingTimeInterval(8)
        while p.isRunning && Date() < deadline {
            usleep(30_000)
        }
        if p.isRunning {
            p.terminate()
            return nil
        }

        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { return nil }

        // 扫描根的相对路径集合，用来对齐 git 给出的仓库相对路径
        let known = Set(filePaths)
        var stats: [String: ChurnStat] = [:]
        var commits = 0
        var ts: Date?

        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("\u{01}") {
                commits += 1
                let raw = line.dropFirst()
                if let v = Double(raw) { ts = Date(timeIntervalSince1970: v) }
                continue
            }
            let parts = line.split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false)
            guard parts.count == 3 else { continue }
            let add = Int(parts[0]) ?? 0
            let del = Int(parts[1]) ?? 0
            var path = String(parts[2])
            if path.hasPrefix("\"") && path.hasSuffix("\"") {
                path = String(path.dropFirst().dropLast())
            }
            if !prefix.isEmpty, path.hasPrefix(prefix) { path = String(path.dropFirst(prefix.count)) }
            guard let hit = match(path, known: known) else { continue }
            var st = stats[hit] ?? ChurnStat()
            st.commits += 1
            st.insertions += add
            st.deletions += del
            if let ts, (st.last ?? .distantPast) < ts { st.last = ts }
            stats[hit] = st
        }

        guard !stats.isEmpty else { return nil }
        return Result(stats: stats, repoRoot: dir.lastPathComponent, commits: commits)
    }

    /// git 的路径相对仓库根，扫描的路径相对被扫目录：从末尾往前缩，命中哪个算哪个
    private static func match(_ path: String, known: Set<String>) -> String? {
        if known.contains(path) { return path }
        let segs = path.split(separator: "/")
        guard segs.count > 1 else { return nil }
        for i in 1..<segs.count {
            let candidate = segs[i...].joined(separator: "/")
            if known.contains(candidate) { return candidate }
        }
        return nil
    }

    private static func run(dir: URL?, args: [String]) -> Data? {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        p.arguments = args
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return nil }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return p.terminationStatus == 0 ? data : nil
    }

    static func isGitWorkTree(_ dir: URL) -> Bool {
        let fm = FileManager.default
        var probe = dir
        for _ in 0..<4 {
            if fm.fileExists(atPath: probe.appendingPathComponent(".git").path) { return true }
            let parent = probe.deletingLastPathComponent()
            if parent.path == probe.path { break }
            probe = parent
        }
        return false
    }
}
