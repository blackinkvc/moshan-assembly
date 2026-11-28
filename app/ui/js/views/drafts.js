// views/drafts.js —— 草稿箱：做一半的东西回来还能接着做。
//
// 跟工作台同一套工作区（views/bench.js）：左边按「停在哪个步骤」分树，
// 中间是选中那份草稿的详情，右边是它的概要，底边一条「几份草稿」。
// 一条草稿要回答三件事：这是什么、走到哪一步、何时保存 —— 仅写「未命名装配」
// 到第三份就分不清了，所以名字后面一直挂着步骤与时间。

import { h } from "../lib/dom.js";
import { icon } from "../icons.js";
import { btn, pagehd, toast, dot } from "../components.js";
import { openDraft, removeDraft, whenTxt } from "../lib/draft.js";
import { hubCells, packOf } from "../lib/hub.js";
import { S } from "../store.js";
import { go } from "../router.js";
import { createBench } from "./bench.js";
import { createRail } from "./rail.js";

const stepOf = (d) => d.step || "装配中";
const modsOf = (d) => (d.hub && d.hub.mods) || [];
const cellsOf = (d) => (d.hub ? hubCells(d.hub.mods || []) : []);

let hookRail = null;
export function mountDraftsNav(slot, inline) {
  if (hookRail) hookRail(slot, inline);
}

export function viewDrafts() {
  const list = () => S.drafts || [];
  const find = (id) => list().find((d) => d.id === id) || null;

  const rail = createRail({
    key: "drafts",
    groups: () => {
      const names = [];
      for (const d of list()) if (!names.includes(stepOf(d))) names.push(stepOf(d));
      return names.map((nm) => ({ id: nm, nm, items: list().filter((d) => stepOf(d) === nm) }));
    },
    row: (d) => ({
      id: d.id,
      name: d.nm || "未命名装配",
      icon: "clock",
      sub: `${stepOf(d)} · ${whenTxt(d.at)}`,
    }),
    onPick: (d) => open(d.id),
    empty: "还没有草稿",
    onPlace: (inline) => bodyEl?.classList.toggle("tbx-body--3", inline),
  });
  // 侧栏收起时树要回到页面里那一列（跟工作台同一套规矩）
  hookRail = (slot, inline) => rail.mount(slot, inline || inlineSlot);

  const bench = createBench({
    key: "drafts",
    empty: { iconName: "clock", title: "选一份草稿", desc: "左边按停在哪一步分好了，点一份就接回那一步。" },
    onActivate: (t) => {
      const id = String(t.key).replace(/^draft:/, "");
      rail.select(id);
      paintInfo(id);
      paintStatus(id);
    },
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);
  bench.place(bodyEl);

  function paneOf(d) {
    const mods = modsOf(d);
    const cells = cellsOf(d);
    const pks = (mods[0] && mods[0].pks) || [];
    return h(
      "div.sc-pane",
      null,
      h(
        "div.sc-hd",
        null,
        h("span.sc-art", null, icon("clock", { size: 28 })),
        h("div.grow", null, h("h2", null, d.nm || "未命名装配"), h("p.sc-sub", null, `${stepOf(d)} · ${whenTxt(d.at)}`)),
        h("span.t-12.faint", null, `${mods.length} 个模块`)
      ),

      h(
        "div.sc-sec",
        null,
        h("div.sc-sec-t", null, "停在哪一步"),
        h("p.prose.t-13", null, `下次打开会直接回到「${stepOf(d)}」。场景、形态、已勾的包与各格的实现都留着，不用重新选一遍。`)
      ),

      h(
        "div.sc-sec",
        null,
        h("div.sc-sec-t", null, "这一份装着什么"),
        h(
          "div.sc-packs",
          null,
          pks.length
            ? pks.map((pk) => h("span.sc-pk", null, h("b", null, packOf(pk).nm), h("span.faint", null, "功能包")))
            : h("span.faint.t-12", null, "还没有勾功能包")
        )
      ),

      h(
        "div.sc-go",
        null,
        btn("继续装配", { kind: "primary", iconName: "arrow-right", onclick: () => go(openDraft(d)) }),
        btn("删掉这份", {
          size: "sm",
          kind: "ghost",
          iconName: "trash",
          onclick: () => {
            removeDraft(d.id);
            toast("草稿已删除", 1400);
            bench.close("draft:" + d.id);
            rail.repaint();
            const left = list();
            if (left.length) open(left[0].id);
            else bench.setInfo(h("div.tbx-none", null, "草稿箱空了。"));
          },
        }),
        h("span.faint.t-12", null, `${cells.length} 个能力格`)
      )
    );
  }

  function open(id) {
    const d = find(id);
    if (!d) return;
    bench.open({ key: "draft:" + id, title: d.nm || "未命名装配", render: () => paneOf(d) });
  }

  function paintInfo(id) {
    const d = find(id);
    if (!d) {
      bench.setInfo(h("div.tbx-none", null, "选一份草稿，这里是它停在哪。"));
      return;
    }
    const row = (k, v) =>
      h("div.tbx-kv", null, h("span.k", null, k), v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—"));
    bench.setInfo(
      h(
        "div.tbx-info-in",
        null,
        h("div.tbx-info-hd", null, h("h2", null, d.nm || "未命名装配")),
        h("p.tbx-lead", null, `${stepOf(d)} · ${whenTxt(d.at)}`),
        h(
          "div.tbx-sec",
          null,
          h("div.tbx-sec-t", null, "这一份"),
          h(
            "div.tbx-src",
            null,
            row("步骤", stepOf(d)),
            row("模块", modsOf(d).length ? modsOf(d).length + " 个" : ""),
            row("能力格", cellsOf(d).length ? cellsOf(d).length + " 格" : ""),
            row("保存", whenTxt(d.at))
          )
        )
      )
    );
  }

  function paintStatus(id) {
    const d = find(id);
    bench.setStatus(
      d
        ? [
            dot("brass", true),
            h("span", null, `${list().length} 份草稿`),
            h("span.faint", null, `· 这一份停在「${stepOf(d)}」`),
            h("span.mono.tbx-status-url", null, whenTxt(d.at)),
          ]
        : [h("span", null, `${list().length} 份草稿`), h("span.faint", null, "· 都没打开")]
    );
  }

  if (list().length) open(list()[0].id);
  else
    bench.open({
      key: "draft:none",
      title: "草稿箱",
      render: () =>
        h(
          "div.empty",
          { style: { flex: "1", justifyContent: "center" } },
          icon("clock", { size: 28 }),
          h("b", null, "暂无草稿"),
          h("span.t-12", null, "从选择场景开始，任意步骤都可以按 ⌘S 存下来"),
          btn("开始装配", { kind: "primary", size: "sm", onclick: () => go("scenes") })
        ),
    });

  return h(
    "div.wrap.tbx.drafts",
    null,
    pagehd({
      title: "草稿箱",
      lead: "装配中途可保存（交付页「存草稿」或 ⌘S / Ctrl+S）。恢复时场景、形态、已勾模块与各格实现均保留。",
      aside: h("span.t-12.faint", null, list().length ? `${list().length} 份` : "空着"),
    }),
    bodyEl,
    bench.statusEl
  );
}
