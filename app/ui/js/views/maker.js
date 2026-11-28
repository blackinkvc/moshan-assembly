// views/maker.js —— 模块制作：把「这台机器上已经有什么」摆成一张能做决定的台子。
//
// 为什么是嵌一页而不是重写一遍：market.html 那份页面已经是三栏（列表 / 预览 / 说明）、
// 数据内嵌、离线能开、205 KB 一个文件。重写等于把同一套逻辑维护两遍，改一处漏一处。
// 装配台这边只管三件事：把页面取过来、撑满视口、给它两个动作 ——
//   · 重扫本机：让 moshan-plugin 重读一遍本机装着的模块，换掉嵌在里面那份旧快照；
//   · 挂到中台：把选中的这一条写成中台侧栏的一行（走中台自己的 /api/apps/add）。
//
// 注意这两个都不是「推送 / 回灌」：推 GitHub、推完再让本机与线上对齐，是另一条链路，
// 现在没接。别把按钮叫成它没做的事 —— 上一版就是在这儿把「重扫」写成了「回灌」。
//
// 页面用 srcdoc 而不是 iframe src：重扫后是「刚生成的新 HTML」，它没有落成一个
// 能被 WebView 直接访问的路径（打包后 ui/ 是内嵌进二进制的，写不进去）。

import { h } from "../lib/dom.js";
import { btn, pagehd, toast } from "../components.js";
import { makerHtml, makerPush, isTauri } from "../lib/bridge.js";

let cache = null; // { html, stats, reg } —— 切页不重取，点「重扫本机」才刷新

export function viewMaker() {
  const frame = h("iframe.mk-frame", {
    title: "模块制作",
    // 要 allow-same-origin 才读得到里面选中的是哪一条；srcdoc 与父页同源，风险只在自己家
    sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
  });

  const say = h("div.mk-say", null, "正在读本机…");

  const paint = (data) => {
    if (!data || !data.html) {
      say.replaceChildren(h("b", null, "取不到页面"), h("span", null, data && data.note ? " · " + data.note : ""));
      return;
    }
    cache = data;
    // 里面那个「搭建画布 →」是相对链接，srcdoc 下会按父页地址解析，指到不存在的地方。
    // 给它一个 base，链接就落到 vendor/ 里那份 canvas.html 上。
    frame.srcdoc = data.html.replace("<head>", '<head><base href="vendor/">');
    const s = data.stats || {};
    const kids = [
      h("b", null, String(s.total || 0) + " 条"),
      h("span", null, " · 炼化 " + (s.refined || 0) + " · 自建 " + (s.self || 0) + " · 活着 " + (s.live || 0)),
      s.at ? h("span", null, " · " + s.at + " 生成") : null,
      data.note ? h("span.mk-warn", null, " · " + data.note) : null,
    ].filter(Boolean);
    say.replaceChildren(...kids);
  };

  const load = async (refresh) => {
    say.replaceChildren(h("span", null, refresh ? "重扫中：读本机装着的模块…" : "正在读本机…"));
    let data;
    try {
      data = await makerHtml(refresh);
    } catch (e) {
      data = { note: String((e && e.message) || e) };
    }
    paint(data);
    if (refresh) {
      toast(data && data.html ? "重扫完成：" + ((data.stats && data.stats.total) || "?") + " 条" : "重扫失败，还在看旧那份", 2400);
    }
  };

  // 里面选的是哪一条：两份文档同源，直接读 DOM，不必给那个页面加什么接口
  const picked = () => {
    try {
      const doc = frame.contentDocument;
      const on = doc && doc.querySelector("#list .item.on");
      return on ? on.dataset.id : null;
    } catch {
      return null;
    }
  };

  const push = async () => {
    const id = picked();
    if (!id) return toast("先在左边选一条", 1800);
    const it = (cache && cache.reg && cache.reg[id]) || null;
    const url = it && (it.url || (it.port ? "http://127.0.0.1:" + it.port + "/" : ""));
    if (!url) return toast("这条没有能推的地址（它只能在本机点开）", 2600);
    const r = await makerPush(it.name, url);
    if (r && r.ok) toast("已挂到中台侧栏：" + it.name, 2600);
    else toast("没挂上：" + ((r && r.error) || "未知原因"), 3000);
  };

  const bar = h(
    "div.mk-bar",
    null,
    say,
    h("span.mk-sp"),
    btn("挂到中台", {
      kind: "primary",
      size: "sm",
      iconName: "plug",
      tip: isTauri ? "把选中的这一条写成中台侧栏的一行，回中台点一下就能开" : "浏览器预览下加不了，用桌面版",
      onclick: push,
    }),
    btn("重扫本机", {
      kind: "ghost",
      size: "sm",
      iconName: "scan",
      tip: "重新读一遍本机装着的模块（中台清单、glue 账本、端口探活），只读不动文件",
      onclick: () => load(true),
    })
  );

  // 先给旧的那份（立刻有画面），再在后台取一份新的
  if (cache) paint(cache);
  setTimeout(async () => {
    const data = await makerHtml(false).catch(() => null);
    if (data && data.html) paint(data);
    else if (!cache) paint(data || {});
  }, 0);

  return h(
    "div.wrap.maker",
    null,
    pagehd({
      title: "模块制作",
      lead:
        "左边是本机真实装着的模块（炼化来的、自己写的、只登记的），中间是它现在的画面，右边是它从哪来、谁做的。" +
        "这里只做两件事：重扫本机、把选中的挂到中台侧栏。推 GitHub 不在这页。",
    }),
    bar,
    frame
  );
}
