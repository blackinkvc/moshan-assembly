// views/toolbox.js —— 工作台：本机装着的东西摆成一张能直接用的台子。
//
// 和「模块制作」读同一份清单（market.html 里那几块内嵌 JSON），意图不一样：
//   · 模块制作 —— 我在做东西：重扫本机、看它从哪个项目来、挂到中台；
//   · 工作台   —— 我在用它：侧栏挑一个，中间就是它自己的界面，点得动。
// 所以这里不复用 market.html 整页（那是一张只能看的市集），自己排三栏：
// 左「有什么」、中「用它」、右「它是什么、长什么样」。
//
// 中间能不能开，取决于这条的地址，三种情况都要在界面上写清楚：
//   · 独立端口的服务（http://127.0.0.1:877x/）→ 直接嵌，可以操作；
//   · 中台面板（/dash?v=…）和桌面应用 → 中台发了 X-Frame-Options: DENY，
//     桌面应用也没有网页界面 —— 只能给「打开」+ 上一张实拍图；
//   · 没在跑 → 没有画面，就直说没在跑，别摆一张会动的假图。

import { h } from "../lib/dom.js";
import { btn, pagehd, badge, dot, toast, modal, emptyState } from "../components.js";
import { icon } from "../icons.js";
import { toolboxData, openUrl } from "../lib/bridge.js";
import { S, subscribe } from "../store.js";

const MOSHAN = "http://127.0.0.1:8325"; // 中台的地址：相对路径按它补全

// 四类资产，颜色跟市场页对齐：整机蓝、炼化金、自建绿、只登记灰
const ORIGIN = {
  direct: ["整机", "indigo"],
  refined: ["炼化", "brass"],
  self: ["自建", "moss"],
  existing: ["登记", "plain"],
};
const KIND = { container: "容器", process: "进程", builtin: "内置", existing: "已有" };
const ORDER = { direct: 0, refined: 1, self: 2, existing: 3 };

const bdg = (o) => {
  const [t, k] = ORIGIN[o] || ["未知", "plain"];
  return badge(t, k);
};

/** 能不能用 iframe 直接开。不行的几种：
    中台自己的面板（相对路径，响应头带 DENY 和 frame-ancestors 'none'）、
    桌面应用（没有网页界面）、指向胶水 8790/a/ 的「窗口」入口（那条路由不存在）。 */
function liveUrl(it) {
  const u = String((it && it.url) || "").trim();
  if (!/^https?:\/\//i.test(u)) return "";
  if (it.shape === "desktop") return "";
  if (/^https?:\/\/(127\.0\.0\.1|localhost):8790\/a\//.test(u)) return "";
  return u;
}

/** 「打开」用哪个地址：相对路径补上中台。
    桌面应用登记的那条 `8790/a/<id>` 是空壳（胶水服务没有这条路由），
    给它一个能点的按钮就等于给一个 404，不如不给。 */
function openUrlOf(it) {
  const u = String((it && it.url) || "").trim();
  if (!u) return "";
  if (/^https?:\/\/(127\.0\.0\.1|localhost):8790\/a\//.test(u)) return "";
  if (it.shape === "desktop") return "";
  return u.startsWith("/") ? MOSHAN + u : u;
}

/* 左边那份列表不住在这一页里，它住在侧栏 —— 页面切走时侧栏跟着重画，
   所以「往侧栏里挂」这件事得由外壳来叫，不能自己 append 一次就算完。
   这里只留一个钩子：外壳画完侧栏，把槽位交给它。
   侧栏一收起来，槽位就整个不见了（display:none）—— 那一刻列表得回到页面里，
   否则一按「收起侧栏」，人在用的那一列就凭空消失。 */
let hookSide = null;
let slotEl = null;
let dropSub = null;

export function mountToolboxNav(slot) {
  slotEl = slot;
  if (hookSide) hookSide(slot);
}

export function viewToolbox() {
  hookSide = null;
  slotEl = null;
  if (dropSub) dropSub(), (dropSub = null);

  let DATA = null;
  let tab = "plugins"; // plugins 本机模块 | catalog 软件目录
  let q = "";
  let sel = null;
  let shown = "\0"; // 中栏右栏现在画的是谁：搜索每敲一个字都重画会闪，没换人就不动

  const listEl = h("div.tbx-list");
  const stageEl = h("section.tbx-col.tbx-stage");
  const infoEl = h("aside.tbx-col.tbx-info");

  const segA = h("button", { type: "button", "aria-selected": "true", onclick: () => setTab("plugins") }, "本机模块");
  const segB = h("button", { type: "button", "aria-selected": "false", onclick: () => setTab("catalog") }, "软件目录");

  const qEl = h("input.tbx-q", {
    type: "search",
    placeholder: "搜名字、用途…（中文也行）",
    oninput: () => {
      q = qEl.value.trim().toLowerCase();
      paintList();
    },
  });

  const say = h("span.tbx-say", { hidden: true });

  const scanBtn = btn("重扫本机", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "重读本机清单（中台清单、胶水账本、端口探活），只读不动文件",
    onclick: () => load(true),
  });

  /* ══ 取数 ══════════════════════════════════════════════ */

  const listOf = () => {
    if (!DATA) return [];
    let arr;
    if (tab === "plugins") {
      arr = [...(DATA.plugins || [])].sort(
        (a, b) =>
          (b.live ? 1 : 0) - (a.live ? 1 : 0) ||
          (ORDER[a.origin] ?? 9) - (ORDER[b.origin] ?? 9) ||
          String(a.name).localeCompare(String(b.name), "zh")
      );
    } else {
      arr = [...(DATA.entries || [])];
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
    if (!DATA) return null;
    const pool = tab === "plugins" ? DATA.plugins || [] : DATA.entries || [];
    return pool.find((x) => x.id === id) || null;
  };

  /** 同一件东西在两边都有（llmcost、口袋、月相这些），互相能给个「那边还有一条」。 */
  const twin = (id) => {
    if (!DATA) return null;
    const inReg = (DATA.plugins || []).find((p) => p.id === id);
    const inCat = (DATA.entries || []).find((e) => e.id === id);
    return tab === "plugins" ? inCat || null : inReg || null;
  };

  /* ══ 左：列表 ══════════════════════════════════════════ */

  function paintList() {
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
    if (!sel || !arr.some((x) => x.id === sel)) sel = arr[0].id;
    listEl.replaceChildren(
      ...arr.map((x) =>
        h(
          "button.tbx-item",
          {
            type: "button",
            "aria-selected": String(sel === x.id),
            onclick: () => select(x.id),
          },
          h("div.tbx-it-hd", null, h("b.ellipsis", { title: x.name }, x.name), tab === "plugins" ? bdg(x.origin) : badge(KIND[x.kind] || "目录", "plain")),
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
                  h("span", null, (DATA.origins.find((o) => o.id === x.origin) || {}).label || x.origin || "—"),
                  x.license ? h("span.mono", null, x.license) : null,
                  h("span", null, twin(x.id) ? "已在本机" : "未装"),
                ]
          )
        )
      )
    );
    if (shown !== sel) {
      shown = sel;
      paintStage();
      paintInfo();
    }
  }

  function setTab(t) {
    if (tab === t) return;
    tab = t;
    sel = null;
    shown = "\0";
    q = "";
    qEl.value = "";
    segA.setAttribute("aria-selected", String(t === "plugins"));
    segB.setAttribute("aria-selected", String(t === "catalog"));
    paintList();
  }

  const select = (id) => {
    if (sel === id) return;
    sel = id;
    paintList();
  };

  /* ══ 中：用它 ══════════════════════════════════════════ */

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
      return [bar, frame, h("div.tbx-foot", null, h("span", null, "可以直接在上面点。它跑在自己的端口上，与装配台互不干涉。"), h("span.mono", null, url))];
    }

    // 开不了：给一张本机上回拍的画面，再给一个「打开」
    const shot = shotOf(p.id);
    const why =
      p.shape === "desktop"
        ? "这是桌面应用，没有网页界面，嵌不进来。"
        : String(p.url || "").startsWith("/")
        ? "它渲染在中台里，中台只让自己嵌自己（X-Frame-Options: DENY），装配台嵌不了。"
        : "它没有可打开的地址。";

    return [
      bar,
      h(
        "div.tbx-hold",
        null,
        shot
          ? h("button.tbx-hold-img", { type: "button", onclick: () => bigPic(shot, p.name) }, h("img", { src: shot, alt: p.name }))
          : h("div.tbx-hold-none", null, icon("monitor", { size: 30 }), h("span", null, p.live ? "没拍过它的画面" : "它现在没在跑")),
        h(
          "div.tbx-hold-tx",
          null,
          h("p", null, why),
          h(
            "p.faint.t-12",
            null,
            p.live ? "它正在跑，只是画面进不来。" : "它没在跑，所以这里没有实时画面。",
            p.port ? ` 端口 ${p.port}。` : ""
          ),
          h(
            "div.row.gap-2",
            null,
            can ? btn("在浏览器打开", { kind: "primary", size: "sm", iconName: "export", onclick: () => openUrl(can) }) : null,
            shot ? btn("看大图", { size: "sm", kind: "ghost", iconName: "img", onclick: () => bigPic(shot, p.name) }) : null,
            p.source_url
              ? btn("上游仓库", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(p.source_url) })
              : null
          )
        )
      ),
    ];
  }

  function stageCatalog(e) {
    const twinIt = (DATA.plugins || []).find((p) => p.id === e.id);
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
    const it = sel ? find(sel) : null;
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
    stageEl.replaceChildren(...(tab === "plugins" ? stagePlugin(it) : stageCatalog(it)));
  }

  /* ══ 右：它是什么 ══════════════════════════════════════ */

  function shotsOf(id) {
    const out = [];
    // shots 的值是 { u: dataURI, at: '2026-11-28' } —— 带上拍摄日期，
    // 免得把「上次它开着的时候」当成实时画面
    const own = DATA.shots[id];
    if (own) {
      const u = typeof own === "string" ? own : own.u;
      if (u) out.push({ u, cap: "本机拍的 · " + ((own && own.at) || "它开着的时候") });
    }
    for (const s of (DATA.official[id] || []).slice(0, 3)) {
      if (s && s.u) out.push({ u: s.u, cap: s.alt || "作者给的产品图" });
    }
    return out;
  }

  const shotOf = (id) => (shotsOf(id)[0] || {}).u || "";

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
    const tw = twin(p.id);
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
    const twinIt = (DATA.plugins || []).find((p) => p.id === e.id);
    const mods = e.modules || [];
    const caps = Object.fromEntries((DATA.caps || []).map((c) => [c.id, c]));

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
        e.origin ? row("类别", (DATA.origins.find((o) => o.id === e.origin) || {}).label || e.origin) : null,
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
    const it = sel ? find(sel) : null;
    if (!it) {
      infoEl.replaceChildren(h("div.tbx-none", null, "选中一条，这里是它的说明。"));
      return;
    }
    infoEl.replaceChildren(tab === "plugins" ? infoPlugin(it) : infoCatalog(it));
  }

  const jumpTo = (id) => {
    tab = "plugins";
    segA.setAttribute("aria-selected", "true");
    segB.setAttribute("aria-selected", "false");
    q = "";
    qEl.value = "";
    sel = id;
    shown = "\0";
    paintList();
  };

  /* ══ 取数与装配 ════════════════════════════════════════ */

  async function load(refresh) {
    if (refresh) {
      scanBtn.disabled = true;
      scanBtn.querySelector("span").textContent = "重扫中…";
      say.hidden = false;
      say.replaceChildren(h("span", null, "正在读本机清单…"));
    }
    let d;
    try {
      d = await toolboxData(refresh);
    } catch (e) {
      d = { note: String((e && e.message) || e) };
    }
    if (refresh) {
      scanBtn.disabled = false;
      scanBtn.querySelector("span").textContent = "重扫本机";
      say.hidden = true;
    }
    if (!d || (!d.plugins && !d.entries)) {
      listEl.replaceChildren(emptyState({ iconName: "warn", title: "读不到本机清单", desc: (d && d.note) || "未知原因" }));
      stageEl.replaceChildren();
      infoEl.replaceChildren();
      return;
    }
    DATA = d;
    shown = "\0";
    paintStats();
    if (d.note) {
      say.hidden = false;
      say.replaceChildren(h("span.mk-warn", null, d.note));
    }
    paintList();
    if (refresh) toast("重扫完成：" + (d.plugins || []).length + " 个模块 / " + (d.entries || []).length + " 条目录", 2400);
  }

  const liveN = () => (DATA ? (DATA.plugins || []).filter((p) => p.live).length : 0);

  const stat = (nm, n) => h("span.tbx-stat", null, nm, h("b", null, String(n)));

  const statsEl = h("div.tbx-stats");
  const paintStats = () => {
    statsEl.replaceChildren(
      stat("模块", (DATA.plugins || []).length),
      stat("运行", liveN()),
      stat("目录", (DATA.entries || []).length)
    );
  };

  const head = pagehd({
    title: "工作台",
    lead: "本机装着的都在这儿。侧栏选一条，中间就是它自己的界面，点得动；右边是它是什么、从哪来、长什么样。",
    aside: h("div.row.gap-2", null, say, statsEl, scanBtn),
  });

  listEl.replaceChildren(h("div.tbx-none", null, "读本机清单…"));
  stageEl.replaceChildren(h("div.tbx-bar", null, h("div.tbx-bar-t", null, h("b", null, "载入中"))));
  infoEl.replaceChildren(h("div.tbx-none", null, "—"));

  setTimeout(() => load(false), 0);

  // 这一份搬到侧栏去（挂在「工作台」这一项下面）。页面里不留左栏，
  // 中间那块就能一直撑到侧栏边上 —— 它装的是别人的整个应用，宽度最要紧。
  const sideEl = h(
    "aside.tbx-col.tbx-side",
    null,
    h("div.tbx-side-hd", null, h("div.seg", null, segA, segB), h("label.tbx-search", null, icon("search", { size: 14 }), qEl)),
    listEl
  );

  // 侧栏收起来时它待在页面里（回到三列），展开时回侧栏槽位
  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, stageEl, infoEl);

  const place = () => {
    const inline = S.sidebar === false;
    bodyEl.classList.toggle("tbx-body--3", inline);
    const target = inline ? inlineSlot : slotEl;
    if (target && sideEl.parentElement !== target) target.replaceChildren(sideEl);
  };

  hookSide = () => place();
  dropSub = subscribe(() => place());
  place();

  return h("div.wrap.tbx", null, head, bodyEl);
}
