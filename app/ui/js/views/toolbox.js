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
import { btn, pagehd, badge, toast, modal, emptyState } from "../components.js";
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

let hookNav = null;

export function mountToolboxNav(slot, inline) {
  if (hookNav) hookNav(slot, inline);
}

export function viewToolbox(opts = {}) {
  hookNav = null;
  // `#/toolbox/<id>` 直接落到那一条（MOSHAN_ROUTE=toolbox/ledger 就是这么进来的）：
  // 调试和「把某一条发给别人看」都用得上，不用每次从头翻列表。
  const want = (opts && opts.param) || "";

  const stageEl = h("section.tbx-col.tbx-stage");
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
    onPick: () => {
      paintStage();
      paintInfo();
    },
    onData: (d) => {
      paintStats();
      if (d.note) {
        say.hidden = false;
        say.replaceChildren(h("span.mk-warn", null, d.note));
      } else say.hidden = true;
    },
    onPlace: (inline) => bodyEl.classList.toggle("tbx-body--3", inline),
  });

  hookNav = (slot, inline) => nav.mount(slot, inline || inlineSlot);

  /* ══ 中：用它 ══════════════════════════════════════════ */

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
    setTimeout(() => paintStage(true), 900);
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

  function stagePlugin(p) {
    const url = liveUrl(p);
    const can = openUrlOf(p);

    const bar = h(
      "div.tbx-bar",
      null,
      h("div.tbx-bar-t", null, h("b.ellipsis", null, p.name), bdg(p.origin)),
      h(
        "div.tbx-bar-a",
        null,
        url ? btn("重新载入", { size: "sm", kind: "ghost", iconName: "sync", onclick: () => paintStage(true) }) : null,
        can ? btn("新窗口", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(can) }) : null
      )
    );

    if (url) {
      const frame = h("iframe.tbx-frame", {
        title: p.name,
        src: url,
        // 它自己的页面要能跑脚本、能提交表单、能开自己的弹窗；不给同源，
        // 免得它反过来动装配台这一页
        sandbox: "allow-scripts allow-forms allow-popups allow-downloads allow-same-origin",
        referrerpolicy: "no-referrer",
      });
      return [
        bar,
        frame,
        h(
          "div.tbx-foot",
          null,
          h("span", null, String(p.url || "").startsWith("/") ? "中台自己的面板，直接在这儿点。" : "可以直接在上面点。它跑在自己的端口上，与装配台互不干涉。"),
          h("span.mono", null, plainUrl(url))
        ),
      ];
    }

    return [bar, voidStage(p)];
  }

  function stageCatalog(e) {
    const twinIt = (nav.data.plugins || []).find((p) => p.id === e.id);
    const bar = h(
      "div.tbx-bar",
      null,
      h("div.tbx-bar-t", null, h("b.ellipsis", null, e.name), badge(KIND[e.kind] || "目录", "plain")),
      h("div.tbx-bar-a", null, twinIt ? btn("去用它", { size: "sm", kind: "primary", iconName: "arrow-right", onclick: () => jumpTo(e.id) }) : null)
    );

    const mods = e.modules || [];
    return [
      bar,
      h(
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
      ),
    ];
  }

  function paintStage(sameOnly) {
    const it = nav.sel ? nav.find(nav.sel) : null;
    if (!it) {
      stageEl.replaceChildren(
        h("div.tbx-bar", null, h("div.tbx-bar-t", null, h("b", null, "没有选中"))),
        emptyState({ iconName: "tool", title: "侧栏里选一个", desc: "挑中之后，中间就是它自己的界面。" })
      );
      return;
    }
    // 「重新载入」只换 iframe，不动别的，免得列表跟着重画
    if (sameOnly) {
      const f = stageEl.querySelector(".tbx-frame");
      const u = liveUrl(it);
      if (f && u) {
        f.src = u;
        toast("已重新载入", 1200);
        return;
      }
    }
    stageEl.replaceChildren(...(nav.tab === "plugins" ? stagePlugin(it) : stageCatalog(it)));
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

  const jumpTo = (id) => {
    nav.setTab("plugins");
    nav.select(id);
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
    lead: "本机装着的都在这儿。侧栏选一条，中间就是它自己的界面，点得动；右边是它是什么、从哪来、长什么样。",
    aside: h("div.row.gap-2", null, say, statsEl, scanBtn),
  });

  stageEl.replaceChildren(h("div.tbx-bar", null, h("div.tbx-bar-t", null, h("b", null, "载入中"))));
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
      if (want && nav.find(want)) nav.select(want);
    });
  void boot;

  return h("div.wrap.tbx", null, head, bodyEl);
}
