// qBittorrent —— 第一个真跑的具体模块。
//
// 为什么从它开始：WebUI 的 REST API 完整、语义清楚（登录 → 提交 → 查进度），
// 而且它是「把外来的东西拉进来」这一类模块的典型。把这一条打通，
// 后面的 Jellyfin / Immich / Alist 就是照着填。
//
// 它做的事不是「等下载完」——那是几十分钟的事，画布不能挂在那里。
// 它的语义是：**把种子交给下载器，并把任务状态带出来**。
// 需要真等的时候把 waitSec 调大，它才轮询到完成。

import { registerGlue } from "./index.js";
import { httpText, cookieOf } from "../http.js";

const MODULE = "moshan.qbittorrent.torrent";

/** 会话缓存：同一进程里不重复登录（密码改了或 cookie 过期会自动重登一次） */
const SESS = new Map();

function baseOf(p) {
  if (p.host) return String(p.host).replace(/\/+$/, "");
  return `http://127.0.0.1:${p.port || 8080}`;
}

function passOf(p) {
  if (p.pass) return String(p.pass);
  // 密码不写进 project.json：留空时读环境变量，工程可以放心进 git
  const env = typeof process !== "undefined" && process.env ? process.env.MOSHAN_QBIT_PASS : "";
  return env || "";
}

function form(obj) {
  return Object.entries(obj)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v == null ? "" : v)}`)
    .join("&");
}

async function login(api, base, user, pass) {
  const key = `${base}|${user}|${pass}`;
  const cached = SESS.get(key);
  if (cached) return cached;

  let r;
  try {
    r = await api.http(`${base}/api/v2/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ username: user, password: pass }),
      timeout: 8000,
    });
  } catch (e) {
    const tail = e.corsLikely
      ? `；浏览器预览会被跨域拦掉，换桌面壳跑（${e.message}）`
      : `（${e.message}）`;
    throw new Error(`连不上 qBittorrent（${base}）—— WebUI 开着吗？端口对吗？${tail}`);
  }
  if (r.status === 403) {
    throw new Error(`${base} 回了 403：多半是连续输错密码被临时封了，等 15 分钟或重启 WebUI`);
  }
  if (r.status !== 200) {
    throw new Error(`${base} 登录失败：HTTP ${r.status} ${String(r.text).slice(0, 80)}`);
  }
  if (String(r.text).trim() !== "Ok.") {
    throw new Error(`账号或密码不对（${user}）。密码可以留空、改用环境变量 MOSHAN_QBIT_PASS`);
  }
  const sid = cookieOf(r.headers, "SID");
  const sess = { sid, user, pass };
  if (!sid) {
    // 两种可能：服务端关了认证（那就不用 cookie），或者浏览器跨域读不到 Set-Cookie。
    // 探一下任务列表就能分开 —— 别再让后面的 add 报个看不懂的 403。
    const probe = await api.http(`${base}/api/v2/torrents/info`, { timeout: 5000 });
    if (probe.status === 403) {
      throw new Error(
        "登录过了，但拿不到 SID cookie：浏览器跨域读不到 Set-Cookie。在桌面壳里跑（壳走 curl 发请求），或者用 studio.mjs run"
      );
    }
  }
  SESS.set(key, sess);
  return sess;
}

async function call(api, base, sess, path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (sess.sid) headers.cookie = `SID=${sess.sid}`;
  return api.http(`${base}${path}`, { ...opts, headers, timeout: opts.timeout || 10000 });
}

/** magnet 里的 btih 是任务的身份；http 种子没有，只能靠「前后差集」认 */
function hashOf(url) {
  const m = String(url).match(/urn:btih:([a-z0-9]+)/i);
  if (!m) return "";
  const h = m[1].toLowerCase();
  if (h.length === 40) return h;
  // base32 → hex（qBittorrent 的 info 里一律是 hex）
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of h.toUpperCase()) {
    const i = A.indexOf(ch);
    if (i < 0) return "";
    bits += i.toString(2).padStart(5, "0");
  }
  let hex = "";
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex.slice(0, 40);
}

async function info(api, base, sess, hashes) {
  const q = hashes ? `?hashes=${hashes}` : "";
  const r = await call(api, base, sess, `/api/v2/torrents/info${q}`);
  if (r.status === 403) {
    SESS.delete(`${base}|${sess.user}|${sess.pass}`);
    throw new Error("会话过期（403），已清掉缓存，再跑一次即可");
  }
  if (r.status !== 200) throw new Error(`查任务列表失败：HTTP ${r.status}`);
  try {
    return JSON.parse(r.text || "[]");
  } catch {
    throw new Error(`任务列表不是 JSON：${String(r.text).slice(0, 100)}`);
  }
}

const pct = (x) => Math.round(Number(x || 0) * 1000) / 10;

function pathOf(t) {
  if (t.content_path) return t.content_path;
  const dir = String(t.save_path || "").replace(/\/+$/, "");
  return dir ? `${dir}/${t.name}` : t.name;
}

registerGlue(
  MODULE,
  async (n, api) => {
    const p = n.params || {};
    const base = baseOf(p);
    const user = p.user || "admin";
    const url = String(api.inputOf(n.id, "url") || "").trim();
    if (!url) return { status: "err", msg: "上游没给地址（要 magnet: 或 .torrent 的 http 链接）" };

    const sess = await login(api, base, user, passOf(p));

    // 先记一份现有任务，用来认「刚加进去的那条」（http 种子没有 hash 可比）
    const before = new Set((await info(api, base, sess)).map((t) => t.hash));

    const add = await call(api, base, sess, "/api/v2/torrents/add", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form({ urls: url, savepath: p.dir || "", autoTMM: "true" }),
      timeout: 15000,
    });
    const addText = String(add.text || "").trim();
    if (add.status !== 200) {
      return { status: "err", msg: `提交失败：HTTP ${add.status} ${addText.slice(0, 80)}` };
    }
    if (/^fails?\.?$/i.test(addText)) {
      return { status: "err", msg: "下载器拒收了这个种子（Fails.）—— 磁力链可能已经失效" };
    }

    // 认任务：magnet 用 hash，http 种子用前后差集
    let task = null;
    const want = hashOf(url);
    for (let i = 0; i < 12; i++) {
      const list = want ? await info(api, base, sess, want) : await info(api, base, sess);
      task = want ? list[0] || null : list.find((t) => !before.has(t.hash)) || null;
      if (task) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!task) {
      return { status: "err", msg: "提交成功但任务列表里没找到它（可能被过滤规则拦了）" };
    }

    // 需要真等的时候才等；默认只交出去
    const wait = Number(p.waitSec) || 0;
    const deadline = Date.now() + wait * 1000;
    while (wait > 0 && Number(task.progress || 0) < 1 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1000));
      const one = await info(api, base, sess, task.hash);
      if (one[0]) task = one[0];
      api.emit?.(`「${task.name}」${pct(task.progress)}% · ${task.state}`, "sys", n);
    }

    const done = Number(task.progress || 0) >= 1;
    if (wait > 0 && !done) {
      return { status: "err", msg: `等了 ${wait}s 还没下完（${pct(task.progress)}%）—— 任务已留在下载器里` };
    }

    const path = pathOf(task);
    // qBittorrent 多半在容器里，它说的 /downloads 在宿主机上是另一个路径。
    // 填了「本机目录」就换过去，下游（写文件、媒体库）拿到的是能直接打开的路径。
    const inner = String(p.dir || "/downloads").replace(/\/+$/, "");
    const outer = String(p.hostDir || "").replace(/\/+$/, "");
    const local = outer && path.startsWith(inner) ? outer + path.slice(inner.length) : path;

    api.put(n.id, "files", [local]);
    api.put(n.id, "items", [
      {
        title: task.name,
        path: local,
        inner,
        hash: task.hash,
        progress: Number(task.progress || 0),
        size: Number(task.size || 0),
        state: task.state,
      },
    ]);

    const size = Number(task.size || 0);
    const human = size > 1 << 30 ? `${(size / (1 << 30)).toFixed(1)} GB` : `${Math.round(size / 1048576)} MB`;
    return {
      status: "ok",
      msg: done
        ? `已下完「${task.name}」· ${human} → ${local}`
        : `已交给下载器：「${task.name}」· ${human} · ${pct(task.progress)}%（${task.state}）`,
    };
  },
  {
    // 给界面看的说明：这个模块能真跑，需要什么
    needs: "qBittorrent WebUI 可达",
    since: "2026-12-04",
  }
);
