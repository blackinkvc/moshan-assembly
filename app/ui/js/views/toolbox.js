// views/toolbox.js —— 工作台：本机装着的东西摆成一张能直接用的台子。
//
// 和「模块制作」读同一份清单，用同一个列表（views/nav-list.js，挂在侧栏），
// 意图不一样：
//   · 模块制作 —— 我在做东西：重扫本机、看它从哪个项目来、挂到中台；
//   · 工作台   —— 我在用它：侧栏挑一个，中间就是它自己的界面，点得动。
// 所以这里不复用 market.html 整页（那是一张只能看的市集），自己排两栏：
// 中「用它」、右「它是什么、长什么样」。
//
// 中间能不能开，取决于这条的地址，三种情况都要在界面上写清楚：
//   · 独立端口的服务（http://127.0.0.1:877x/）→ 直接嵌，可以操作；
//   · 中台面板（/dash?v=…）和桌面应用 → 中台发了 X-Frame-Options: DENY，
//     桌面应用也没有网页界面 —— 只能给「打开」+ 上一张实拍图；
//   · 没在跑 → 没有画面，就直说没在跑，别摆一张会动的假图。

import { h } from "../lib/dom.js";
import { btn, pagehd, badge, toast, modal, emptyState } from "../components.js";
import { icon } from "../icons.js";
import { openUrl } from "../lib/bridge.js";
import { createNavList, originBadge, KIND } from "./nav-list.js";

const MOSHAN = "http://127.0.0.1:8325"; // 中台的地址：相对路径按它补全

const bdg = originBadge;

/** 能不能用 iframe 直接开。
    判据只有两条：地址是 http(s) 的绝对地址、并且现在真的在跑。
    · 相对路径（`/dash?v=…`）是中台自己的面板 —— 中台只让自己嵌自己
      （X-Frame-Options: DENY），嵌不进来；
    · 没在跑就不嵌 —— 胶水那几条 `127.0.0.1:8790/a/<id>` 的页是它按运行中的
      窗口现开的，没跑时那条路由是 404，嵌进去只是一张错误页。
    早先还按 `shape === "desktop"` 把它们挡在外面（当时实测 404），其实那是
    「没在跑」造成的；跑起来之后它跟普通网页一样能嵌，响应头里也没有 XFO。 */
function liveUrl(it) {
  const u = String((it && it.url) || "").trim();
  if (!/^https?:\/\//i.test(u)) return "";
  if (!it.live) return "";
  return u;
}

/** 「打开」用哪个地址：相对路径补上中台。桌面应用没有网页可开，返回空。 */
function openUrlOf(it) {
  const u = String((it && it.url) || "").trim();
  if (!u) return "";
  if (it.shape === "desktop") return "";
  return u.startsWith("/") ? MOSHAN + u : u;
}

/* 侧栏那一列是共用组件（见 nav-list.js）：切到模块制作再回来，
   它是同一份、还停在刚才选中的那条 —— 页面重画不该把人的位置弄丢。 */

let hookNav = null;

export function mountToolboxNav(slot, inline) {
  if (hookNav) hookNav(slot, inline);
}

export function viewToolbox() {
  hookNav = null;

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
    const why = !String(p.url || "").trim()
      ? "它没有可打开的地址。"
      : String(p.url || "").startsWith("/")
      ? "它渲染在中台里，中台只让自己嵌自己（X-Frame-Options: DENY），装配台嵌不了。"
      : p.live
      ? "它正在跑，但这里只能给你上一张画面。"
      : "它没在跑，所以这里没有实时画面。";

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

  setTimeout(() => load(false), 0);

  return h("div.wrap.tbx", null, head, bodyEl);
}
