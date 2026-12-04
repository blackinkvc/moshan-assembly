// http.js —— 胶水唯一的 HTTP 出口。
//
// 三个宿主，三条路：
//   · node（CLI / 测试）     —— 直接 fetch，没有同源策略
//   · Tauri 壳（工作室）     —— 走 Rust 的 http_fetch（curl 子进程），因为 WKWebView
//                              里 fetch 到 127.0.0.1:8080 会被 CORS 拦，而 qBittorrent
//                              这类软件的 WebUI 根本不会发 Access-Control-Allow-Origin
//   · 纯浏览器（预览）       —— 降级 fetch，能通就通，通不了如实报错
//
// 返回统一成 { status, headers, text, via }：
//   headers 的键是小写；同名多值（set-cookie）用换行拼起来。

import { isTauri, httpFetch } from "./bridge.js";

const isNode = typeof process !== "undefined" && !!(process.versions && process.versions.node);

export async function httpText(url, opts = {}) {
  const { method = "GET", headers = {}, body, timeout = 20000 } = opts;

  if (isTauri) {
    const r = await httpFetch({ method, url, headers, body, timeout });
    return { status: r.status, headers: r.headers || {}, text: r.body || "", via: "tauri" };
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { method, headers, body, signal: ctl.signal });
    const text = await res.text();
    const h = {};
    res.headers.forEach((v, k) => {
      const key = k.toLowerCase();
      h[key] = h[key] ? h[key] + "\n" + v : v;
    });
    // node 的 Headers 会把多条 set-cookie 合并成一条带逗号的，这里取回原始数组
    if (typeof res.headers.getSetCookie === "function") {
      const list = res.headers.getSetCookie();
      if (list.length) h["set-cookie"] = list.join("\n");
    }
    return { status: res.status, headers: h, text, via: isNode ? "node" : "fetch" };
  } catch (e) {
    // 浏览器里 fetch 抛 TypeError 时，分不清「服务没开」和「跨域被拦」——
    // 打上标记，让上层在文案里把第二种可能说出来，别让人对着「连不上」瞎猜。
    if (!isNode && (e.name === "TypeError" || /Failed to fetch|NetworkError/i.test(e.message))) {
      e.corsLikely = true;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function httpJson(url, opts = {}) {
  const r = await httpText(url, opts);
  let data = null;
  try {
    data = r.text ? JSON.parse(r.text) : null;
  } catch {
    throw new Error(`返回的不是 JSON（HTTP ${r.status}）：${r.text.slice(0, 120)}`);
  }
  return { ...r, data };
}

/** 从响应头里挑出某个 cookie 的值 */
export function cookieOf(headers, name) {
  const raw = headers["set-cookie"] || "";
  for (const line of raw.split("\n")) {
    const m = line.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
    if (m) return m[1];
  }
  return "";
}
