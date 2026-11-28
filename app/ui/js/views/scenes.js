// views/scenes.js —— 场景选择。
//
// 跟工作台同一套工作区（views/bench.js）：左边一棵按使用对象分的树，
// 中间是选中那个场景的一张签，右边是它为什么成立，底边一条「共多少场景」。
// 以前这里是一张卡片网格 + 一排筛选 chip —— 19 个场景平铺，翻到第三屏就不知道
// 自己在看哪一类；树把「哪一类」放在左边，选中一个就在中间把它说清楚。
//
// 选场景是装配的第一步：点「就用这个场景」会写入 hub，然后走到形态页。

import { h } from "../lib/dom.js";
import { icon } from "../icons.js";
import { pagehd, badge, btn } from "../components.js";
import { SCENES, SCAT, PACKS } from "../../data/catalog.js";
import { newHub } from "../lib/hub.js";
import { openUrl } from "../lib/bridge.js";
import { go } from "../router.js";
import { S, set } from "../store.js";
import { createBench } from "./bench.js";
import { createRail } from "./rail.js";

const pkName = (id) => (PACKS.find((p) => p.id === id) || {}).nm || id;
const pkOf = (id) => PACKS.find((p) => p.id === id) || null;

/** 选定场景即写入状态：形态、功能包、方案都由这台 hub 往下推导。
    默认取「软件 + 均衡」，形态页进入后即有可确认的选项。 */
function pick(id) {
  set({ hub: newHub(id) });
  go("style", id);
}

let hookRail = null;
export function mountScenesNav(slot, inline) {
  if (hookRail) hookRail(slot, inline);
}

/** 一个场景的正文：它是什么、为什么是这几个包、参考实现。 */
function scenePane(sc) {
  const packs = (sc.packs || []).map(pkOf).filter(Boolean);
  return h(
    "div.sc-pane",
    null,
    h(
      "div.sc-hd",
      null,
      h("span.sc-art", null, icon(sc.art, { size: 30 })),
      h(
        "div.grow",
        null,
        h("h2", null, sc.nm),
        h("p.sc-sub", null, sc.sub || "")
      ),
      h("span.t-12.faint", null, `${(sc.packs || []).length} 个包`)
    ),

    sc.out
      ? h("div.sc-sec", null, h("div.sc-sec-t", null, "装出来是什么"), h("p.prose.t-13", null, sc.out))
      : null,

    sc.why
      ? h("div.sc-sec", null, h("div.sc-sec-t", null, "为什么是这几件"), h("p.prose.t-13", null, sc.why))
      : null,

    packs.length
      ? h(
          "div.sc-sec",
          null,
          h("div.sc-sec-t", null, "推荐的功能包"),
          h(
            "div.sc-packs",
            null,
            packs.map((p) =>
              h(
                "button.sc-pk",
                {
                  type: "button",
                  title: p.sub || p.nm,
                  onclick: () => go("packs"),
                },
                h("b", null, p.nm),
                h("span.faint", null, p.tier === "must" ? "必备" : "可选")
              )
            )
          )
        )
      : null,

    sc.ref
      ? h(
          "div.sc-sec",
          null,
          h("div.sc-sec-t", null, "参考实现"),
          h(
            "div.sc-ref",
            null,
            h("div", null, h("b", null, sc.ref.nm || "已有一份在跑"), h("span.faint.t-12", null, `　本机 ${sc.ref.port} 端口`)),
            btn("打开看它长什么样", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(`http://127.0.0.1:${sc.ref.port}/`) })
          )
        )
      : null,

    h(
      "div.sc-go",
      null,
      btn("就用这个场景", { kind: "primary", iconName: "arrow-right", onclick: () => pick(sc.id) }),
      h("span.faint.t-12", null, "选定后进入「形态与规格」，随时可以回来换")
    )
  );
}

/** 右栏：这个场景归哪一类、要几个包、能不能一台机器跑完。 */
function sceneInfo(sc) {
  const cat = SCAT.find((g) => g.ids.includes(sc.id));
  const row = (k, v) => h("div.tbx-kv", null, h("span.k", null, k), v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—"));
  return h(
    "div.tbx-info-in",
    null,
    h("div.tbx-info-hd", null, h("h2", null, sc.nm), h("div.row.gap-2", null, cat ? badge(cat.nm, "plain") : null, sc.ref ? badge("本机有参考", "moss") : null)),
    h("p.tbx-lead", null, sc.sub || ""),
    h(
      "div.tbx-sec",
      null,
      h("div.tbx-sec-t", null, "这一条"),
      h(
        "div.tbx-src",
        null,
        row("分类", cat ? cat.nm : ""),
        row("功能包", (sc.packs || []).length + " 个"),
        row("必备", (sc.must || []).map(pkName).join("、")),
        row("参考实现", sc.ref ? `${sc.ref.nm} · ${sc.ref.port}` : "")
      )
    ),
    sc.out ? h("div.tbx-sec", null, h("div.tbx-sec-t", null, "交付物"), h("p.tbx-p", null, sc.out)) : null
  );
}

export function viewScenes() {
  const rail = createRail({
    key: "scenes",
    groups: () => SCAT.map((g) => ({ id: g.id, nm: g.nm, items: SCENES.filter((s) => g.ids.includes(s.id)) })),
    row: (sc) => ({ id: sc.id, name: sc.nm, icon: sc.art, sub: sc.sub, live: !!sc.ref }),
    onPick: (sc) => openScene(sc.id),
    empty: "还没有场景",
    onPlace: (inline) => bodyEl?.classList.toggle("tbx-body--3", inline),
  });
  // 侧栏收起时树要回到页面里那一列（跟工作台同一套规矩）
  hookRail = (slot, inline) => rail.mount(slot, inline || inlineSlot);

  const bench = createBench({
    key: "scenes",
    empty: { iconName: "strata", title: "选一个场景", desc: "左边按使用对象分了类，点一个，它就在这儿说清楚。" },
    onActivate: (t) => {
      const id = String(t.key).replace(/^scene:/, "");
      rail.select(id);
      paintInfo(id);
      paintStatus(id);
    },
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);
  bench.place(bodyEl);

  const sceneOf = (id) => SCENES.find((s) => s.id === id) || null;

  function openScene(id) {
    const sc = sceneOf(id);
    if (!sc) return;
    bench.open({ key: "scene:" + id, title: sc.nm, render: () => scenePane(sc) });
  }

  function paintInfo(id) {
    const sc = sceneOf(id);
    bench.setInfo(sc ? sceneInfo(sc) : h("div.tbx-none", null, "选一个场景，这里是它为什么成立。"));
  }

  const hocat = (cat, sc) =>
    cat ? h("span.faint", null, `· ${cat.nm}${sc ? " / " + sc.nm : ""}`) : h("span.faint", null, "· 按使用对象分类");

  function paintStatus(id) {
    const sc = sceneOf(id);
    const cat = sc ? SCAT.find((g) => g.ids.includes(sc.id)) : null;
    bench.setStatus([
      h("span", null, `${SCENES.length} 个场景 · ${SCAT.length} 类`),
      hocat(cat, sc),
      h("span.mono.tbx-status-url", null, "装配台 · 装配"),
    ]);
  }
  // 一进来先落在「这一份装配用的那个场景」上；没有就落第一个，不替人决定用哪个
  const first = (S.hub && S.hub.scene && SCENES.some((s) => s.id === S.hub.scene) ? S.hub.scene : (SCENES[0] || {}).id);
  if (first) {
    rail.select(first);
    openScene(first);
  }

  return h(
    "div.wrap.tbx.scenes",
    null,
    pagehd({
      title: "选择场景",
      lead: "判断标准是这个场景最难解决的问题是否与当前需求一致，而非名称是否相近。左边按使用对象分类，选定后随时可以回来换。",
      aside: h("span.t-12.faint", null, `${SCENES.length} 个场景 · ${SCAT.length} 类`),
    }),
    bodyEl,
    bench.statusEl
  );
}
