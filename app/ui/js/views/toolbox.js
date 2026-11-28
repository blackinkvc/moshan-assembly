// views/toolbox.js —— 工作台：本机装着的东西摆成一张能直接用的台子。
//
// 和「模块制作」读同一份清单，用同一个列表（views/nav-list.js，挂在侧栏），
// 意图不一样：
//   · 模块制作 —— 我在做东西：重扫本机、看它从哪个项目来、挂到中台；
//   · 工作台   —— 我在用它：侧栏挑一个，中间就是它自己的界面，点得动。
// 所以这里不复用 market.html 整页（那是一张只能看的市集），自己排两栏：
// 中「用它」、右「它是什么、长什么样」。
//
// 中间能不能开，只有两种情况，界面上都要写清楚：
//   · 有页面 → **真的嵌进来，能点**。独立端口的服务（http://127.0.0.1:877x/）嵌它自己的
//     端口；中台自己的面板（`/dash?v=…` 这种相对路径）补成中台地址再嵌 ——
//     中台以前发 X-Frame-Options: DENY，嵌不进来，2026-11-29 起它对「本机父页面」放行
//     （frame-ancestors 'self' tauri: http://127.0.0.1:*），于是工作台中间能直接点。
//   · 没有页面 → 桌面应用没有网页、没在跑就没有画面。中间就空着说清楚，
//     给「启动」「在浏览器打开」。**不摆截图** —— 截图会过期，而且这里要的是能操作的
//     那一份，不是它的照片。照片在右栏。

import { h } from "../lib/dom.js";
import { btn, pagehd, badge, toast, modal, emptyState, dot } from "../components.js";
import { icon } from "../icons.js";
import { openUrl, moshanConn, pluginRun, glueLaunch } from "../lib/bridge.js";
import { createNavList, originBadge, KIND } from "./nav-list.js";

/* 中台在本机哪个端口、令牌是什么，进页时问壳要：端口每次起会顺延（8323 起），
   前端写死过 8325，换端口那天起所有面板类条目就都补错了地址。 */
let BASE = "";
let TOK = "";

const bdg = originBadge;

/** 相对路径（中台自己的面板）补成绝对地址并带上令牌；绝对地址原样返回；其它返回空。
    为什么带令牌：面板页从 `?k=` 收一次、存进 localStorage，之后它自己的 `/api/*`
    才带得上 `x-token`。不带的话页面能打开、卡片一直「读取中」—— 那是 401，不是慢。 */
function withBase(u) {
  if (/^https?:\/\//i.test(u)) return u;
  if (!u.startsWith("/") || !BASE) return "";
  const [head, hash] = (BASE + u).split("#");
  const url = TOK ? head + (head.includes("?") ? "&" : "?") + "k=" + encodeURIComponent(TOK) : head;
  return hash ? url + "#" + hash : url;
}

/** 显示用的地址：把令牌抹掉，别把它印在页脚上。 */
function plainUrl(u) {
  return String(u || "").replace(/([?&])k=[^&#]*/g, "$1").replace(/[?&](?=#|$)/, "");
}

/** 能不能用 iframe 直接开。
    两个条件：有能嵌的地址、并且现在真的在跑。
    · 桌面应用不嵌 —— 它的地址是胶水那条 `/a/<id>` 的观看页（每 1.2 秒换一张截图），
      摆进来就是「中间放截图」，而且它自己判定没窗口时会写「应用未运行」，跟左边的
      「运行中」打架。桌面应用能点的只有「切到前台」，走 glueLaunch。
    · 没在跑就不嵌 —— 胶水那条路由是按运行中的窗口现开的，嵌进去只是一张错误页。 */
function liveUrl(it) {
  if (!it || !it.live || it.shape === "desktop") return "";
  return withBase(String(it.url || "").trim());
}

/** 「打开」用哪个地址：相对路径补上中台。桌面应用没有网页可开，返回空。 */
function openUrlOf(it) {
  if (!it || it.shape === "desktop") return "";
  return withBase(String(it.url || "").trim());
}

/* 侧栏那一列是共用组件（见 nav-list.js）：切到模块制作再回来，
   它是同一份、还停在刚才选中的那条 —— 页面重画不该把人的位置弄丢。 */

/* 中间开着哪几张签。放在模块级：切去模块制作再回来，签还在、内容也还在
   （iframe 跟着 DOM 一起被摘掉的话就白开一遍了，所以重进页面时按这份清单重建）。 */
const TABS = { list: [], active: "" };

let hookNav = null;

export function mountToolboxNav(slot, inline) {
  if (hookNav) hookNav(slot, inline);
}

export function viewToolbox(opts = {}) {
  hookNav = null;
  // `#/toolbox/<id>` 直接落到那一条（MOSHAN_ROUTE=toolbox/ledger 就是这么进来的）：
  // 调试和「把某一条发给别人看」都用得上，不用每次从头翻列表。
  const want = (opts && opts.param) || "";

  // 中间这一栏分三层：签条 / 一堆签的面 / 说不出来就空着
  const tabsEl = h("div.tbx-tabs");
  const panesEl = h("div.tbx-panes");
  const statusEl = h("div.tbx-status");
  const stageEl = h("section.tbx-col.tbx-stage", null, tabsEl, panesEl);
  const infoEl = h("aside.tbx-col.tbx-info");
  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, stageEl, infoEl);

  const say = h("span.tbx-say", { hidden: true });
  const statsEl = h("div.tbx-stats");

  const stat = (nm, n) => h("span.tbx-stat", null, nm, h("b", null, String(n)));

  const paintStats = () => {
    const s = nav.stats();
    statsEl.replaceChildren(stat("模块", s.total), stat("运行", s.live), stat("目录", s.catalog));
  };

  const scanBtn = btn("重扫本机", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "重读本机清单（中台清单、胶水账本、端口探活），只读不动文件",
    onclick: () => load(true),
  });

  const nav = createNavList({
    // 选中变了只影响右栏说明和底边状态；中间那几张签由 onOpen 决定，不跟着重画
    onPick: () => {
      paintInfo();
      paintStatus();
    },
    onOpen: (it, tab) => openTab(it, tab === "catalog" ? "catalog" : "plugin"),
    onData: (d) => {
      paintStats();
      syncTabs();
      if (d.note) {
        say.hidden = false;
        say.replaceChildren(h("span.mk-warn", null, d.note));
      } else say.hidden = true;
    },
    onPlace: (inline) => bodyEl.classList.toggle("tbx-body--3", inline),
  });

  hookNav = (slot, inline) => nav.mount(slot, inline || inlineSlot);

  /* ══ 中：用它（一栏签，一签一个） ══════════════════════
     左边的列表点一下 = 在中间开一张签。签能切、能关，**换签不重载上一条**：
     iframe 留在那儿，虫巢思维看到一半跳去看记账，回来还是原处。
     一个签都没开的时候中间空着说一句，不预开 —— 预开等于替人决定他要看什么。 */

  const tabKey = (it, kind) => kind + ":" + it.id;
  const activeTab = () => TABS.list.find((t) => t.key === TABS.active) || null;
  const poolOf = (kind) =>
    (kind === "catalog" ? (nav.data && nav.data.entries) : (nav.data && nav.data.plugins)) || [];
  const findIn = (id, kind) => poolOf(kind).find((x) => x.id === id) || null;

  /** 一张签的主体：能嵌就嵌它本身（点得动），嵌不了就留白把话说明白。 */
  function paneFor(t) {
    const box = h("div.tbx-pane", { "data-key": t.key });
    if (t.kind === "catalog") box.append(stageCatalog(t.item));
    else if (liveUrl(t.item)) {
      box.append(
        h("iframe.tbx-frame", {
          title: t.item.name,
          src: liveUrl(t.item),
          // 它自己的页面要能跑脚本、能提交表单、能开自己的弹窗；不给同源，
          // 免得它反过来动装配台这一页
          sandbox: "allow-scripts allow-forms allow-popups allow-downloads allow-same-origin",
          referrerpolicy: "no-referrer",
        })
      );
    } else box.append(voidStage(t.item));
    t.pane = box;
    return box;
  }

  function paintTabs() {
    const chips = TABS.list.map((t) => {
      const on = t.key === TABS.active;
      return h(
        "div.tbx-tab",
        {
          role: "tab",
          tabindex: "0",
          "aria-selected": String(on),
          title: (t.item.summary || t.item.name) + "\n双击在新窗口打开",
          onclick: () => activate(t.key),
          onkeydown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              activate(t.key);
            }
          },
          ondblclick: () => {
            const u = openUrlOf(t.item);
            if (u) openUrl(u);
          },
        },
        dot(t.item.live ? "moss" : "", !!t.item.live),
        h("b.ellipsis", null, t.item.name),
        h(
          "button.tbx-tab-x",
          {
            type: "button",
            title: "关掉这一签",
            onclick: (e) => {
              e.stopPropagation();
              closeTab(t.key);
            },
          },
          icon("x", { size: 11 })
        )
      );
    });

    const t = activeTab();
    const can = t ? openUrlOf(t.item) : "";
    // 动作跟着「当前这一签」走，所以放在签条的右端，不占每一签本身的位置
    const acts = h(
      "div.tbx-tabs-a",
      null,
      t && liveUrl(t.item)
        ? h(
            "button.tbx-tab-a",
            { type: "button", title: "重新载入这一签", onclick: () => reloadActive() },
            icon("sync", { size: 13 })
          )
        : null,
      can
        ? h(
            "button.tbx-tab-a",
            { type: "button", title: "在新窗口打开", onclick: () => openUrl(can) },
            icon("export", { size: 13 })
          )
        : null,
      h(
        "button.tbx-tab-a",
        {
          type: "button",
          title: infoHidden ? "显示右边那栏说明" : "收起右边那栏说明（中间更宽）",
          onclick: () => toggleInfo(),
        },
        icon("sidebar", { size: 13 })
      )
    );

    tabsEl.replaceChildren(...chips, ...(TABS.list.length ? [acts] : []));
    tabsEl.hidden = !TABS.list.length;
  }

  /** 底下那条状态栏：这一签现在是什么、地址是什么（跟参考的笔记应用一样，全局一条）。 */
  function paintStatus() {
    const t = activeTab();
    if (!t) {
      statusEl.replaceChildren(
        h("span", null, "没有打开的签"),
        h("span.faint", null, "左边点一条，它就在这儿开一张")
      );
      return;
    }
    const it = t.item;
    const how = t.kind === "catalog"
      ? "目录里的一条，还没装到本机"
      : it.shape === "desktop"
      ? it.live
        ? "桌面应用，开着的时候在它自己的窗口里"
        : "桌面应用，还没打开"
      : liveUrl(it)
      ? "可以直接在上面点，跟装配台互不干涉"
      : it.live
      ? "它在跑，但没有能嵌进来的页面"
      : "它没在跑";
    // 状态栏只放真有的东西：replaceChildren 会把 null 当成文字 "null" 画出来
    statusEl.replaceChildren(
      ...[
        dot(it.live ? "moss" : "", !!it.live),
        h("span", null, it.live ? "运行中" : "没在跑"),
        it.port ? h("span.mono", null, ":" + it.port) : null,
        h("span.faint", null, how),
        h("span.mono.tbx-status-url", { title: plainUrl(String(it.url || "")) }, plainUrl(String(it.url || ""))),
      ].filter(Boolean)
    );
  }

  function showBlank() {
    panesEl.replaceChildren(
      emptyState({ iconName: "tool", title: "中间空着", desc: "左边挑一条，它就在这儿开一张签。签可以同时开好几张，也可以关。" })
    );
  }

  function openTab(it, kind) {
    const key = tabKey(it, kind);
    const had = TABS.list.find((t) => t.key === key);
    if (had) {
      had.item = it;
      activate(key);
      return;
    }
    TABS.list.push({ key, kind, id: it.id, item: it, pane: null });
    activate(key);
  }

  function activate(key) {
    const t = TABS.list.find((x) => x.key === key);
    if (!t) return;
    TABS.active = key;
    // 空态跟签不能同时在场：先把它摘掉，再挂这一签
    panesEl.querySelector(".empty")?.remove();
    if (!t.pane) panesEl.append(paneFor(t));
    for (const n of TABS.list) if (n.pane) n.pane.hidden = n.key !== key;
    // 左栏高亮跟上：点的是签，看的是同一件东西
    const tab = t.kind === "catalog" ? "catalog" : "plugins";
    if (nav.tab !== tab) nav.setTab(tab);
    nav.select(t.item.id);
    paintTabs();
    paintStatus();
    paintInfo();
  }

  function closeTab(key) {
    const i = TABS.list.findIndex((t) => t.key === key);
    if (i < 0) return;
    const [gone] = TABS.list.splice(i, 1);
    if (gone.pane) gone.pane.remove();
    if (TABS.active !== key) {
      paintTabs();
      return;
    }
    const next = TABS.list[Math.min(i, TABS.list.length - 1)];
    TABS.active = next ? next.key : "";
    if (next) activate(next.key);
    else {
      paintTabs();
      paintStatus();
      showBlank();
    }
  }

  /** 「重新载入」只换这一签的 iframe，别的签和左边列表都不动。 */
  function reloadActive() {
    const t = activeTab();
    if (!t || !t.pane) return;
    const f = t.pane.querySelector(".tbx-frame");
    const u = liveUrl(t.item);
    if (f && u) {
      f.src = u;
      toast("已重新载入", 1200);
      return;
    }
    refreshActive();
  }

  /** 这一签的状态变了（刚起过 / 刚叫到前台）：按新数据重画它自己。 */
  function refreshActive() {
    const t = activeTab();
    if (!t) return;
    const fresh = findIn(t.item.id, t.kind);
    if (fresh) t.item = fresh;
    const box = paneFor(t);
    panesEl.querySelector(".empty")?.remove();
    if (t.pane) t.pane.replaceWith(box);
    else panesEl.append(box);
    for (const n of TABS.list) if (n.pane) n.pane.hidden = n.key !== TABS.active;
    paintTabs();
    paintStatus();
    paintInfo();
  }

  /** 重扫之后：每一签把条目换成新的那份；「能嵌 / 不能嵌」变了的，把它重画。 */  function syncTabs() {
    for (const t of TABS.list) {
      const fresh = findIn(t.id, t.kind);
      if (!fresh) continue;
      const was = t.kind !== "catalog" && !!liveUrl(t.item);
      t.item = fresh;
      const now = t.kind !== "catalog" && !!liveUrl(fresh);
      if (was !== now) {
        const box = paneFor(t);
        if (t.pane) t.pane.replaceWith(box);
      }
    }
    for (const n of TABS.list) if (n.pane) n.pane.hidden = n.key !== TABS.active;
    paintTabs();
    paintStatus();
  }

  /** 右边那栏收起来 / 放回去。中间要更大一块时按它，选择记在内存里。 */
  let infoHidden = false;
  function toggleInfo() {
    infoHidden = !infoHidden;
    bodyEl.classList.toggle("tbx-body--noinfo", infoHidden);
    paintTabs();
  }

  /** 嵌不进来的那一条：中间空着把话说清楚，能点的一律给按钮。
      这里不放截图 —— 中间这块的语义是「它本身」，一张过期的照片会假装成它。 */
  function voidStage(p) {
    const can = openUrlOf(p);
    const desk = p.shape === "desktop";
    const canStart = !desk && !p.live && !!(p.dir || p.manifest);
    const noAddr = !String(p.url || "").trim();
    const why = desk
      ? p.live
        ? "它正开在桌面上（自己一个窗口），不是网页，进不来。要它露面，点「切到前台」。"
        : "它是桌面应用，现在没打开。点下面的按钮，它会在桌面上出现。"
      : noAddr
      ? "这一条只登记了名字，没有地址 —— 没有能嵌的页面。"
      : !p.live
      ? "它现在没在跑，所以中间没有画面。"
      : "它的地址不是能嵌进来的那种（既不是 http 地址，也不是中台的面板路径）。";
    // 标题只说这一条现在是什么状态：没地址的别写成「没在跑」，那是两回事
    const head = desk ? p.name : noAddr ? "没有能打开的地址" : p.live ? p.name : "它没在跑";

    return h(
      "div.tbx-void",
      null,
      h("div.tbx-void-hd", null, icon(desk ? "monitor" : "box", { size: 26 })),
      h("h3", null, head),
      h("p", null, why),
      h(
        "p.faint.t-12",
        null,
        p.port ? `端口 ${p.port}。` : "",
        desk ? (p.live ? "运行中 · 自己的窗口在自己的位置上。" : "") : ""
      ),
      h(
        "div.row.gap-2",
        null,
        desk
          ? btn(p.live ? "切到前台" : "在桌面上打开", {
              kind: "primary",
              size: "sm",
              iconName: "export",
              onclick: () => bringUp(p),
            })
          : null,
        canStart
          ? btn("启动它", { kind: "primary", size: "sm", iconName: "arrow-right", onclick: () => startIt(p) })
          : null,
        can ? btn("在浏览器打开", { kind: canStart ? "ghost" : "primary", size: "sm", iconName: "export", onclick: () => openUrl(can) }) : null,
        p.source_url ? btn("上游仓库", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(p.source_url) }) : null
      )
    );
  }

  /** 桌面应用只有一件事可做：把它叫到前台（或第一次拉起）。交给炼化的胶水服务做，
      装配台不另记一套进程 —— 两边各记一套，迟早吵架。 */
  async function bringUp(p) {
    try {
      const r = await glueLaunch(p.id);
      const line = ((r && r.lines) || [])[0] || "已叫它上来";
      toast(line, 2200);
    } catch (e) {
      toast("叫不动它：" + ((e && (e.message || e)) || "胶水服务没应答"), 3600);
      return;
    }
    setTimeout(() => refreshActive(), 900);
  }

  /** 起一条没在跑的服务，起来之后重扫一遍把它嵌进来。 */
  async function startIt(p) {
    const r = await pluginRun(p.id);
    if (!r || r.ok === false) {
      toast("启动失败：" + ((r && (r.error || r.message)) || "没有回话"), 3600);
      return;
    }
    toast("已启动，正在重扫…", 1600);
    await load(true);
  }

  /** 一签里的东西：能嵌就嵌（点得动），嵌不了就留白说明。
      动作（重新载入 / 新窗口）不在这儿 —— 它们跟着「当前这一签」走，在签条右端。 */
  function stagePlugin(p) {
    const url = liveUrl(p);
    if (url) {
      return h("iframe.tbx-frame", {
        title: p.name,
        src: url,
        // 它自己的页面要能跑脚本、能提交表单、能开自己的弹窗；不给同源，
        // 免得它反过来动装配台这一页
        sandbox: "allow-scripts allow-forms allow-popups allow-downloads allow-same-origin",
        referrerpolicy: "no-referrer",
      });
    }
    return voidStage(p);
  }

  function stageCatalog(e) {
    const twinIt = (nav.data.plugins || []).find((p) => p.id === e.id);
    const mods = e.modules || [];
    return h(
        "div.tbx-hold",
        null,
        h("div.tbx-hold-none", null, icon("box", { size: 30 }), h("span", null, twinIt ? "这条已经装在本机" : "它在目录里，还没装到本机")),
        h(
          "div.tbx-hold-tx",
          null,
          h("p", null, e.notes || "目录里只登记了它是什么、能接哪几块能力。"),
          h(
            "p.faint.t-12",
            null,
            twinIt
              ? "本机那份已经在跑，去「本机模块」里操作它。"
              : "目录里的条目是用来被装进中台的；装好之后，中间这块才会是它自己的界面。"
          ),
          mods.length
            ? h(
                "ul.tbx-mods",
                null,
                mods.slice(0, 6).map((m) =>
                  h("li", null, h("b", null, m.label || m.id), h("span.faint", null, m.note || ""))
                )
              )
            : null,
          h(
            "div.row.gap-2",
            null,
            e.repo ? btn("上游仓库", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl("https://github.com/" + e.repo) }) : null
          )
        )
    );
  }

  /* ══ 右：它是什么 ══════════════════════════════════════ */

  function shotsOf(id) {
    const out = [];
    // shots 的值是 { u: dataURI, at: '2026-11-28' } —— 带上拍摄日期，
    // 免得把「上次它开着的时候」当成实时画面
    const own = nav.data.shots[id];
    if (own) {
      const u = typeof own === "string" ? own : own.u;
      if (u) out.push({ u, cap: "本机拍的 · " + ((own && own.at) || "它开着的时候") });
    }
    for (const s of (nav.data.official[id] || []).slice(0, 3)) {
      if (s && s.u) out.push({ u: s.u, cap: s.alt || "作者给的产品图" });
    }
    return out;
  }

  function bigPic(src, name) {
    modal({
      title: name || "截图",
      body: h("div.tbx-big", null, h("img", { src, alt: name || "" })),
      footer: btn("关闭", { kind: "primary", onclick: () => document.querySelector(".modal-scrim")?.remove() }),
    });
  }

  function infoPlugin(p) {
    const a = p.about || {};
    const shots = shotsOf(p.id);
    const tw = nav.twin(p.id);
    // 自己写的、炼化来的那几条没有 about（没人给它写产品介绍），
    // 右栏不能只剩一行字——把它现在是什么状态、从哪儿开，都摆出来。
    const originWord =
      p.origin === "self"
        ? "这是自己写的服务"
        : p.origin === "refined"
        ? "这是拆改上游之后留下的那一份"
        : p.origin === "direct"
        ? "这是上游发布包原样跑的那一份"
        : "这一条只登记了地址，中台不管它的起停";

    return h(
      "div.tbx-info-in",
      null,
      h(
        "div.tbx-info-hd",
        null,
        h("h2", null, p.name),
        h(
          "div.row.gap-2",
          null,
          bdg(p.origin),
          p.version && p.version !== "—" ? h("span.mono.t-12.faint", null, "v" + p.version) : null,
          h("span.t-12.faint", null, p.live ? "运行中" : "未运行")
        )
      ),

      a.tagline ? h("p.tbx-lead", null, a.tagline) : p.summary ? h("p.tbx-lead", null, p.summary) : null,

      shots.length
        ? h(
            "div.tbx-shots",
            null,
            shots.map((s) =>
              h(
                "button.tbx-shot",
                { type: "button", title: s.cap, onclick: () => bigPic(s.u, p.name) },
                h("img", { src: s.u, alt: s.cap || "" }),
                h("span", null, s.cap)
              )
            )
          )
        : h("div.tbx-noshot", null, icon("img", { size: 16 }), h("span", null, "还没有它的画面"), h("span.faint", null, "等它跑起来一拍就有了")),

      a.intro
        ? h("p.tbx-p", null, a.intro)
        : h(
            "p.tbx-p",
            null,
            `${originWord}，${p.live ? "现在跑在本机" : "现在没在跑"}${
              p.port ? `，听着 ${p.port} 端口` : ""
            }。${p.summary ? "" : "没有更多介绍可抄 —— 上面那行就是这个入口自己的注解。"}`
          ),

      (a.features || []).length
        ? h(
            "div.tbx-sec",
            null,
            h("div.tbx-sec-t", null, "能做什么"),
            h(
              "ul.tbx-feat",
              null,
              a.features.slice(0, 6).map((f) => h("li", null, h("b", null, f.t), h("span", null, f.d)))
            )
          )
        : null,

      (a.stack || []).length
        ? h(
            "div.tbx-sec",
            null,
            h("div.tbx-sec-t", null, "怎么搭的"),
            h(
              "dl.tbx-stack",
              null,
              a.stack.slice(0, 6).map((s) => [h("dt", null, s.k), h("dd", null, s.v)])
            )
          )
        : null,

      h(
        "div.tbx-src",
        null,
        p.source_url || a.url ? row("来源", a.repo || p.repo || "上游项目", () => openUrl(p.source_url || a.url)) : null,
        a.license ? row("许可", a.license) : null,
        a.stars != null ? row("星标", String(a.stars) + " · " + (a.language || "")) : null,
        p.port ? row("端口", String(p.port)) : null,
        p.url ? row("入口", String(p.url)) : null,
        p.manifest ? row("清单", p.manifest) : null,
        p.dir ? row("目录", p.dir) : null,
        p.installed_at ? row("装于", String(p.installed_at).slice(0, 10)) : null
      ),

      tw
        ? h(
            "button.tbx-twin",
            { type: "button", onclick: () => setTab("catalog") },
            icon("layers", { size: 14 }),
            h("span", null, "目录里也有这一条"),
            h("span.faint", null, "看它是从哪来的")
          )
        : null
    );
  }

  function infoCatalog(e) {
    const twinIt = (nav.data.plugins || []).find((p) => p.id === e.id);
    const mods = e.modules || [];
    const caps = Object.fromEntries((nav.data.caps || []).map((c) => [c.id, c]));

    return h(
      "div.tbx-info-in",
      null,
      h(
        "div.tbx-info-hd",
        null,
        h("h2", null, e.name),
        h("div.row.gap-2", null, badge(KIND[e.kind] || "目录", "plain"), e.license ? h("span.mono.t-12.faint", null, e.license) : null)
      ),
      e.notes ? h("p.tbx-lead", null, e.notes) : null,
      h("p.tbx-p", null, "这一条在「软件目录」里：写清它是什么、接哪几块能力。它自己没有画面 —— 装到本机之后，中间那块才是它自己的界面。"),

      mods.length
        ? h(
            "div.tbx-sec",
            null,
            h("div.tbx-sec-t", null, "能接的能力"),
            h(
              "ul.tbx-feat",
              null,
              mods.slice(0, 8).map((m) =>
                h(
                  "li",
                  null,
                  h("b", null, m.label || m.id),
                  h("span", null, (caps[m.capability] || {}).label || m.capability)
                )
              )
            )
          )
        : null,

      h(
        "div.tbx-src",
        null,
        e.repo ? row("来源", e.repo, () => openUrl("https://github.com/" + e.repo)) : null,
        e.origin ? row("类别", (nav.data.origins.find((o) => o.id === e.origin) || {}).label || e.origin) : null,
        e.tier ? row("层级", e.tier) : null,
        e.image ? row("镜像", e.image) : null,
        twinIt ? row("本机", twinIt.live ? "装着，正在跑" : "装着，没在跑") : row("本机", "没装")
      ),

      twinIt
        ? h(
            "button.tbx-twin",
            { type: "button", onclick: () => jumpTo(e.id) },
            icon("tool", { size: 14 }),
            h("span", null, "去本机那一份"),
            h("span.faint", null, "能直接用的在这儿")
          )
        : null
    );
  }

  const row = (k, v, click) =>
    h(
      "div.tbx-kv",
      null,
      h("span.k", null, k),
      click
        ? h("button.v.link", { type: "button", onclick: click, title: v }, v)
        : h("span.v", { title: v }, v)
    );

  function paintInfo() {
    const it = nav.sel ? nav.find(nav.sel) : null;
    if (!it) {
      infoEl.replaceChildren(h("div.tbx-none", null, "选中一条，这里是它的说明。"));
      return;
    }
    infoEl.replaceChildren(nav.tab === "plugins" ? infoPlugin(it) : infoCatalog(it));
  }

  const setTab = (t) => nav.setTab(t);

  /** 「去用它」（右栏那条）＝ 切到本机模块，并在中间把它开成一张签。 */
  const jumpTo = (id) => {
    nav.setTab("plugins");
    nav.open(id);
  };

  /* ══ 取数 ══════════════════════════════════════════════ */

  async function load(refresh) {
    if (refresh) {
      scanBtn.disabled = true;
      scanBtn.querySelector("span").textContent = "重扫中…";
      say.hidden = false;
      say.replaceChildren(h("span", null, "正在读本机清单…"));
    }
    const d = await nav.load(refresh);
    if (refresh) {
      scanBtn.disabled = false;
      scanBtn.querySelector("span").textContent = "重扫本机";
      if (!d || (!d.plugins && !d.entries)) say.hidden = false;
      else {
        say.hidden = true;
        toast("重扫完成：" + (d.plugins || []).length + " 个模块 / " + (d.entries || []).length + " 条目录", 2400);
      }
    }
  }

  const head = pagehd({
    title: "工作台",
    lead: "本机装着的都在这儿。左边点一条，中间就开一张签 —— 能同时开好几张，换来换去不重载；右边是它是什么、从哪来、长什么样。",
    aside: h("div.row.gap-2", null, say, statsEl, scanBtn),
  });

  /* 刚进这一页：签条先按记着的清单画出来（上一回开着哪些），但签里的页面要重建 ——
     上一回那份 DOM 已经随旧页面一起没了，iframe 得重新挂上去。 */
  for (const t of TABS.list) t.pane = null;
  if (TABS.list.some((t) => t.key === TABS.active)) TABS.active = TABS.active;
  else TABS.active = TABS.list.length ? TABS.list[0].key : "";
  showBlank();
  paintTabs();
  paintStatus();
  infoEl.replaceChildren(h("div.tbx-none", null, "—"));

  // 先把中台地址问到再取数：面板类条目（/dash?…）要它才补得成能嵌的绝对地址，
  // 否则第一次画出来是「没有地址」，得等下一次重画才正常。
  const boot = moshanConn()
    .then((c) => {
      BASE = c.base || "";
      TOK = c.token || "";
    })
    .catch(() => {})
    .then(() => load(false))
    .then(() => {
      // 深链（#/toolbox/<id>）直接开成一张签；没有深链就把上一回那几张接回来
      if (want && (nav.find(want) || (nav.data.entries || []).some((e) => e.id === want))) nav.open(want);
      else if (TABS.active) activate(TABS.active);
    });
  void boot;

  return h("div.wrap.tbx", null, head, bodyEl, statusEl);
}
