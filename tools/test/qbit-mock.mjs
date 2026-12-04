// qBittorrent WebUI 的最小替身，只实现胶水用到的那三个接口。
//
// 为什么要它：真机验证要么连家里的盒子（不在同一张网），要么在本机装一个
// 190MB 的容器 —— 两个都不适合放进自动化测试。这个替身按 qBittorrent 4.6
// 的真实行为回话：登录给 SID cookie、提交返回 "Ok."、info 是任务数组。
// 它验的是胶水本身（请求怎么发、cookie 怎么带、任务怎么认），
// 不是 qBittorrent 的实现。
//
// 用法：node tools/test/qbit-mock.mjs --port 18080
//       node tools/test/qbit-mock.mjs --port 18080 --user admin --pass secret

import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export function startMock(opts = {}) {
  const port = Number(opts.port) || 18080;
  const USER = opts.user || "admin";
  const PASS = opts.pass ?? "adminadmin";
  /** 关了认证的 qBittorrent（WebUI 里勾了「对本机免登录」）：任何请求都放行 */
  const NOAUTH = !!opts.noauth;
  const SID = "mock-sid-" + Math.random().toString(36).slice(2, 10);
  /** 20 秒走完全程，够测「提交后立刻返回」和「等一会儿」两种语义 */
  const DURATION = Number(opts.duration) || 20000;
  const tasks = new Map();
  const calls = [];

  const hashOf = (s) => {
    const m = String(s).match(/urn:btih:([a-z0-9]+)/i);
    if (m && m[1].length === 40) return m[1].toLowerCase();
    return createHash("sha1").update(String(s)).digest("hex");
  };

  const view = (t) => {
    const p = Math.min(1, (Date.now() - t.added_on) / DURATION);
    return {
      hash: t.hash,
      name: t.name,
      progress: p,
      size: t.size,
      state: p >= 1 ? "stalledUP" : "downloading",
      save_path: t.save_path,
      content_path: `${t.save_path}/${t.name}`,
      added_on: Math.floor(t.added_on / 1000),
      category: "",
    };
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      calls.push({ method: req.method, path: url.pathname });
      const json = (code, obj, extra = {}) => {
        const b = JSON.stringify(obj);
        res.writeHead(code, {
          "content-type": "application/json; charset=utf-8",
          "content-length": Buffer.byteLength(b),
          "access-control-allow-origin": "*",
          ...extra,
        });
        res.end(b);
      };
      const text = (code, s, extra = {}) => {
        res.writeHead(code, {
          "content-type": "text/plain; charset=utf-8",
          "access-control-allow-origin": "*",
          ...extra,
        });
        res.end(s);
      };

      if (url.pathname === "/api/v2/auth/login" && req.method === "POST") {
        const f = new URLSearchParams(raw);
        if (f.get("username") !== USER || f.get("password") !== PASS) {
          return text(200, "Fails.");
        }
        if (NOAUTH) return text(200, "Ok.");
        return text(200, "Ok.", { "set-cookie": `SID=${SID}; path=/; HttpOnly` });
      }

      const cookie = req.headers.cookie || "";
      if (!NOAUTH && !cookie.includes(`SID=${SID}`)) {
        return text(403, "Forbidden");
      }

      if (url.pathname === "/api/v2/torrents/add" && req.method === "POST") {
        const f = new URLSearchParams(raw);
        const urls = String(f.get("urls") || "")
          .split(/\s+/)
          .filter(Boolean);
        if (!urls.length) return text(200, "Fails.");
        for (const u of urls) {
          const hash = hashOf(u);
          const name =
            u.startsWith("magnet:")
              ? `magnet-${hash.slice(0, 8)}.mkv`
              : String(u).split("/").pop().replace(/\.torrent$/, "") + ".mkv";
          tasks.set(hash, {
            hash,
            name,
            size: 734003200,
            save_path: f.get("savepath") || "/downloads",
            added_on: Date.now(),
          });
        }
        return text(200, "Ok.");
      }

      if (url.pathname === "/api/v2/torrents/info" && req.method === "GET") {
        const want = url.searchParams.get("hashes");
        let list = [...tasks.values()].map(view);
        if (want) list = list.filter((t) => want.split("|").includes(t.hash));
        return json(200, list);
      }

      if (url.pathname === "/__calls") return json(200, calls);
      return text(404, "not found");
    });
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        port,
        sid: SID,
        tasks,
        calls,
        user: USER,
        pass: PASS,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

// 直接跑：起服务并一直开着
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (k, d) => {
    const i = process.argv.indexOf("--" + k);
    return i > 0 ? process.argv[i + 1] : d;
  };
  const m = await startMock({
    port: arg("port", 18080),
    user: arg("user", "admin"),
    pass: arg("pass", "adminadmin"),
    duration: arg("duration", 20000),
    noauth: process.argv.includes("--noauth"),
  });
  console.log(JSON.stringify({ ok: true, port: m.port, user: m.user, pass: m.pass, sid: m.sid, noauth: process.argv.includes("--noauth") }));
}
