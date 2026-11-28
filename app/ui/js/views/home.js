// views/home.js —— 装配台首页（总览）。
//
// 跟其它页同一套工作区（views/bench.js）：左边是「从哪开始」和最近几份草稿，
// 中间是总览那一张签，右边是这台机器与当前这一份装配的状态，底边一条版本信息。
//
// 主入口只保留一个（整块可点、视觉最重），其余降为次级卡片，
// 避免三个等重按钮互相竞争。

import { h } from "../lib/dom.js";
import { icon } from "../icons.js";
import { pagehd, secttl, emptyState, btn, badge, dot } from "../components.js";
import { S, set } from "../store.js";
import { SCENES, PACKS, HUB, W } from "../../data/catalog.js";
import { go } from "../router.js";
import { createBench } from "./bench.js";
import { createRail } from "./rail.js";
import { hubCells, sceneById } from "../lib/hub.js";
import { openDraft } from "../lib/draft.js";

function hero() {
  return h(
    "div.hero",
    null,
    h(
      "button.start",
      {
        onclick: () => go("scenes"),
        "aria-label": "开始装配：先在场景中选择一个",
      },
      h("span.kicker", null, icon("spark", { size: 13 }), "从这里开始"),
      h("h2", null, "装配属于自己的工具"),
      h(
        "p",
        null,
        `选定场景后自动匹配 ${PACKS.length} 个功能包、${HUB.length} 个模块，并当场校验收线是否连通。`
      ),
      h("span.go", null, "开始装配", icon("arrow-right", { size: 14 }))
    ),
    h(
      "div.col.gap-3",
      null,
      h(
        "button.alt",
        { onclick: () => go("need"), style: { flex: "1" } },
        icon("note", { size: 18 }),
        h("h3", null, "从一句话需求开始"),
        h("p", null, "写清「拿进来什么、变成什么出去」，反推要哪些能力格")
      ),
      h(
        "button.alt",
        { onclick: () => go("drafts"), style: { flex: "1" } },
        icon("clock", { size: 18 }),
        h("h3", null, "继续上次的装配"),
        h("p", null, S.drafts.length ? `${S.drafts.length} 份草稿停在不同步骤` : "暂无草稿，中途可随时保存")
      )
    )
  );
}

function facts() {
  const items = [
    [SCENES.length, "场景"],
    [PACKS.length, "工程包"],
    [HUB.length, "模块"],
    [Object.keys(W).length, "能力格"],
  ];
  return h(
    "div.facts",
    null,
    items.map(([n, label]) => h("div.fact", null, h("b", null, String(n)), h("span", null, label)))
  );
}

function drafts() {
  const list = S.drafts;
  if (!list.length) {
    return h(
      "div.card.card--flat",
      { style: { padding: "var(--sp-2)" } },
      emptyState({ iconName: "clock", title: "暂无草稿", desc: "装配中途按 ⌘S 保存，下次从这里继续" })
    );
  }
  return h(
    "div.col.gap-2",
    null,
    list.map((d) =>
      h(
        "button.card.card--hover",
        { type: "button", style: { display: "flex", alignItems: "center", gap: "var(--sp-3)", padding: "var(--sp-3) var(--sp-4)", textAlign: "left" }, onclick: () => go(openDraft(d)) },
        icon("clock", { size: 15 }),
        h(
          "div.grow",
          null,
          h("div.t-13.semi.ellipsis", null, d.nm || "未命名装配"),
          h("div.t-12.faint", null, `${d.step || "装配台"} · ${d.when || "刚刚"}`)
        ),
        badge("草稿", "plain"),
        icon("chevron-right", { size: 14 })
      )
    )
  );
}

let hookRail = null;
export function mountHomeNav(slot, inline) {
  if (hookRail) hookRail(slot, inline);
}

export function viewHome() {
  const entries = [
    { id: "scenes", nm: "从场景开始", icon: "strata", sub: `${SCENES.length} 个场景，按使用对象分类` },
    { id: "need", nm: "从一句话需求开始", icon: "note", sub: "反推要哪些能力格" },
    { id: "drafts", nm: "继续上次的装配", icon: "clock", sub: S.drafts.length ? `${S.drafts.length} 份草稿` : "还没有草稿" },
  ];

  const rail = createRail({
    key: "home",
    groups: () => [
      { id: "start", nm: "从这里开始", items: entries },
      ...(S.drafts.length ? [{ id: "recent", nm: "最近", items: S.drafts.slice(0, 6) }] : []),
    ],
    row: (x) =>
      x.id && entries.some((e) => e.id === x.id)
        ? { id: x.id, name: x.nm, icon: x.icon, sub: x.sub }
        : { id: "d:" + x.id, name: x.nm || "未命名装配", icon: "clock", sub: x.step || "装配中" },
    onPick: (x) => {
      if (entries.some((e) => e.id === x.id)) go(x.id);
      else go(openDraft(x));
    },
    onPlace: (inline) => bodyEl?.classList.toggle("tbx-body--3", inline),
  });
  // 侧栏收起时树要回到页面里那一列（跟工作台同一套规矩）
  hookRail = (slot, inline) => rail.mount(slot, inline || inlineSlot);

  const bench = createBench({
    key: "home",
    empty: { iconName: "shell", title: "装配台", desc: "左边选一个入口。" },
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);
  bench.place(bodyEl);

  bench.open({
    key: "home:overview",
    title: "总览",
    render: () =>
      h("div.sc-pane.home-pane", null, hero(), facts(), secttl("草稿箱", S.drafts.length ? `${S.drafts.length} 份` : "空着"), drafts()),
  });

  /* 右栏：这台机器 + 当前这一份装配。不重复左边的入口，只回答「现在是什么状态」。 */
  const hub = S.hub;
  const sc = hub && hub.scene ? sceneById(hub.scene) : null;
  const mods = (hub && hub.mods) || [];
  const row = (k, v) =>
    h("div.tbx-kv", null, h("span.k", null, k), v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—"));

  bench.setInfo(
    h(
      "div.tbx-info-in",
      null,
      h("div.tbx-info-hd", null, h("h2", null, "装配台"), h("p.t-12.faint", null, S.info ? "v" + S.info.version : "")),
      h("p.tbx-lead", null, "两种入口通向同一套装配流程。中途可存草稿，返回后从原处继续。"),
      h(
        "div.tbx-sec",
        null,
        h("div.tbx-sec-t", null, "当前这一份"),
        h(
          "div.tbx-src",
          null,
          row("场景", sc ? sc.nm : ""),
          row("模块", mods.length ? mods.length + " 个" : ""),
          row("能力格", mods.length ? hubCells(mods).length + " 格" : ""),
          row("草稿", S.drafts.length ? S.drafts.length + " 份" : "")
        )
      ),
      mods.length
        ? btn("继续这一份", { kind: "primary", size: "sm", iconName: "arrow-right", onclick: () => go(S.build ? "build" : "style", hub.scene) })
        : btn("开始装配", { kind: "primary", size: "sm", iconName: "spark", onclick: () => go("scenes") })
    )
  );

  bench.setStatus([
    dot("moss", true),
    h("span", null, "装配台"),
    h("span.faint", null, `· ${SCENES.length} 个场景 / ${PACKS.length} 个包 / ${HUB.length} 个模块`),
    h("span.mono.tbx-status-url", null, S.info && S.info.data_dir ? S.info.data_dir : "本机"),
  ]);

  return h(
    "div.wrap.tbx.home",
    null,
    // 右上角不再放「新建装配」：hero 里那个「开始装配」就是它，
    // 两个同色按钮指向同一页，只会让人先想「它们有什么不一样」。
    pagehd({ title: "装配台", lead: "左边选一个入口，或者接着上次那份继续。" }),
    bodyEl,
    bench.statusEl
  );
}
