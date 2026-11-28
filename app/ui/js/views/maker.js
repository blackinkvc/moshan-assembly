// views/maker.js —— 模块制作：本机装着的模块摆成一张能看、能选的台子。
//
// 页面本身是 moshan-plugin 生成的 market.html（列表 / 预览 / 说明三栏，一个文件、离线能开）。
// 这里不重写它，只做两件事：
//   · 让它以「嵌进来」的样子出现 —— 去掉它自己的品牌、跳转、底栏这些当独立门户才需要的部件；
//   · 给它两个属于本页的动作 —— 重扫本机、挂到中台。
//
// 仓库（推送并回灌）挪去了顶栏：那是这份装配台的源码，跟列表里选中的模块不是一类东西。

import { h } from "../lib/dom.js";
import { btn, pagehd, toast } from "../components.js";
import { makerHtml, makerPush } from "../lib/bridge.js";

const MOSHAN = "http://127.0.0.1:8325"; // 中台的地址：本机条目的相对路径按它补全

let cache = null; // { html, stats, reg } —— 切页不重取，点「重扫本机」才刷新

export function viewMaker() {
  const frame = h("iframe.mk-frame", {
    title: "本机模块",
    // 要 allow-same-origin 才读得到里面选中的是哪一条；srcdoc 与父页同源，风险只在自己家
    sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
  });

  const say = h("span.mk-say", { hidden: true });

  const pickBtn = btn("挂到中台", {
    kind: "primary",
    size: "sm",
    iconName: "plug",
    disabled: true,
    tip: "先在左边选一条",
    onclick: () => push(),
  });

  const scanBtn = btn("重扫本机", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "重读本机装着的模块（中台清单、glue 账本、端口探活），只读不动文件",
    onclick: () => load(true),
  });

  /* 里面选中的是哪一条、当前在哪个标签下面。
     两份文档同源，直接读 DOM，不必给那个页面加一套接口。 */
  const look = () => {
    try {
      const doc = frame.contentDocument;
      if (!doc) return { tab: "plugins", id: null, it: null };
      const tab = (doc.querySelector("main") || {}).dataset?.tab || "plugins";
      const on = doc.querySelector("#list .item.on");
      const id = on ? on.dataset.id : null;
      const it = (id && cache && cache.reg && cache.reg[id]) || null;
      return { tab, id, it };
    } catch {
      return { tab: "plugins", id: null, it: null };
    }
  };

  const urlOf = (it) => {
    const u = it && it.url ? String(it.url) : "";
    if (!u) return "";
    return u.startsWith("/") ? MOSHAN + u : u;
  };

  /* 按钮能不能按，取决于里面选了什么。不能按时把原因写在提示里，
     而不是按下去再弹一句「没有地址」—— 那是把问题推给用户去猜。 */
  const syncPick = () => {
    const { tab, id, it } = look();
    const url = urlOf(it);
    let why = "";
    if (tab !== "plugins") why = "软件目录里的还没装到本机，装好之后才挂得上";
    else if (!id) why = "先在左边选一条";
    else if (!url) why = "这一条没有可以挂的地址";
    pickBtn.disabled = !!why;
    pickBtn.dataset.tip = why || "把选中的这一条写成中台侧栏的一行";
  };

  const bind = () => {
    let doc;
    try {
      doc = frame.contentDocument;
    } catch {
      return;
    }
    if (!doc) return;
    const again = () => setTimeout(syncPick, 0);
    doc.addEventListener("click", again, true);
    doc.addEventListener("keydown", again, true);
    const main = doc.querySelector("main");
    if (main) new MutationObserver(again).observe(main, { attributes: true, attributeFilter: ["data-tab"] });
    const list = doc.getElementById("list");
    if (list) new MutationObserver(again).observe(list, { childList: true, subtree: true, attributes: true });
    syncPick();
  };
  frame.addEventListener("load", bind);

  const paint = (data) => {
    if (!data || !data.html) {
      say.hidden = false;
      say.replaceChildren(h("b", null, "取不到页面"), h("span", null, data && data.note ? " · " + data.note : ""));
      scanBtn.disabled = false;
      scanBtn.querySelector("span").textContent = "重扫本机";
      return;
    }
    cache = data;
    // 里面那个「搭建画布 →」是相对链接，srcdoc 下会按父页地址解析，指到不存在的地方。
    // 给它一个 base，链接就落到 vendor/ 里那份 canvas.html 上。
    // body.embed：去掉品牌、跳转、统计胶囊、底栏 —— 这些是它当独立门户时才需要的。
    frame.srcdoc = data.html
      .replace("<head>", '<head><base href="vendor/">')
      .replace("<body>", '<body class="embed">');
    say.hidden = true;
    scanBtn.disabled = false;
    scanBtn.querySelector("span").textContent = "重扫本机";
  };

  const load = async (refresh) => {
    if (refresh) {
      scanBtn.disabled = true;
      scanBtn.querySelector("span").textContent = "重扫中…";
      say.hidden = false;
      say.replaceChildren(h("span", null, "正在读本机装着的模块…"));
    }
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

  const push = async () => {
    const { it } = look();
    const url = urlOf(it);
    if (!it || !url) return;
    const r = await makerPush(it.name, url);
    if (r && r.ok) toast("已挂到中台侧栏：" + it.name, 2600);
    else toast("没挂上：" + ((r && r.error) || "未知原因"), 3000);
  };

  if (cache) paint(cache);
  else setTimeout(() => load(false), 0);

  return h(
    "div.wrap.maker",
    null,
    pagehd({
      title: "模块制作",
      lead: "本机装着的东西都在这儿：炼化来的、自己写的、只登记地址的。左边选一条，中间是它自己的界面，右边是它从哪个项目来。",
      aside: h("div.row.gap-2", null, say, scanBtn, pickBtn),
    }),
    frame
  );
}
