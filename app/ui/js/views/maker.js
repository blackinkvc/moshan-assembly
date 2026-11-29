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
import { btn, pagehd, toast, badge, dot } from "../components.js";
import { icon } from "../icons.js";
import { makerHtml, makerPush, openUrl } from "../lib/bridge.js";
import { createNavList, originBadge } from "./nav-list.js";
import { createBench } from "./bench.js";
import { createWarehouse } from "./warehouse.js";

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

  /* 中间与右栏也交给工作区外壳（views/bench.js）。这一页两张签：

       「本机」  装着的东西摆成一张台子（market.html）
       「仓库」  还没装的从哪来 —— 装到本机 / 装进中台 / 起测试

     第二张原来是「插件」那一整页。那一页现在已经让给「顷刻炼化」（别人的项目），
     仓库这套是「自己的东西怎么装下来」，跟着模块制作走更顺：一个管本机装着什么，
     一个管还没装的从哪来，本来就是一回事的两头。 */

  let wh = null; // 「仓库」那张签，下面才建 —— onActivate 里要按当前签分开画右栏

  const isRepo = (t) => !!t && String(t.key).indexOf("maker:repo") === 0;
  // 「在台子里看」开的那张签：它不属于本机那份市场页，右栏得继续留在仓库那条上
  const isPreview = (t) => !!t && String(t.key).indexOf("maker:preview:") === 0;

  const bench = createBench({
    key: "maker",
    empty: { iconName: "box", title: "模块制作", desc: "这一页就一张台子。" },
    onActivate: (t) => {
      if (isRepo(t) || isPreview(t)) {
        if (wh) {
          wh.load(false);
          bench.setInfo(wh.infoNode());
          bench.setStatus(wh.statusNodes());
        }
        return;
      }
      syncPick();
    },
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);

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
    onPlace: (inline) => bodyEl.classList.toggle("tbx-body--3", inline),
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

  /** 右栏：里面选中的那一条是什么。控制权仍在那份市场页手里，这里只是同步显示。
      里面那份市场页只给 registry（名字/网址/摘要），来源、端口、目录在侧栏那份
      共用数据里更全 —— 两边的池子都找一遍，别把「未知」印在右栏。 */
  const richer = (it) => {
    if (!it) return it;
    const d = nav.data || {};
    return (d.plugins || []).find((x) => x.id === it.id) || (d.entries || []).find((x) => x.id === it.id) || it;
  };

  function paintInfo(tab, it) {
    it = richer(it);
    if (!it) {
      bench.setInfo(h("div.tbx-none", null, tab === "catalog" ? "软件目录里的一条：先看它是什么，装到本机之后中间才会有画面。" : "侧栏选一条，这里是它从哪来。"));
      return;
    }
    const row = (k, v) => h("div.tbx-kv", null, h("span.k", null, k), v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—"));
    const a = it.about || {};
    bench.setInfo(
      h(
        "div.tbx-info-in",
        null,
        h("div.tbx-info-hd", null, h("h2", null, it.name), h("div.row.gap-2", null, tab === "plugins" ? originBadge(it.origin) : badge("目录", "plain"), it.version && it.version !== "—" ? h("span.mono.t-12.faint", null, "v" + it.version) : null)),
        a.tagline || it.summary ? h("p.tbx-lead", null, a.tagline || it.summary) : null,
        h(
          "div.tbx-sec",
          null,
          h("div.tbx-sec-t", null, "这一条"),
          h(
            "div.tbx-src",
            null,
            row("来源", it.source_url || it.repo || ""),
            row("端口", it.port || ""),
            row("清单", it.manifest || ""),
            row("目录", it.dir || "")
          )
        ),
        it.source_url ? btn("上游仓库", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(it.source_url) }) : null
      )
    );
  }

  function paintStatus(tab, it) {
    it = richer(it);
    if (!it) {
      bench.setStatus([h("span", null, "还没有选中"), h("span.faint", null, "侧栏点一条")]);
      return;
    }
    bench.setStatus([
      dot(it.live ? "moss" : "", !!it.live),
      h("span", null, it.live ? "运行中" : "没在跑"),
      it.port ? h("span.mono", null, ":" + it.port) : null,
      h("span.faint", null, tab === "catalog" ? "目录里的条目，还没装到本机" : "这一条挂到中台之后，工作台里能直接用"),
      h("span.mono.tbx-status-url", null, "模块制作 · 本机仓库"),
    ]);
  }

  /* 按钮能不能按，取决于里面选了什么。不能按时把原因写在提示里，
     而不是按下去再弹一句「没有地址」—— 那是把问题推给用户去猜。
     写成函数声明而不是 const：onActivate 可能在很早就被叫到，那时这个还没赋值。 */
  function syncPick() {
    const { tab, id, it } = look();
    const url = urlOf(it);
    let why = "";
    if (tab !== "plugins") why = "软件目录里的还没装到本机，装好之后才挂得上";
    else if (!id) why = "先在侧栏选一条";
    else if (!url) why = "这一条没有可以挂的地址";
    pickBtn.disabled = !!why;
    pickBtn.dataset.tip = why || "把选中的这一条写成中台侧栏的一行";
    paintInfo(tab, it);
    paintStatus(tab, it);
  }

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

  bench.place(bodyEl);
  bench.open({
    key: "maker:main",
    title: "模块制作",
    render: () => frame,
    onReload: () => load(true),
  });

  /* 「仓库」这张签：原来的插件页整套装 / 跑能力。列表摆在这张签里，
     选中的详情走右栏（bench.infoEl），底栏一条状态 —— 跟本机那张签同一套外壳。 */

  /* 测试实例跑着的时候，「在台子里看」把它开成一张签。
     同一地址只开一张：再点就切过去，不重载 —— 里面可能正划着线。 */
  const opened = new Set();
  const preview = (url, title) => {
    if (!url) return;
    const key = "maker:preview:" + url;
    if (opened.has(key)) {
      bench.activate(key);
      return;
    }
    opened.add(key);
    const f = h("iframe.tbx-frame", {
      title: title || "测试实例",
      src: url,
      // 跟「顷刻炼化」同一套最小集：它自己要用 fetch 调自己的 /api/*
      sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
      referrerpolicy: "no-referrer",
    });
    bench.open({ key, title: "看 · " + (title || url), render: () => f });
  };

  wh = createWarehouse({
    onPreview: preview,
    onChange: () => {
      if (isRepo(bench.active())) {
        bench.setInfo(wh.infoNode());
        bench.setStatus(wh.statusNodes());
      }
    },
  });
  bench.open({
    key: "maker:repo",
    title: "仓库",
    render: () => wh.el,
    onReload: () => wh.load(true),
  });
  // 上面两张签开完，回到默认那张：进来先看见台子，不是仓库
  bench.activate("maker:main");

  // 切页回来时 iframe 是新的，面板得重填；列表也是新实例，得让它自己取一次数
  // （同一份 PAGE 缓存，不会多读一遍文件）。谁先到都行：bind() 里还会再同步一次选中。
  if (cache) paint(cache);
  setTimeout(() => load(false), 0);

  return h(
    "div.wrap.tbx.maker",
    null,
    pagehd({
      title: "模块制作",
      lead:
        "两张签：「本机」是装着的东西 —— 炼化来的、自己写的、只登记地址的，选一条看它的预览和来源；" +
        "「仓库」是还没装的从哪来 —— 装到本机、装进中台、起个测试实例。",
      aside: h("div.row.gap-2", null, say, scanBtn, pickBtn),
    }),
    bodyEl,
    bench.statusEl
  );
}
