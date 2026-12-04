// bridge.js —— 与 Tauri 壳的唯一通道。
// 在浏览器里直接打开 ui/index.html 时自动降级到 localStorage，界面不会因此崩。

// 用 typeof 兜一下：这个模块也会被 node 里的 CLI 间接 import（工程导入导出要复用），
// 直接写 window.__TAURI__ 会在没有 window 的环境里当场抛错。
const TAURI = typeof window !== "undefined" ? window.__TAURI__ : null;
const core = TAURI && TAURI.core;
const ev = TAURI && TAURI.event;

export const isTauri = !!(core && core.invoke);

const LS_KEY = "moshan.v2.state";

async function invoke(cmd, args) {
  if (!isTauri) throw new Error("not in tauri");
  return core.invoke(cmd, args);
}

export async function storeRead() {
  if (!isTauri) {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY) || "null");
    } catch {
      return null;
    }
  }
  try {
    return await invoke("store_read");
  } catch (e) {
    console.warn("store_read failed, falling back", e);
    return null;
  }
}

export async function storeWrite(value) {
  if (!isTauri) {
    localStorage.setItem(LS_KEY, JSON.stringify(value));
    return;
  }
  try {
    await invoke("store_write", { value });
  } catch (e) {
    console.warn("store_write failed", e);
  }
}

export async function appInfo() {
  if (!isTauri) {
    return {
      version: "2.0.0-dev",
      platform: "web",
      data_dir: "(浏览器预览，无本地数据目录)",
      theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    };
  }
  try {
    return await invoke("app_info");
  } catch {
    return { version: "2.0.0", platform: "tauri", data_dir: "", theme: "light" };
  }
}

export async function revealDataDir() {
  if (!isTauri) return null;
  try {
    return await invoke("reveal_data_dir");
  } catch {
    return null;
  }
}

/** 存一个文件，回「存在哪」（没存成返回 null）。
    浏览器里走 blob + a[download]；Tauri 里交给 Rust 落盘——
    WebView 拦 blob 下载时是静默的，点了没反应比报错更难受。 */
export async function saveFile(name, bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (isTauri) {
    try {
      return await invoke("save_file", { name, bytes: Array.from(u8) });
    } catch (e) {
      console.warn("save_file failed", e);
      return null;
    }
  }
  try {
    const blob = new Blob([u8], { type: name.endsWith(".zip") ? "application/zip" : "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return name;
  } catch {
    return null;
  }
}

/** 原生菜单点击 → 前端动作 */
export function onMenu(cb) {
  if (!isTauri || !ev) return () => {};
  let unlisten = null;
  ev.listen("menu", (e) => cb(e.payload)).then((fn) => (unlisten = fn));
  return () => unlisten && unlisten();
}

/* ── 本机清单（模块制作 / 工作台共用）────────────────────────
   这一页的内容是一份自包含 HTML（列表/预览/说明都在里面）。
   为什么整页传过来而不是 iframe src：重扫之后那份是刚生成的，
   没有落成 WebView 能直接访问的路径（打包后 ui/ 是嵌进二进制的）。

   两个页面读的是同一份：模块制作要「它从哪个项目来」，工作台要「它长什么样、
   现在能不能用」，都是这几块内嵌 JSON。所以只读一次，切页不必重扫本机。 */

let PAGE = null; // { html, stats, note } —— 进程内缓存，点「重扫」才换

/** 页面里某一块内嵌 JSON（registry / catalog / shots / official…）。
    模板把 `</` 转成 `<\/` 免得提前闭合 <script>；JSON 里那是合法转义，parse 一次就还原。 */
function readBlock(html, id) {
  const re = new RegExp('<script id="' + id + '" type="application/json">([\\s\\S]*?)</script>');
  const m = html.match(re);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

async function pageRaw(refresh = false) {
  if (PAGE && !refresh) return PAGE;
  let r;
  if (isTauri) {
    try {
      r = await invoke("maker_html", { refresh });
    } catch (e) {
      r = { html: "", note: String((e && e.message) || e) };
    }
  } else {
    try {
      const res = await fetch("vendor/maker.html", { cache: "no-store" });
      r = res.ok
        ? { html: await res.text() }
        : { html: "", note: `取不到 vendor/maker.html（${res.status}）` };
    } catch (e) {
      r = { html: "", note: "浏览器预览下取不到页面：" + e.message };
    }
  }
  if (r && r.html) PAGE = r;
  return r;
}

/** 从页面里那把内嵌的 registry 里读出「有多少条、哪几条活着、各自的地址」。
    推送要按 id 找到 url，所以顺手把整张表带出来，不另开一次请求。 */
function digest(html) {
  const m = html.match(/<script id="registry" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return { stats: {}, reg: {} };
  try {
    const ps = JSON.parse(m[1]).plugins || [];
    const reg = {};
    for (const p of ps) reg[p.id] = { name: p.name, url: p.url || "", port: p.port || null };
    return {
      reg,
      stats: {
        total: ps.length,
        refined: ps.filter((p) => p.kind === "refined").length,
        self: ps.filter((p) => p.kind === "self").length,
        live: ps.filter((p) => p.live).length,
      },
    };
  } catch {
    return { stats: {}, reg: {} };
  }
}

export async function makerHtml(refresh = false) {
  const r = await pageRaw(refresh);
  if (!r.html) return r;
  return Object.assign({}, r, digest(r.html));
}

/** 工作台要的四块：本机模块、软件目录、本机实拍、作者挑的产品图。
    同一份页面，只是把 JSON 整块解出来（模块制作那边只要摘要，这边要全文）。 */
export async function toolboxData(refresh = false) {
  const r = await pageRaw(refresh);
  if (!r.html) return { note: r.note || "取不到本机清单" };
  const reg = readBlock(r.html, "registry") || {};
  const cat = readBlock(r.html, "catalog") || {};
  return {
    at: reg.updated_at || "",
    plugins: reg.plugins || [],
    entries: cat.entries || [],
    caps: cat.capabilities || [],
    origins: cat.origins || [],
    shots: readBlock(r.html, "shots") || {},
    official: readBlock(r.html, "official") || {},
    note: r.note || "",
  };
}

/** 中台在本机的地址与令牌（`{ base, token }`）。
    端口每次起会顺延，所以问壳要，别在前端写死 —— 写死的那份早在换端口那天就错了；
    令牌是给面板页用的：它要从 `?k=` 收一次，之后自己的 `/api/*` 才带得上 `x-token`。 */
export async function moshanConn() {
  if (!isTauri) return { base: "", token: "" };
  try {
    const c = await invoke("moshan_conn");
    return { base: (c && c.base) || "", token: (c && c.token) || "" };
  } catch {
    return { base: "", token: "" };
  }
}

/** 挂到中台：把一条现成入口写成中台侧栏的一行（走 /api/apps/add）。
    桌面版才有：浏览器里没有本地凭据，也没有落盘的路。 */
export async function makerPush(name, url) {
  if (!isTauri) return { ok: false, error: "浏览器预览下挂不了，用桌面版" };
  try {
    return await invoke("maker_push", { name, url });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* ── 推送 / 回灌 ─────────────────────────────────────────────
   对象是仓库本身（这份装配台源码），跟上面那三个模块动作不是一回事：
   推送 = 本地提交推到 origin/main；回灌 = 取回线上，确认本机与线上一致。 */

/** 仓库现状：分支、HEAD、未提交的文件、领先/落后几个提交。
    领先落后是按本机记的 origin/main 算的，所以另给一个「上次取回」的时间。 */
export async function repoState() {
  if (!isTauri) return { ok: false, note: "浏览器预览下读不到仓库" };
  try {
    return Object.assign({ ok: true }, await invoke("repo_state"));
  } catch (e) {
    return { ok: false, note: String((e && e.message) || e) };
  }
}

/** 推送并回灌。push=false 时只做后半段：取回线上、落后就快进。 */
export async function repoSync(push = true, message = "") {
  if (!isTauri) return { ok: false, error: "浏览器预览下推不了，用桌面版" };
  try {
    return await invoke("repo_sync", { push, message });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* ── 插件仓库 ───────────────────────────────────────────────
   读索引、起停、装进中台。全是桌面版才有：它们要动本机进程和文件，
   浏览器预览里只能看那份静态索引（views/plugins.js 会退回 data/plugins.js）。 */

/** 仓库里的插件 + 哪些正在跑（跑着的会带一个 dev 段）。 */
export async function pluginList() {
  if (!isTauri) throw new Error("浏览器预览里读不到本机（用桌面版）");
  return invoke("plugin_list");
}

/** 起一个插件：临时端口、数据在它自己的 .dev 下，不碰中台那份。 */
export async function pluginRun(id) {
  if (!isTauri) throw new Error("浏览器预览里起不了，用桌面版");
  return invoke("plugin_run", { id });
}

export async function pluginStop(id) {
  if (!isTauri) throw new Error("浏览器预览里停不了，用桌面版");
  return invoke("plugin_stop", { id });
}

/** 把一条桌面应用叫到前台（跑着的切过去，没跑的就拉起）。
    桌面应用没有网页界面，装配台能做的只有这一件事 —— 交给炼化的胶水服务（8790），
    它认得每条的形状（.app / xcode / electron），装配台不另记一套。 */
export async function glueLaunch(id) {
  if (!isTauri) throw new Error("浏览器预览里叫不起来，用桌面版");
  return invoke("glue_launch", { id });
}

/** 装到本机：装配台自己那份，从 GitHub 拉，落到 Application Support/…/_插件/<id>。 */
export async function pluginInstallSelf(id) {
  if (!isTauri) return { ok: false, error: "浏览器预览里装不了，用桌面版" };
  try {
    return await invoke("plugin_install_self", { id });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 装进中台：中台自己从 GitHub 拉一份，落到 ~/Documents/Moshan/_插件/<id>。 */
export async function pluginInstall(id) {
  if (!isTauri) return { ok: false, error: "浏览器预览里装不了，用桌面版" };
  try {
    return await invoke("plugin_install", { id });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export async function pluginIndex() {
  if (!isTauri) return { ok: false, error: "浏览器预览里生成不了索引，用桌面版" };
  try {
    return await invoke("plugin_index");
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export async function pluginNew(id, name, category) {
  if (!isTauri) return { ok: false, error: "浏览器预览里建不了插件，用桌面版" };
  try {
    return await invoke("plugin_new", { id, name, category });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 用系统默认浏览器开一个地址。
    WebView 不处理 window.open 的外链（会开成空白或什么都不做），所以桌面版走 Rust 的 open_url；
    浏览器预览下退回 window.open，行为一样。 */
export async function openUrl(url) {
  if (isTauri) {
    try {
      await invoke("open_url", { url });
      return true;
    } catch (e) {
      console.warn("open_url failed, falling back", e);
    }
  }
  window.open(url, "_blank", "noopener");
  return true;
}

/** 由壳去发 HTTP（curl 子进程）。
    为什么不让 WebView 自己 fetch：qBittorrent / Jellyfin 这些自建服务的 WebUI
    不会发 Access-Control-Allow-Origin，跨域请求在 WKWebView 里会被直接拦掉，
    人看到的是「网络错误」，其实服务好好的。走壳就绕开了同源策略。 */
export async function httpFetch({ method = "GET", url, headers = {}, body, timeout = 20000 }) {
  if (!isTauri) throw new Error("not in tauri");
  const list = Object.entries(headers || {}).map(([k, v]) => [k, String(v)]);
  return invoke("http_fetch", { method, url, headers: list, body: body ?? null, timeout });
}
