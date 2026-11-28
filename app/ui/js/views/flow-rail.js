// views/flow-rail.js —— 装配流程那棵树（挂在侧栏槽位）。
//
// 装配是一条线：选场景 → 定形态 → 勾包 → 选方案 → 连线 → 确认 → 装 → 交付。
// 这棵树就是这条线本身，和参考图里那栏「可折叠的目录」一个角色：
//   · 四组（选题 / 定形 / 接线 / 交付），每组能折，条数挂在标题上；
//   · 当前这一步实心、走过的步骤带一个点 —— 不猜「完成」，只报「有没有东西」；
//   · 点一步 = 走到那一步（go），不在这里另做一套状态。

import { h } from "../lib/dom.js";
import { icon } from "../icons.js";
import { dot } from "../components.js";
import { S, subscribe } from "../store.js";
import { current, go } from "../router.js";
import { sceneById, hubCells } from "../lib/hub.js";

/* 一步一行。`jump: true` 的（选场景）只是跳页，不在中间开签 ——
   它是一张场景网格，本来就是一整页。 */
export const FLOW = [
  { grp: "选题", id: "scenes", nm: "选场景", ico: "strata", hint: "先定用途：这套工具是拿来做哪件事的。", jump: true },
  { grp: "选题", id: "need", nm: "一句话需求", ico: "note", hint: "写清「拿进来什么、变成什么出去」，反推要哪些能力格。" },
  { grp: "定形", id: "style", nm: "形态与规格", ico: "layout", hint: "形态决定哪些模块不适用，规格决定默认勾选的密度，平台只影响安装说明。" },
  { grp: "定形", id: "packs", nm: "选择功能包", ico: "box", hint: "按场景推荐的功能包，勾掉不要的；每一格都在这一步落定。" },
  { grp: "定形", id: "plans", nm: "实现方案", ico: "route", hint: "每个能力格选一种实现：本地跑、走云、还是接现成的。" },
  { grp: "接线", id: "wire", nm: "连线与自检", ico: "link", hint: "把格子接起来，当场看线通不通 —— 接口对不上在这里就露出来。" },
  { grp: "接线", id: "confirm", nm: "确认清单", ico: "todo", hint: "装之前最后看一眼：要什么、在哪装、大概花多少。" },
  { grp: "交付", id: "build", nm: "组装台", ico: "tool", hint: "按清单把东西装出来，进度会存下来，中途切走回来能接着装。" },
  { grp: "交付", id: "done", nm: "交付", ico: "rocket", hint: "装完了：怎么开、怎么用、怎么留底。" },
  { grp: "交付", id: "trial", nm: "试用", ico: "launch", hint: "先点一遍原型，确认它就是你要的那个东西。" },
  { grp: "交付", id: "pack", nm: "打包", ico: "clip", hint: "把这次装配打成一个包，换台机器也能装。" },
];

export const FLOW_IDS = FLOW.map((f) => f.id);
export const flowStep = (id) => FLOW.find((f) => f.id === id) || null;
export const flowIndex = (id) => Math.max(0, FLOW_IDS.indexOf(id));
export const isFlow = (id) => FLOW_IDS.includes(id);

/** 这一步现在有没有东西 —— 不猜「完成度」，只回答「有没有」。 */
export function flowHas(id) {
  const hub = S.hub;
  if (id === "scenes") return !!(hub && hub.scene);
  if (id === "need") return !!(hub && hub.scene === "custom");
  if (id === "style") return !!(hub && hub.form);
  if (id === "packs") return !!(hub && hub.mods && hub.mods.length);
  if (id === "plans") {
    if (!hub || !hub.mods || !hub.mods.length) return false;
    const cells = hubCells(hub.mods);
    return !!cells.length && cells.every((c) => hub.plans && hub.plans[c]);
  }
  if (id === "wire") return !!(hub && hub.glue && Object.keys(hub.glue).length);
  if (id === "confirm") return !!S.build;
  if (id === "build") return !!(S.build && S.build.order && S.build.done >= (S.build.order.length || 0));
  return false;
}

/** 底边那条：第几步 / 场景 / 模块与能力格。 */
export function flowStatus(id) {
  const hub = S.hub;
  const sc = hub && hub.scene ? sceneById(hub.scene) : null;
  const mods = (hub && hub.mods) || [];
  const cells = mods.length ? hubCells(mods).length : 0;
  const total = FLOW.length;
  const i = flowIndex(id);
  return [
    dot("brass", true),
    h("span", null, `第 ${Math.min(i + 1, total)} 步 / 共 ${total} 步`),
    sc ? h("span.faint", null, "· " + sc.nm) : h("span.faint", null, "· 还没选场景"),
    mods.length ? h("span.faint", null, `· ${mods.length} 个模块 / ${cells} 个能力格`) : null,
    h("span.mono.tbx-status-url", null, "装配台 · 装配"),
  ];
}

/** 右栏：这一步在做什么 + 现在这一份装配长什么样 + 前后步。 */
export function flowInfo(id) {
  const step = flowStep(id) || { nm: id, hint: "" };
  const i = flowIndex(id);
  const prev = FLOW[i - 1];
  const next = FLOW[i + 1];
  const hub = S.hub;
  const sc = hub && hub.scene ? sceneById(hub.scene) : null;
  const mods = (hub && hub.mods) || [];
  const cells = mods.length ? hubCells(mods) : [];
  const left = FLOW.filter((f) => !flowHas(f.id));

  const kvrow = (k, v) =>
    h("div.tbx-kv", null, h("span.k", null, k), v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—"));

  return h(
    "div.tbx-info-in",
    null,
    h("div.tbx-info-hd", null, h("h2", null, step.nm), h("div.row.gap-2", null, h("span.t-12.faint", null, `第 ${Math.min(i + 1, FLOW.filter((f) => !f.jump).length)} 步`))),
    h("p.tbx-lead", null, step.hint || ""),

    h(
      "div.tbx-sec",
      null,
      h("div.tbx-sec-t", null, "这一份装配"),
      h("div.tbx-src", null, kvrow("场景", sc ? sc.nm : ""), kvrow("形态", hub && hub.form), kvrow("模块", mods.length ? mods.length + " 个" : ""), kvrow("能力格", cells.length ? cells.length + " 格" : ""))
    ),

    h(
      "div.row.gap-2",
      { style: { flexWrap: "wrap" } },
      prev ? h("button.btn.btn--ghost.btn--sm", { type: "button", onclick: () => go(prev.id) }, icon("arrow-left", { size: 13 }), h("span", null, prev.nm)) : null,
      next ? h("button.btn.btn--ghost.btn--sm", { type: "button", onclick: () => go(next.id) }, h("span", null, next.nm), icon("arrow-right", { size: 13 })) : null
    ),

    h(
      "div.tbx-sec",
      null,
      h("div.tbx-sec-t", null, "还差哪几步"),
      left.length
        ? h(
            "ul.tbx-feat",
            null,
            left.slice(0, 5).map((f) =>
              h("li", null, h("b", null, f.nm), h("span", null, f.id === id ? "就是这一步" : "还没有"))
            )
          )
        : h("p.tbx-p", null, "八步都有东西了。再走一遍也行，改哪一步就点哪一步。")
    )
  );
}

/* 侧栏这棵树只有一份（八个流程页共用）。切页会重建，所以要能重新挂。 */
let live = null;
const KEEP = { fold: new Set() };

export function createFlowRail() {
  if (live) live.unmount();

  let step = current();
  let slotEl = null;
  let inlineEl = null;

  const listEl = h("div.tbx-list");

  function paint() {
    const nodes = [];
    const groups = [];
    for (const f of FLOW) if (!groups.includes(f.grp)) groups.push(f.grp);

    for (const g of groups) {
      const sub = FLOW.filter((x) => x.grp === g);
      const folded = KEEP.fold.has(g);
      nodes.push(
        h(
          "button.tbx-grp",
          {
            type: "button",
            title: `点一下收起 / 展开「${g}」`,
            "aria-expanded": String(!folded),
            onclick: () => {
              if (KEEP.fold.has(g)) KEEP.fold.delete(g);
              else KEEP.fold.add(g);
              paint();
            },
          },
          h("span.chev", { "aria-hidden": "true" }, icon("chevron", { size: 11 })),
          h("span", null, g),
          h("b", null, String(sub.length))
        )
      );
      if (folded) continue;
      for (const f of sub) {
        const on = step === f.id;
        const has = flowHas(f.id);
        nodes.push(
          h(
            "button.tbx-item.flow-step",
            {
              type: "button",
              "aria-selected": String(on),
              "aria-current": on ? "step" : null,
              title: f.hint,
              onclick: () => go(f.id),
            },
            h(
              "div.tbx-it-hd",
              null,
              icon(f.ico, { size: 14, cls: "flow-ico" }),
              h("b.ellipsis", null, f.nm),
              has && !on ? dot("moss", false) : null
            )
          )
        );
      }
    }
    listEl.replaceChildren(...nodes);
  }

  const place = () => {
    const inline = S.sidebar === false;
    const target = inline ? inlineEl : slotEl;
    if (target && el.parentElement !== target) target.replaceChildren(el);
    if (api.onPlace) api.onPlace(inline);
  };
  const dropSub = subscribe(place);

  const el = h("aside.tbx-col.tbx-side.flow-rail", null, listEl);
  paint();

  const api = {
    el,
    onPlace: null,
    setStep(id) {
      step = id;
      paint();
    },
    mount(slot, inline) {
      slotEl = slot;
      if (inline) inlineEl = inline;
      place();
    },
    unmount() {
      if (live === api) live = null;
      dropSub();
    },
  };
  live = api;
  return api;
}
