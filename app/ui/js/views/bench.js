// views/bench.js —— 装配台的工作区外壳：签条 / 一叠签 / 右索引 / 底边状态栏。
//
// 第一处实现是工作台（toolbox.js），用户看完参考图之后说「整个装配台都要走这个逻辑」，
// 于是把那一套抽出来放在这儿，每一页套同一份：
//
//   左：一棵能折的树（挂在侧栏槽位；nav-list.js 管本机模块，flow-rail.js 管装配步骤）
//   中：签条 + 一叠签 —— 点一条开一张，能切、能关，换签不重载
//   右：当前这件事的索引（能收起，中间就吃满）
//   底：一条状态栏 —— 现在是什么、在哪、能不能点
//
// 这里只管「签」，不管每一签里画什么：内容、右栏、状态栏都由页面给。
// 类名沿用 `.tbx-*`（工作台是第一个实现），这样六个页面共用同一套已经调好的尺寸，
// 不另造一份近似的样式。

import { h } from "../lib/dom.js";
import { dot } from "../components.js";
import { icon } from "../icons.js";
import { openUrl } from "../lib/bridge.js";

/* 切页会重建视图，签的 DOM 跟着没了 —— 但「开着哪几张」不该跟着丢。
   这里只记清单（形状/标题/地址）和当前是哪一张；签里的内容每次重建时由
   spec.render() 现画，因为旧 DOM 已经随上一个页面被摘掉了。 */
const STORE = new Map();

function storeOf(key) {
  if (!STORE.has(key)) STORE.set(key, { list: [], active: "", infoHidden: false });
  return STORE.get(key);
}

/**
 * @param {object} o
 * @param {string} o.key            这一页的签清单存在哪个抽屉里（每页一个）
 * @param {object} o.empty          一张签都没开时中间那块：{ iconName, title, desc }
 * @param {(t:object|null)=>void} [o.onActivate] 当前签换了人
 * @param {(t:object|null)=>void} [o.onClose]
 */
export function createBench(o = {}) {
  const st = storeOf(o.key || "bench");

  const tabsEl = h("div.tbx-tabs", { role: "tablist", "aria-label": "打开的签" });
  const panesEl = h("div.tbx-panes");
  const stageEl = h("section.tbx-col.tbx-stage", null, tabsEl, panesEl);
  const infoEl = h("aside.tbx-col.tbx-info");
  const statusEl = h("div.tbx-status");

  const activeTab = () => st.list.find((t) => t.key === st.active) || null;

  /** 一张签的面：每次现画，不缓存 DOM（DOM 属于这一页，切页就没了）。 */
  function paneFor(t) {
    const box = h("div.tbx-pane", { "data-key": t.key, role: "tabpanel" });
    let body = null;
    try {
      body = t.spec && t.spec.render ? t.spec.render(t) : null;
    } catch (e) {
      body = h("div.tbx-void", null, h("h3", null, "这一签画不出来"), h("p", null, String((e && e.message) || e)));
    }
    if (body) box.append(body);
    t.pane = box;
    return box;
  }

  function paintTabs() {
    const chips = st.list.map((t) => {
      const on = t.key === st.active;
      return h(
        "div.tbx-tab",
        {
          role: "tab",
          tabindex: "0",
          "aria-selected": String(on),
          title: t.title + (t.spec && t.spec.url ? "\n双击在新窗口打开" : ""),
          onclick: () => activate(t.key),
          onkeydown: (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              activate(t.key);
            }
          },
          ondblclick: () => {
            if (t.spec && t.spec.url) openUrl(t.spec.url);
          },
        },
        dot(t.live ? "moss" : "", !!t.live),
        h("b.ellipsis", null, t.title),
        h(
          "button.tbx-tab-x",
          {
            type: "button",
            title: "关掉这一签",
            onclick: (e) => {
              e.stopPropagation();
              close(t.key);
            },
          },
          icon("x", { size: 11 })
        )
      );
    });

    const t = activeTab();
    const acts = h(
      "div.tbx-tabs-a",
      null,
      t && t.spec && t.spec.onReload
        ? h("button.tbx-tab-a", { type: "button", title: "重新载入这一签", onclick: () => t.spec.onReload() }, icon("sync", { size: 13 }))
        : null,
      t && t.spec && t.spec.url
        ? h("button.tbx-tab-a", { type: "button", title: "在新窗口打开", onclick: () => openUrl(t.spec.url) }, icon("export", { size: 13 }))
        : null,
      h(
        "button.tbx-tab-a",
        {
          type: "button",
          title: st.infoHidden ? "显示右边那栏" : "收起右边那栏（中间更宽）",
          onclick: () => toggleInfo(),
        },
        icon("sidebar", { size: 13 })
      )
    );

    tabsEl.replaceChildren(...chips, ...(st.list.length ? [acts] : []));
    tabsEl.hidden = !st.list.length;
  }

  function showBlank() {
    const e = o.empty || {};
    panesEl.replaceChildren(
      h(
        "div.empty",
        null,
        icon(e.iconName || "box", { size: 28 }),
        h("b", null, e.title || "中间空着"),
        h("span.t-12", null, e.desc || "左边点一条，它就在这儿开一张。")
      )
    );
  }

  function activate(key) {
    const t = st.list.find((x) => x.key === key);
    if (!t) return;
    st.active = key;
    panesEl.querySelector(".empty")?.remove();
    if (!t.pane) panesEl.append(paneFor(t));
    for (const n of st.list) if (n.pane) n.pane.hidden = n.key !== key;
    paintTabs();
    if (o.onActivate) o.onActivate(t);
  }

  /** 开一张（已经开着就换成新的 spec 并激活 —— 同一件东西不该有两张签）。 */
  function open(spec) {
    if (!spec || !spec.key) return;
    const had = st.list.find((t) => t.key === spec.key);
    if (had) {
      had.spec = spec;
      had.title = spec.title || had.title;
      had.live = !!spec.live;
      // 注意：paneFor() 已经把 had.pane 换成新盒子，所以这里必须用旧的引用判断
      const old = had.pane;
      const box = paneFor(had);
      if (old !== box) {
        if (old && old.parentElement) old.replaceWith(box);
        else panesEl.append(box);
      }
      activate(spec.key);
      return;
    }
    st.list.push({ key: spec.key, title: spec.title || spec.key, live: !!spec.live, spec, pane: null });
    activate(spec.key);
  }

  function close(key) {
    const i = st.list.findIndex((t) => t.key === key);
    if (i < 0) return;
    const [gone] = st.list.splice(i, 1);
    if (gone && gone.pane) gone.pane.remove();
    if (st.active !== key) {
      paintTabs();
      if (o.onClose) o.onClose(gone || null);
      return;
    }
    const next = st.list[Math.min(i, st.list.length - 1)];
    st.active = next ? next.key : "";
    if (next) activate(next.key);
    else {
      paintTabs();
      showBlank();
      if (o.onActivate) o.onActivate(null);
    }
    if (o.onClose) o.onClose(gone || null);
  }

  /** 这一签的东西变了（刚起过 / 刚叫到前台）：按新的 spec 重画它自己。 */
  function refresh(key) {
    const t = st.list.find((x) => x.key === (key || st.active));
    if (!t) return;
    const old = t.pane;
    const box = paneFor(t);
    panesEl.querySelector(".empty")?.remove();
    if (old && old !== box) {
      if (old.parentElement) old.replaceWith(box);
      else panesEl.append(box);
    } else if (!old) panesEl.append(box);
    for (const n of st.list) if (n.pane) n.pane.hidden = n.key !== st.active;
    paintTabs();
  }

  function toggleInfo() {
    st.infoHidden = !st.infoHidden;
    stageEl.parentElement?.classList.toggle("tbx-body--noinfo", st.infoHidden);
    paintTabs();
  }

  /** 页里换了东西之后调：把清单里那些还开着的签，标题/状态跟着新数据走。 */
  function retitle(fn) {
    for (const t of st.list) {
      const n = fn(t);
      if (n) {
        if (n.title) t.title = n.title;
        if (n.live != null) t.live = !!n.live;
        if (n.spec) t.spec = { ...t.spec, ...n.spec };
      }
    }
    paintTabs();
  }

  /** 关掉全部（换场景 / 清空时用）。 */
  function closeAll() {
    for (const t of st.list) if (t.pane) t.pane.remove();
    st.list.length = 0;
    st.active = "";
    paintTabs();
    showBlank();
    if (o.onActivate) o.onActivate(null);
  }

  // 上一回开着的签：清单留着，但签里的 DOM 已经随上一页被摘掉了，
  // 引用必须清掉，否则 activate 会以为「已经有了」而挂出一块不在文档里的空盒。
  for (const t of st.list) t.pane = null;
  paintTabs();
  showBlank();

  return {
    key: o.key,
    stageEl,
    tabsEl,
    panesEl,
    infoEl,
    statusEl,
    open,
    activate,
    close,
    closeAll,
    refresh,
    retitle,
    toggleInfo,
    active: activeTab,
    list: () => st.list.slice(),
    setInfo(node) {
      infoEl.replaceChildren(node || h("div.tbx-none", null, "—"));
    },
    setStatus(nodes) {
      const arr = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
      statusEl.replaceChildren(...arr);
    },
    place(bodyEl) {
      // 收起说明是记在壳上的，页面重建后要重新落到 class 上
      if (bodyEl) bodyEl.classList.toggle("tbx-body--noinfo", st.infoHidden);
    },
    infoHidden: () => st.infoHidden,
  };
}
