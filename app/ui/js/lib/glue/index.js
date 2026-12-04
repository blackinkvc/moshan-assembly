// glue —— 具体模块的「真跑」实现。
//
// 抽象节点（抓正文、分类、写文件）在 studio-run.js 里直接写死了，因为它们不依赖
// 任何外部软件。具体模块（qBittorrent、Jellyfin、Immich…）各说各的接口，写进
// 同一个 switch 会变成几百行 if，所以拆到这里：一个模块一个文件，注册进来。
//
// 约定：
//   registerGlue("moshan.qbittorrent.torrent", async (n, api) => ({ status, msg }))
//
//   status: ok | skip | err —— 与抽象节点同一套语义，别自创
//   api.inputOf(id, port) / api.put(id, port, v) / api.ctx.files / api.emit(msg, kind)
//   api.http —— 统一的 HTTP 出口（node 走 fetch、桌面壳走 curl、浏览器降级 fetch）
//
// 胶水必须能在三个地方跑：浏览器、Tauri 壳、node CLI。所以不许碰 DOM，
// 也不许直接 fetch —— 一律用 api.http。

const REG = new Map();

export function registerGlue(id, fn, meta = {}) {
  if (typeof fn !== "function") throw new Error(`胶水 ${id} 不是函数`);
  REG.set(id, { fn, meta });
}

export function glueOf(id) {
  const hit = REG.get(id);
  return hit ? hit.fn : null;
}

export function glueMeta(id) {
  const hit = REG.get(id);
  return hit ? hit.meta : null;
}

export function glueIds() {
  return [...REG.keys()].sort();
}

/** 有胶水的模块数 / 总数 —— 界面上用来显示「能真跑的模块」有多少 */
export function glueStats() {
  return { wired: REG.size };
}
