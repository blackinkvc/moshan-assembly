// views/maker.js —— 模块制作：本机装着的模块摆成一张能看、能选的台子。
//
// 页面本身是 moshan-plugin 生成的 market.html（预览 / 说明两栏，一个文件、离线能开）。
// 这里不重写它，只做三件事：
//   · 让它以「嵌进来」的样子出现 —— 去掉它自己的品牌、跳转、底栏这些当独立门户才需要的部件；
//   · **把它左边那列列表收掉** —— 那一列改用侧栏那份共用列表（views/nav-list.js），
//     页面里不再重复一张「本机模块」卡片，中间那块就能全留给预览；
//   · 给它两个属于本页的动作 —— 重扫本机、挂到中台。
//
// 列表在侧栏，但选中哪一条仍然由 iframe 里那份市场页决定：侧栏点一下，
// 就在里面点一下对应那行（它的 #list 还在，只是不显示），两边永远同一个「当前」。
//
// 仓库（推送并回灌）挪去了顶栏：那是这份装配台的源码，跟列表里选中的模块不是一类东西。

import { h } from "../lib/dom.js";
import { btn, pagehd, toast } from "../components.js";
import { makerHtml, makerPush } from "../lib/bridge.js";
import { createNavList } from "./nav-list.js";

const MOSHAN = "http://127.0.0.1:8325"; // 中台的地址：本机条目的相对路径按它补全

let cache = null; // { html, stats, reg } —— 切页不重取，点「重扫本机」才刷新

/* 侧栏那份列表是共用组件，挂载由外壳叫（见 main.js 的 renderNav）。 */
let hookNav = null;

export function mountMakerNav(slot, inline) {
  if (hookNav) hookNav(slot, inline);
}

export function viewMaker() {
  hookNav = null;

  const frame = h("iframe.mk-frame", {
    title: "本机模块",
    // 要 allow-same-origin 才读得到里面选中的是哪一条；srcdoc 与父页同源，风险只在自己家
    sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.mk-body", null, inlineSlot, frame);

  const say = h("span.mk-say", { hidden: true });

  const pickBtn = btn("挂到中台", {
    kind: "primary",
    size: "sm",
    iconName: "plug",
    disabled: true,
    tip: "先在侧栏选一条",
    onclick: () => push(),
  });

  const scanBtn = btn("重扫本机", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "重读本机装着的模块（中台清单、glue 账本、端口探活），只读不动文件",
    onclick: () => load(true),
  });

  const nav = createNavList({
    onPick: (it, tab) => applyPick(it, tab),
    onPlace: (inline) => bodyEl.classList.toggle("mk-body--3", inline),
  });

  hookNav = (slot, inline) => nav.mount(slot, inline || inlineSlot);

  /* ══ 与里面那份市场页对齐 ══════════════════════════════ */

  const doc = () => {
    try {
      return frame.contentDocument || null;
    } catch {
      return null;
    }
  };

  /** 侧栏点到谁，里面就点到谁；换标签页也一样（它的 tabs 还在，只是不显示了）。 */
  function applyPick(it, tab) {
    const d = doc();
    if (!d) return;
    const tb = d.querySelector(`.tabs [data-tab="${tab}"]`);
    if (tb && !tb.classList.contains("on")) tb.click();
    if (!it) return;
    // 切标签会重排列表，等它这一拍落定再点
    setTimeout(() => {
      const d2 = doc();
      if (!d2) return;
      const row = d2.querySelector(`#list .item[data-id="${it.id}"]`);
      if (row && !row.classList.contains("on")) row.click();
      syncPick();
    }, 0);
  }

  /* 里面选中的是哪一条、当前在哪个标签下面。
     两份文档同源，直接读 DOM，不必给那个页面加一套接口。 */
  const look = () => {
    try {
      const d = frame.contentDocument;
      if (!d) return { tab: "plugins", id: null, it: null };
      const tab = (d.querySelector("main") || {}).dataset?.tab || "plugins";
      const on = d.querySelector("#list .item.on");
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
    else if (!id) why = "先在侧栏选一条";
    else if (!url) why = "这一条没有可以挂的地址";
    pickBtn.disabled = !!why;
    pickBtn.dataset.tip = why || "把选中的这一条写成中台侧栏的一行";
  };

  const bind = () => {
    const d = doc();
    if (!d) return;
    const again = () => setTimeout(syncPick, 0);
    d.addEventListener("click", again, true);
    d.addEventListener("keydown", again, true);
    const main = d.querySelector("main");
    if (main) new MutationObserver(again).observe(main, { attributes: true, attributeFilter: ["data-tab"] });
    const list = d.getElementById("list");
    if (list) new MutationObserver(again).observe(list, { childList: true, subtree: true, attributes: true });
    // 那一列列表已经搬到侧栏了，里面这句「左边选一个」得跟着改口
    const em = d.querySelector("#detail .empty");
    if (em) em.textContent = "侧栏选一个。";
    syncPick();
    // 里面刚画好：把侧栏现在选中的那条同步进去（切页回来时靠这一下回到原处）
    if (nav.sel) applyPick(nav.find(nav.sel), nav.tab);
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
    // body.embed：去掉品牌、跳转、底栏；再收掉 header 和左边那列列表 ——
    // 列表在侧栏有一份了，页面里再来一张就是重复。
    frame.srcdoc = data.html
      .replace("<head>", '<head><base href="vendor/">')
      .replace("</head>", "<style>header,.list,footer{display:none!important}</style></head>")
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
    // 取数只走一次：列表那份读的就是这份页面（bridge 里同一份 PAGE 缓存）。
    // 先让它读，再从缓存里取 html —— 点一次「重扫本机」不会读两遍文件。
    const d = await nav.load(refresh);
    const wantFrame = refresh || !cache;
    const data = wantFrame ? await makerHtml(false) : cache;
    if (wantFrame) paint(d && d.note && !data.html ? { note: d.note } : data);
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

  // 切页回来时 iframe 是新的，面板得重填；列表也是新实例，得让它自己取一次数
  // （同一份 PAGE 缓存，不会多读一遍文件）。谁先到都行：bind() 里还会再同步一次选中。
  if (cache) paint(cache);
  setTimeout(() => load(false), 0);

  return h(
    "div.wrap.maker",
    null,
    pagehd({
      title: "模块制作",
      lead: "本机装着的东西都在侧栏：炼化来的、自己写的、只登记地址的。选一条，中间是它的预览和说明，右边是它从哪个项目来。",
      aside: h("div.row.gap-2", null, say, scanBtn, pickBtn),
    }),
    bodyEl
  );
}
