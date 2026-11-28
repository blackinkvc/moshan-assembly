// views/rail.js —— 侧栏那棵「这一页自己的树」。
//
// 工作台的树是本机模块（nav-list.js），装配那条线是八步（flow-rail.js），
// 剩下的页（场景、插件、草稿）是同一件事：一个能折的分组 + 一行一条。
// 与其各写一份折叠/选中/挂载，不如共用这一个 —— 三页的树长得一样，
// 行为也该一样：组能折、条数挂在标题上、选中的那条滚进眼里、切页回来还停在那儿。

import { h } from "../lib/dom.js";
import { icon } from "../icons.js";
import { dot } from "../components.js";
import { S, subscribe } from "../store.js";

const KEEP = new Map(); // key -> { fold:Set, sel }

function keepOf(key) {
  if (!KEEP.has(key)) KEEP.set(key, { fold: new Set(), sel: null });
  return KEEP.get(key);
}

let live = null;

/**
 * @param {object} o
 * @param {string} o.key            这棵树记住折叠/选中的抽屉名
 * @param {() => Array<{id:string,nm:string,items:any[]}>} o.groups 每次重画现算
 * @param {(item:any) => {id:string,name:string,icon?:string,sub?:string,badge?:Node,live?:boolean}} o.row
 * @param {(item:any) => void} o.onPick  点了一条（选中已经处理过）
 * @param {string} [o.empty]        一条都没有时写什么
 * @param {boolean} [o.single]      不分组（一个平列）
 */
export function createRail(o = {}) {
  if (live) live.unmount();
  const keep = keepOf(o.key || "rail");

  let slotEl = null;
  let inlineEl = null;
  let items = [];
  let sel = keep.sel;

  const listEl = h("div.tbx-list");

  const flat = () => {
    const gs = o.groups();
    items = gs.flatMap((g) => g.items || []);
    return gs;
  };

  function paint() {
    const gs = flat();
    if (!items.length) {
      listEl.replaceChildren(h("div.tbx-none", null, o.empty || "这里还没有东西"));
      return;
    }
    if (!sel || !items.some((x) => (o.row(x) || {}).id === sel)) sel = keep.sel = (o.row(items[0]) || {}).id;

    const nodes = [];
    for (const g of gs) {
      if (!(g.items || []).length) continue;
      const folded = keep.fold.has(g.id);
      nodes.push(
        h(
          "button.tbx-grp",
          {
            type: "button",
            title: `点一下收起 / 展开「${g.nm}」`,
            "aria-expanded": String(!folded),
            onclick: () => {
              if (keep.fold.has(g.id)) keep.fold.delete(g.id);
              else keep.fold.add(g.id);
              paint();
            },
          },
          h("span.chev", { "aria-hidden": "true" }, icon("chevron", { size: 11 })),
          h("span", null, g.nm),
          h("b", null, String(g.items.length))
        )
      );
      if (folded) continue;
      for (const it of g.items) {
        const r = o.row(it) || {};
        const on = sel === r.id;
        nodes.push(
          h(
            "button.tbx-item",
            {
              type: "button",
              "aria-selected": String(on),
              title: r.sub || r.name,
              onclick: () => {
                select(r.id);
                if (o.onPick) o.onPick(it);
              },
            },
            h(
              "div.tbx-it-hd",
              null,
              r.icon ? icon(r.icon, { size: 14, cls: "flow-ico" }) : null,
              h("b.ellipsis", null, r.name || r.id),
              r.live != null ? dot(r.live ? "moss" : "", !!r.live) : r.badge || null
            ),
            r.sub ? h("div.tbx-it-sum.ellipsis", { title: r.sub }, r.sub) : null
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
    // 侧栏收起：页面要把那一列加回 grid，否则树会跟签重叠
    if (o.onPlace) o.onPlace(inline);
  };
  const dropSub = subscribe(place);

  function select(id) {
    if (!id || sel === id) return;
    sel = keep.sel = id;
    paint();
    listEl.querySelector('.tbx-item[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  const el = h("aside.tbx-col.tbx-side.rail", null, listEl);

  const api = {
    el,
    paint,
    select,
    mount(slot, inline) {
      slotEl = slot;
      if (inline) inlineEl = inline;
      place();
    },
    unmount() {
      if (live === api) live = null;
      dropSub();
    },
    get sel() {
      return sel;
    },
    find(id) {
      return items.find((x) => (o.row(x) || {}).id === id) || null;
    },
    repaint() {
      paint();
    },
  };
  live = api;
  paint();
  return api;
}
