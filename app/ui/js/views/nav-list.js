// views/nav-list.js —— 侧栏那列「本机装着的东西」。
//
// 它是「装配台」里唯一一份列表：工作台（看它能干什么）和模块制作（把它挂出去）
// 用的都是这一份，不各画一张卡。所以它住在侧栏，不住在页面里 —— 页面里那块地方
// 留给中间的应用本身（那是别人的整个界面，宽度最要紧）。
//
// 数据来自 moshan-plugin 生成的 market.html 里那几块内嵌 JSON（bridge.pageRaw 一次读取，
// 两页共用）；界面上两个标签页：本机模块 / 软件目录。

import { h } from "../lib/dom.js";
import { badge, dot } from "../components.js";
import { icon } from "../icons.js";
import { toolboxData } from "../lib/bridge.js";
import { S, subscribe } from "../store.js";

// 四类资产，颜色跟市场页对齐：整机蓝、炼化金、自建绿、只登记灰
export const ORIGIN = {
  direct: ["整机", "indigo"],
  refined: ["炼化", "brass"],
  self: ["自建", "moss"],
  existing: ["登记", "plain"],
};
export const KIND = { container: "容器", process: "进程", builtin: "内置", existing: "已有" };
const ORDER = { direct: 0, refined: 1, self: 2, existing: 3 };

/* 四类分开排队：混在一列里，人只会看见最上面那几条 —— 上一次就是
   「炼化的、整机的怎么没了」，其实都在，只是被排到看不见的地方去了。
   分组标题带条数，空的那一类也留一行，让人知道是「没有」而不是「没显示」。 */
const GROUPS = [
  { o: "direct", t: "整机", hint: "别人的项目原样跑，没拆过" },
  { o: "refined", t: "炼化", hint: "拆过、换过模块的（详情看模块制作）" },
  { o: "self", t: "自建", hint: "自己写的" },
  { o: "existing", t: "登记", hint: "只在册，不归这里管" },
];

export const originBadge = (o) => {
  const [t, k] = ORIGIN[o] || ["未知", "plain"];
  return badge(t, k);
};

/* 侧栏里同时只能挂一份：换页时上一个视图的实例得先退订，否则旧的那份还在暗处
   监听 store，切主题/收起侧栏时它也会跟着搬一次 DOM。 */
let live = null;

/* 切页会重建视图，列表 DOM 跟着重画 —— 但「刚才看的哪一条」不该跟着丢。
   记住标签页、选中的那条、哪几组是收起来的，页面再建起来时照原样接上（数据本身有
   bridge 的缓存，立刻就能画出来）。搜索词不记：回来时看见一份被过滤过的列表更让人犯迷糊。 */
const KEEP = { tab: "plugins", sel: null, fold: new Set(), solo: false };

/**
 * @param {object} o
 * @param {(item:any, tab:"plugins"|"catalog") => void} o.onPick 选中的换了人（含第一次默认选中）
 * @param {(item:any, tab:"plugins"|"catalog") => void} [o.onOpen] 人**动手点**了一条（含深链）
 * @param {(data:any) => void} [o.onData] 取到/刷新了数据
 * @param {(inline:boolean) => void} [o.onPlace] 侧栏收起、列表回到页面里时通知外面改列数
 */
export function createNavList(o = {}) {
  if (live) live.unmount();

  let data = null;
  let tab = KEEP.tab; // plugins 本机模块 | catalog 软件目录
  let q = "";
  let sel = KEEP.sel;
  let shown = "\0"; // 已经报给外面的那个人：搜索每敲一个字都重报一次会闪
  let slotEl = null;
  let inlineEl = null;

  const listEl = h("div.tbx-list");

  const segA = h("button", { type: "button", "aria-selected": String(tab === "plugins"), onclick: () => setTab("plugins") }, "本机模块");
  const segB = h("button", { type: "button", "aria-selected": String(tab === "catalog"), onclick: () => setTab("catalog") }, "软件目录");

  const qEl = h("input.tbx-q", {
    type: "search",
    placeholder: "搜名字、用途…（中文也行）",
    oninput: () => {
      q = qEl.value.trim().toLowerCase();
      paint();
    },
  });

  /* 底边那颗按钮干两件事（macOS 的滚动条是浮层，不滚就不显形，光靠它等于没提示）：
     平常是「还有 N 条 · 放大」—— 点一下把整列让给列表；放大之后是「收回上面的导航」。
     20 条模块挤在 200px 里怎么都得滚，所以给一条「一次看完」的路。 */
  const moreEl = h("button.tbx-more", { type: "button", hidden: true, onclick: () => setSolo(!KEEP.solo) });

  const el = h(
    "aside.tbx-col.tbx-side",
    null,
    h("div.tbx-side-hd", null, h("div.seg", null, segA, segB), h("label.tbx-search", null, icon("search", { size: 14 }), qEl)),
    listEl,
    moreEl
  );

  /** 整列只留树：把上面几组导航与页脚让开（CSS 见 .sidebar[data-solo]）。
      只在树真的挂在侧栏里时有效 —— 侧栏收起时它待在页面里，没有「让开」这回事。 */
  function applySolo() {
    const side = el.closest(".sidebar");
    const on = !!KEEP.solo && !!side && S.sidebar !== false;
    // 写 "on" 而不是 toggleAttribute 的空值：CSS 那边是按 [data-solo="on"] 认的
    if (side) {
      if (on) side.setAttribute("data-solo", "on");
      else side.removeAttribute("data-solo");
    }
  }

  function setSolo(on) {
    KEEP.solo = on;
    applySolo();
    syncMore();
  }

  /* 放大态把上面几组导航藏起来了 —— 进去之后只留底边那颗「收回」不够坦然，
     Esc 也得能出来（这是唯一一个「把导航藏起来」的状态，不能只有一条出路）。 */
  const onKey = (e) => {
    if (e.key === "Escape" && KEEP.solo) {
      e.preventDefault();
      setSolo(false);
    }
  };
  window.addEventListener("keydown", onKey);

  /** 折线以下还剩几条（含只露半条的）。 */
  function syncMore() {
    if (KEEP.solo) {
      moreEl.hidden = false;
      moreEl.textContent = "收回上面的导航 ↑";
      moreEl.title = "把「装配 / 资源 / 工作台」那几组放回来";
      return;
    }
    moreEl.title = "点一下把整列让给列表";
    // 到底了就别再喊「还有」—— 滚动位置比逐条量更准，先看它
    if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 8) {
      moreEl.hidden = true;
      return;
    }
    const box = listEl.getBoundingClientRect();
    const left = [...listEl.querySelectorAll(".tbx-item")].filter((n) => n.getBoundingClientRect().bottom > box.bottom - 2).length;
    moreEl.hidden = left === 0;
    if (left) moreEl.textContent = `还有 ${left} 条 · 放大 ↓`;
  }
  let raf = 0;
  listEl.addEventListener("scroll", () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      syncMore();
    });
  });

  const listOf = () => {
    if (!data) return [];
    let arr;
    if (tab === "plugins") {
      arr = [...(data.plugins || [])].sort(
        (a, b) =>
          (ORDER[a.origin] ?? 9) - (ORDER[b.origin] ?? 9) ||
          (b.live ? 1 : 0) - (a.live ? 1 : 0) ||
          String(a.name).localeCompare(String(b.name), "zh")
      );
    } else {
      arr = [...(data.entries || [])];
    }
    if (!q) return arr;
    return arr.filter((x) => {
      const hay = [x.name, x.id, x.summary, x.notes, x.about && x.about.tagline, x.about && x.about.intro]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  };

  const find = (id) => {
    if (!data) return null;
    const pool = tab === "plugins" ? data.plugins || [] : data.entries || [];
    return pool.find((x) => x.id === id) || null;
  };

  /** 同一件东西在两边都有（llmcost、口袋、月相这些），互相能给个「那边还有一条」。 */
  const twin = (id) => {
    if (!data) return null;
    const inReg = (data.plugins || []).find((p) => p.id === id);
    const inCat = (data.entries || []).find((e) => e.id === id);
    return tab === "plugins" ? inCat || null : inReg || null;
  };

  /** 收起 / 展开一组。就是棵树：组能折，条数一直挂在标题上，
      折起来也不丢「这一类里有几条」。 */
  function toggleFold(o) {
    if (KEEP.fold.has(o)) KEEP.fold.delete(o);
    else KEEP.fold.add(o);
    paint();
  }

  function paint() {
    const arr = listOf();
    if (!arr.length) {
      listEl.replaceChildren(
        h(
          "div.tbx-none",
          null,
          q ? `没有匹配「${qEl.value.trim()}」的` : tab === "plugins" ? "本机没有装着的东西" : "目录是空的"
        )
      );
      return;
    }
    if (!sel || !arr.some((x) => x.id === sel)) sel = KEEP.sel = arr[0].id;

    const row = (x) =>
      h(
        "button.tbx-item",
        {
          type: "button",
          "aria-selected": String(sel === x.id),
          onclick: () => {
            select(x.id);
            // 点一条才算「打开」；页面重建时的自动选中不算，否则一进页面就自己开一张签
            if (o.onOpen) o.onOpen(x, tab);
          },
        },
        h(
          "div.tbx-it-hd",
          null,
          h("b.ellipsis", { title: x.name }, x.name),
          tab === "plugins" ? originBadge(x.origin) : badge(KIND[x.kind] || "目录", "plain")
        ),
        h(
          "div.tbx-it-sum.ellipsis",
          { title: x.summary || x.notes || "" },
          x.summary || x.notes || (x.about && x.about.tagline) || "—"
        ),
        h(
          "div.tbx-it-ft",
          null,
          tab === "plugins"
            ? [
                dot(x.live ? "moss" : "", !!x.live),
                h("span", null, x.live ? "运行中" : "未运行"),
                x.port ? h("span.mono", null, ":" + x.port) : null,
                x.version ? h("span.mono", null, "v" + x.version) : null,
              ]
            : [
                h("span", null, (data.origins.find((o2) => o2.id === x.origin) || {}).label || x.origin || "—"),
                x.license ? h("span.mono", null, x.license) : null,
                h("span", null, twin(x.id) ? "已在本机" : "未装"),
              ]
        )
      );

    const nodes = [];
    if (tab === "plugins") {
      for (const g of GROUPS) {
        const sub = arr.filter((x) => (x.origin || "self") === g.o);
        // 搜的时候空组不占地方；不搜的时候留着 —— 让人一眼看出这一档是「没有」
        if (!sub.length && q) continue;
        const live = sub.filter((x) => x.live).length;
        const folded = KEEP.fold.has(g.o);
        nodes.push(
          h(
            "button.tbx-grp",
            {
              type: "button",
              title: g.hint + (sub.length ? "。点一下收起 / 展开" : ""),
              "aria-expanded": String(!!sub.length && !folded),
              onclick: () => toggleFold(g.o),
            },
            h("span.chev", { "aria-hidden": "true" }, icon("chevron", { size: 11 })),
            h("span", null, g.t),
            h("b", null, String(sub.length)),
            sub.length ? live ? h("em", null, live + " 在跑") : null : h("em", null, "暂时没有")
          )
        );
        if (sub.length && !folded) nodes.push(...sub.map(row));
      }
    } else {
      nodes.push(...arr.map(row));
    }
    listEl.replaceChildren(...nodes);
    requestAnimationFrame(syncMore);
    notifyPick();
  }

  /** 选中的换人了才报一次。 */
  function notifyPick() {
    if (shown === sel) return;
    shown = sel;
    if (o.onPick) o.onPick(find(sel), tab);
  }

  function setTab(t) {
    if (tab === t) return;
    tab = KEEP.tab = t;
    sel = KEEP.sel = null;
    shown = "\0";
    q = "";
    qEl.value = "";
    segA.setAttribute("aria-selected", String(t === "plugins"));
    segB.setAttribute("aria-selected", String(t === "catalog"));
    paint();
  }

  const select = (id) => {
    if (sel === id) return;
    sel = KEEP.sel = id;
    paint();
    // 换人之后把它带进眼里：从签切回来、或者深链直接落某一条，列表都跟着走
    listEl.querySelector('.tbx-item[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };

  /* 侧栏收起来时它待在页面里（由宿主给一块地），展开时回侧栏槽位。 */
  const place = () => {
    const inline = S.sidebar === false;
    const target = inline ? inlineEl : slotEl;
    if (target && el.parentElement !== target) target.replaceChildren(el);
    if (o.onPlace) o.onPlace(inline);
    applySolo();
  };

  const dropSub = subscribe(place);

  async function load(refresh) {
    let d;
    try {
      d = await toolboxData(refresh);
    } catch (e) {
      d = { note: String((e && e.message) || e) };
    }
    if (!d || (!d.plugins && !d.entries)) {
      listEl.replaceChildren(
        h("div.tbx-none", null, "读不到本机清单", h("div.faint", null, (d && d.note) || "未知原因"))
      );
      return d;
    }
    data = d;
    shown = "\0";
    paint();
    if (o.onData) o.onData(d);
    return d;
  }

  const api = {
    el,
    /** 宿主给两块地：侧栏那个槽位、侧栏收起时页面里的那块 */
    mount(slot, inline) {
      slotEl = slot;
      if (inline) inlineEl = inline;
      place();
    },
    unmount() {
      if (live === api) live = null;
      dropSub();
      window.removeEventListener("keydown", onKey);
    },
    load,
    paint,
    select,
    /** 程序打开一条：选中 + 通知宿主开签（深链、右栏「去看看」都走这个）。 */
    open(id) {
      const it = find(id);
      if (!it) return;
      select(id);
      if (o.onOpen) o.onOpen(it, tab);
    },
    setTab,
    find,
    twin,
    get data() {
      return data;
    },
    get tab() {
      return tab;
    },
    get sel() {
      return sel;
    },
    stats() {
      return {
        total: (data && data.plugins ? data.plugins.length : 0),
        live: (data && data.plugins ? data.plugins.filter((p) => p.live).length : 0),
        catalog: (data && data.entries ? data.entries.length : 0),
      };
    },
  };

  live = api;
  return api;
}
