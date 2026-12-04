// views/studio.js —— 工作室：一张能拖、能连、能跑的节点图。
//
// 和别的页不一样，这一页是「满屏」的：自己排三栏、自己画布，不走 .view 的内边距。
// 因为画布要占满，任何一点边距都是在抢节点的地方。
//
// 逻辑分层（都在 lib/ 里，这一页只管画和接事件）：
//   studio-model.js  工程结构、校验、拓扑、构建产物
//   studio-run.js    真跑一张图
//   studio-store.js  存取（磁盘 + localStorage）

import { h, MOD, esc } from "../lib/dom.js";
import { icon } from "../icons.js";
import {
  NODE_W,
  HD_H,
  ROW_H,
  uid,
  seedProject,
  nodeOf,
  validate,
  errorsOf,
  topoOrder,
  tryConnect,
  applyConnect,
  removeNode,
  removeEdge,
  subgraph,
  estimateTokens,
  buildPackage,
} from "../lib/studio-model.js";
import { libOf, searchLib, typeColor, typeHint, MODULE_COUNT, META } from "../../data/modules.js";
import { glueOf, glueStats } from "../lib/glue/all.js";
import { runProject } from "../lib/studio-run.js";
import {
  loadAll,
  saveProject,
  saveLocal,
  setActive,
  removeProject,
  createProject,
  exportProject,
  exportBuild,
  saveFiles,
  pickProjectFile,
  duplicate,
} from "../lib/studio-store.js";
import { zipStore } from "../lib/zip.js";

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];

/* ── 状态（模块级：切页回来还在）───────────────────────── */

const S = {
  projects: {},
  activeId: null,
  proj: null,
  sel: null,
  scale: 1,
  pan: { x: 0, y: 0 },
  history: [],
  future: [],
  running: false,
  status: {},
  logs: [],
  files: [],
  tab: "insp",
  q: "",
  mounted: false,
};

let root = null; // 本页的根元素（.studio）
let ac = null; // 本次挂载的事件收集器
let drag = null;
let tempEdge = null;
let saveTimer = 0;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── 入口 ───────────────────────────────────────────────── */

export function viewStudio() {
  root = h("div.studio");
  ac = new AbortController();
  const sig = { signal: ac.signal };

  document.getElementById("view")?.classList.add("view--bleed");

  root.append(buildTop(), buildBody(), buildStatus());

  if (!S.mounted) {
    S.mounted = true;
    boot().then(() => {
      mountLib();
      mountCanvas();
      mountInsp();
      drawAll(); // 少了这一步，第一次进来画布是空的（节点只在「改」的时候才画）
      fitView();
    });
  } else {
    // 回来：状态都在，只重画一遍（工程可能被 CLI 改过，这里顺手重读磁盘）
    refreshFromDisk().then(() => {
      mountLib();
      mountCanvas();
      mountInsp();
      drawAll();
      fitView();
    });
  }

  const onRoute = (e) => {
    if (e.detail && e.detail.name === "studio") return;
    document.getElementById("view")?.classList.remove("view--bleed");
    ac.abort();
    document.removeEventListener("route:change", onRoute);
    root = null;
  };
  document.addEventListener("route:change", onRoute);

  return root;
}

async function boot() {
  const { active, projects } = await loadAll();
  S.projects = projects;
  S.activeId = active;
  if (active && projects[active]) {
    S.proj = projects[active];
  } else {
    const p = seedProject();
    S.projects[p.id] = p;
    S.activeId = p.id;
    S.proj = p;
    saveLocal(p);
  }
  S.history = [snapshot()];
  S.future = [];
  setActive(S.activeId);
  paintHeader();
  log("工程", `「${S.proj.name}」已打开 · ${S.proj.nodes.length} 个节点`, "sys");
}

/** 磁盘上的可能比内存里新（CLI / AI 刚改过） */
async function refreshFromDisk() {
  if (!S.proj) return;
  const all = await loadAll();
  const fresh = all.projects[S.activeId];
  if (fresh && String(fresh.updated) > String(S.proj.updated)) {
    S.proj = fresh;
    S.projects[S.activeId] = fresh;
    S.history = [snapshot()];
    S.sel = null;
    hint("读到了磁盘上的新版本");
  }
}

/* ── 顶栏 ───────────────────────────────────────────────── */

let nameInput, saveDot, undoBtn, redoBtn, aiBtn, buildBtn, runBtn, projBtn, drawer;

function buildTop() {
  nameInput = h("input.st-pname", {
    value: "",
    spellcheck: "false",
    title: "点一下改工程名",
    onchange: (e) => {
      S.proj.name = e.target.value.trim() || "未命名工程";
      pushHistory();
      paintHeader();
      renderStatus();
    },
  });

  saveDot = h("span.st-dot", { title: "已保存" });

  undoBtn = h("button.st-tb", { title: `撤销 ${MOD}Z`, onclick: undo }, "↺");
  redoBtn = h("button.st-tb", { title: `重做 ⇧${MOD}Z`, onclick: redo }, "↻");

  aiBtn = h(
    "button.st-tb",
    { title: "把选中的这一块交给 AI", onclick: () => openAI() },
    icon("spark", { size: 13 }),
    h("span", null, "AI 通道")
  );

  buildBtn = h("button.st-tb", { title: "构建成可安装的插件包", onclick: doBuild }, "构建");

  runBtn = h(
    "button.st-tb.primary",
    { title: `运行 ${MOD}R`, onclick: doRun },
    h("span.st-play", null),
    h("span", null, "运行"),
    h("kbd", null, MOD + "R")
  );

  projBtn = h(
    "button.st-tb",
    {
      title: "工程：新建 / 导入 / 导出",
      onclick: (e) => {
        e.stopPropagation();
        toggleDrawer();
      },
    },
    h("span", null, "工程"),
    icon("chevron", { size: 12 })
  );

  drawer = h("div.st-pop", { id: "stDrawer" });

  return h(
    "header.st-top",
    null,
    nameInput,
    saveDot,
    h("div.st-acts", null, undoBtn, redoBtn, h("span.st-sep"), aiBtn, buildBtn, runBtn, projBtn),
    drawer
  );
}

function paintHeader() {
  if (!S.proj) return;
  if (nameInput) nameInput.value = S.proj.name;
  const m = $("#stMetaName");
  if (m) m.textContent = S.proj.name;
}

/* ── 主体 ───────────────────────────────────────────────── */

let libList, libCount, qInput, canvasEl, worldEl, edgesEl, nodesEl, hintEl, metaSub, zoomLv;
let paneInsp, paneLogs, paneOut, logBadge, logsEl, outEl;

function buildBody() {
  qInput = h("input", {
    placeholder: "搜模块 / 能力，如 分类、写文件",
    spellcheck: "false",
    oninput: (e) => {
      S.q = e.target.value;
      mountLib();
    },
  });

  libCount = h("span.st-n", null, "—");
  libList = h("div.st-lib-list");

  const library = h(
    "aside.st-lib",
    null,
    h(
      "div.st-lib-h",
      null,
      h("div.st-lib-row", null, h("span.st-t", null, "模块库"), libCount),
      h("label.st-search", null, icon("search", { size: 12 }), qInput)
    ),
    libList,
    h(
      "div.st-tip",
      null,
      "拖到画布就建一个节点。端口是",
      h("b", null, "有类型"),
      "的 —— 接错会当场红，不会等到跑起来才炸。"
    )
  );

  edgesEl = h("svg.st-edges");
  nodesEl = h("div.st-nodes");
  worldEl = h("div.st-world", null, edgesEl, nodesEl);

  hintEl = h("div.st-hint");
  metaSub = h("div.st-sub", null, "—");

  canvasEl = h(
    "section.st-canvas",
    null,
    worldEl,
    h("div.st-meta", null, h("div.st-meta-nm", null, h("i"), h("span", { id: "stMetaName" }, "—")), metaSub),
    hintEl,
    h(
      "div.st-zoom",
      null,
      h("button", { title: "缩小", onclick: () => zoomAt(1 / 1.15) }, "−"),
      (zoomLv = h("span.st-lv", null, "100%")),
      h("button", { title: "放大", onclick: () => zoomAt(1.15) }, "+"),
      h("button", { title: "回到全图", onclick: fitView, style: { fontSize: "11px" } }, "⤢")
    )
  );

  logBadge = h("span.st-bd", null, "0");
  logsEl = h("div.st-logs");
  outEl = h("div.st-logs");
  paneInsp = h("div.st-pane");
  paneLogs = h("div.st-pane", { hidden: true }, logsEl);
  paneOut = h("div.st-pane", { hidden: true }, outEl);

  const insp = h(
    "aside.st-insp",
    null,
    h(
      "div.st-tabs",
      null,
      h("button.st-tab.on", { "data-tab": "insp", onclick: () => switchTab("insp") }, "检查器"),
      h(
        "button.st-tab",
        { "data-tab": "logs", onclick: () => switchTab("logs") },
        "运行日志 ",
        logBadge
      ),
      h("button.st-tab", { "data-tab": "out", onclick: () => switchTab("out") }, "产物")
    ),
    paneInsp,
    paneLogs,
    paneOut
  );

  return h("div.st-body", null, library, canvasEl, insp);
}

let statusEls = {};
function buildStatus() {
  const it = (k, label) => (statusEls[k] = h("span.st-it", null, `${label} `, h("b", null, "0")));
  return h(
    "div.st-status",
    null,
    it("nodes", "节点"),
    it("edges", "连线"),
    it("check", "校验"),
    it("port", "端口"),
    h("span.st-sp"),
    (statusEls.run = h("span.st-it", null, "未运行")),
    h(
      "span.st-it",
      {
        title:
          `模块库 ${META.modules} 个具体模块 + 抽象节点；` +
          `其中 ${glueStats().wired} 个接了胶水，运行时真调它的接口`,
      },
      `库 ${MODULE_COUNT}`,
      h("b", null, ` · 能跑 ${glueStats().wired}`)
    )
  );
}

/* ── 模块库 ─────────────────────────────────────────────── */

const closed = new Set(["发布"]);

function mountLib() {
  if (!libList) return;
  const groups = searchLib(S.q);
  let total = 0;
  const frag = document.createDocumentFragment();

  for (const g of groups) {
    total += g.items.length;
    const isClosed = !S.q && closed.has(g.g);
    const wrap = h("div.st-grp" + (isClosed ? ".closed" : ""));

    wrap.append(
      h(
        "div.st-grp-h",
        {
          onclick: (e) => {
            if (e.target.closest(".st-item")) return;
            wrap.classList.toggle("closed");
            if (wrap.classList.contains("closed")) closed.add(g.g);
            else closed.delete(g.g);
          },
        },
        h("span.st-tri", null, "▼"),
        g.g,
        h("span.st-cnt", null, String(g.items.length))
      )
    );

    const items = h("div.st-items");
    for (const it of g.items) {
      // 接了胶水的模块打个点：拖进来跑起来是真调接口，不是占位
      const wired = !!glueOf(it.ty);
      const el = h(
        "div.st-item",
        {
          draggable: "true",
          "data-ty": it.ty,
          title:
            it.ty +
            (it.cap ? `\n能力：${it.capLabel || it.cap}` : "") +
            (wired ? "\n已接胶水：运行时会真调它的接口" : "\n胶水未接：能连、能校验，跑起来会跳过"),
          ondragstart: (e) => {
            e.dataTransfer.setData("text/plain", it.ty);
            e.dataTransfer.effectAllowed = "copy";
          },
          ondblclick: () => addNodeAt(it.ty, centerPoint()),
        },
        h("span.st-ico", { style: { background: typeColor(it.outs[0] ? it.outs[0][1] : "any") } }, it.t.slice(0, 1)),
        h("span.st-item-nm", null, it.t),
        wired ? h("span.st-item-glue", { title: "能真跑" }) : null,
        h("span.st-item-ty", null, `${it.ins.length}→${it.outs.length}`)
      );
      items.append(el);
    }
    wrap.append(items);
    frag.append(wrap);
  }

  if (!total) {
    libList.replaceChildren(h("div.st-empty", null, "没搜到。换个词试试，比如「分类」「写文件」。"));
  } else {
    libList.replaceChildren(frag);
  }
  libCount.textContent = total + " 个";
}

/* ── 画布 ───────────────────────────────────────────────── */

function mountCanvas() {
  if (!canvasEl || canvasEl.__bound) return;
  canvasEl.__bound = true;
  const sig = { signal: ac.signal };

  canvasEl.addEventListener(
    "mousedown",
    (e) => {
      if (e.target.closest(".st-node") || e.target.closest(".st-zoom")) return;
      if (e.button !== 0) return;
      S.sel = null;
      renderInsp();
      renderNodes();
      renderEdges();
      drag = { mode: "pan", sx: e.clientX, sy: e.clientY, px: S.pan.x, py: S.pan.y };
      canvasEl.classList.add("panning");
    },
    sig
  );

  canvasEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, sig);

  canvasEl.addEventListener(
    "drop",
    (e) => {
      e.preventDefault();
      const ty = e.dataTransfer.getData("text/plain");
      if (!ty) return;
      const d = libOf(ty);
      if (!d) return;
      addNodeAt(ty, canvasPoint(e));
    },
    sig
  );

  canvasEl.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const r = canvasEl.getBoundingClientRect();
        zoomAt(e.deltaY < 0 ? 1.08 : 1 / 1.08, e.clientX - r.left, e.clientY - r.top);
      } else if (e.shiftKey) {
        e.preventDefault();
        S.pan.x -= e.deltaY;
        applyView();
      }
    },
    { passive: false, signal: ac.signal }
  );

  document.addEventListener("mousemove", onMove, sig);
  document.addEventListener("mouseup", onUp, sig);

  document.addEventListener(
    "keydown",
    (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const tag = document.activeElement && document.activeElement.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (mod && e.key.toLowerCase() === "r") {
        e.preventDefault();
        doRun();
        return;
      }
      if (mod && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "c" && !typing) {
        e.preventDefault();
        if (S.sel && S.sel.kind === "node") copyNodeJSON(S.sel.id);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && S.sel && !typing) {
        e.preventDefault();
        if (S.sel.kind === "node") delNode(S.sel.id);
        else {
          removeEdge(S.proj, S.sel.id);
          S.sel = null;
          pushHistory();
          drawAll();
        }
      }
      if (e.key === "Escape") {
        closeScrim();
        hideDrawer();
      }
    },
    sig
  );
}

function canvasPoint(e) {
  const r = canvasEl.getBoundingClientRect();
  return {
    x: (e.clientX - r.left - S.pan.x) / S.scale,
    y: (e.clientY - r.top - S.pan.y) / S.scale,
  };
}

function centerPoint() {
  const r = canvasEl.getBoundingClientRect();
  return {
    x: (r.width / 2 - S.pan.x) / S.scale,
    y: (r.height / 2 - S.pan.y) / S.scale,
  };
}

function addNodeAt(ty, pt) {
  const d = libOf(ty);
  if (!d || !S.proj) return;
  const params = {};
  for (const p of d.params || []) params[p.k] = p.v;
  const id = uid();
  S.proj.nodes.push({
    id,
    t: d.t,
    ty,
    x: Math.round(pt.x - NODE_W / 2),
    y: Math.round(pt.y - 20),
    params,
  });
  S.sel = { kind: "node", id };
  pushHistory();
  drawAll();
  hint("加了「" + d.t + "」");
}

function renderNodes() {
  if (!nodesEl || !S.proj) return;
  const frag = document.createDocumentFragment();

  for (const n of S.proj.nodes) {
    const d = libOf(n.ty) || { t: n.t, ins: [], outs: [] };
    const st = S.status[n.id];
    const cls = ["st-node"];
    if (S.sel && S.sel.kind === "node" && S.sel.id === n.id) cls.push("sel");
    if (st) cls.push(st);

    const rows = Math.max(d.ins.length, d.outs.length, 1);
    const ports = h("div.st-ports", { style: { minHeight: rows * ROW_H + "px" } });

    for (let i = 0; i < rows; i++) {
      const pin = d.ins[i];
      const pout = d.outs[i];
      const row = h("div.st-prow");
      if (pin) {
        row.append(
          h("span.st-port.in", {
            "data-n": n.id,
            "data-p": pin[0],
            "data-dir": "in",
            "data-t": pin[1],
            style: { borderColor: typeColor(pin[1]) },
            title: `${pin[0]} · ${pin[1]}（${typeHint(pin[1])}）`,
          }),
          h("span.st-lab", null, pin[0])
        );
      } else row.append(h("span.st-lab"));
      if (pout) {
        row.append(
          h("span.st-lab.out", null, pout[0]),
          h("span.st-port.out", {
            "data-n": n.id,
            "data-p": pout[0],
            "data-dir": "out",
            "data-t": pout[1],
            style: { borderColor: typeColor(pout[1]) },
            title: `${pout[0]} · ${pout[1]}（${typeHint(pout[1])}）`,
          })
        );
      }
      ports.append(row);
    }

    const el = h(
      "div." + cls.join("."),
      {
        "data-id": n.id,
        style: { transform: `translate(${n.x}px,${n.y}px)` },
        ondblclick: () => openAI(n.id),
      },
      h(
        "div.st-hd",
        null,
        h("span.st-ic", { style: { background: typeColor(d.outs[0] ? d.outs[0][1] : "any") } }, (n.t || "?").slice(0, 1)),
        h("span.st-nm", null, n.t),
        h("span.st-state")
      ),
      h("div.st-ty", null, n.ty),
      ports
    );

    el.addEventListener(
      "mousedown",
      (e) => {
        if (e.target.classList.contains("st-port")) return;
        if (e.button !== 0) return;
        e.stopPropagation();
        S.sel = { kind: "node", id: n.id };
        renderInsp();
        renderNodes();
        renderEdges();
        const m = nodeOf(S.proj, n.id);
        drag = { mode: "node", id: n.id, sx: e.clientX, sy: e.clientY, ox: m.x, oy: m.y };
        el.style.zIndex = 10;
      },
      { signal: ac.signal }
    );

    frag.append(el);
  }
  nodesEl.replaceChildren(frag);

  for (const p of $$(".st-port", nodesEl)) {
    p.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const pos = portPos(p.dataset.n, p.dataset.p, p.dataset.dir);
        drag = {
          mode: "port",
          from: { n: p.dataset.n, p: p.dataset.p, t: p.dataset.t, dir: p.dataset.dir },
          a: pos,
        };
        tempEdge = { a: pos, b: pos };
        renderEdges();
      },
      { signal: ac.signal }
    );
  }
}

/** 端口中心（world 坐标）。直接量 DOM —— 行高改过一次，公式法就错位 9px。 */
function portPos(nodeId, portName, dir) {
  const el = $(`.st-port[data-n="${nodeId}"][data-p="${portName}"][data-dir="${dir}"]`, nodesEl);
  if (!el) return null;
  const cr = canvasEl.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return {
    x: (r.left + r.width / 2 - cr.left - S.pan.x) / S.scale,
    y: (r.top + r.height / 2 - cr.top - S.pan.y) / S.scale,
  };
}

function renderEdges() {
  if (!edgesEl || !S.proj) return;
  const out = [];
  for (const e of S.proj.edges) {
    const [fn, fp] = e.from.split(".");
    const [tn, tp] = e.to.split(".");
    const a = portPos(fn, fp, "out");
    const b = portPos(tn, tp, "in");
    if (!a || !b) continue;
    const dx = Math.max(46, Math.abs(b.x - a.x) * 0.5);
    const d = `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`;
    const sel = S.sel && S.sel.kind === "edge" && S.sel.id === e.id;
    // 颜色走 inline style 而不是 stroke 属性：SVG 的呈现属性不认 var()
    const color = sel ? "var(--brass)" : e.kind === "event" ? "var(--clay)" : "var(--ink-4)";
    out.push(
      `<path d="${d}" fill="none" style="stroke:${color}" stroke-width="${sel ? 2.4 : 1.6}"` +
        `${e.kind === "event" ? ' stroke-dasharray="5 4"' : ""} opacity="${sel ? 1 : 0.9}"/>`,
      `<path class="st-hit" data-e="${e.id}" d="${d}" fill="none" stroke="transparent" stroke-width="14"/>`
    );
  }
  if (tempEdge) {
    const { a, b } = tempEdge;
    const dx = Math.max(46, Math.abs(b.x - a.x) * 0.5);
    out.push(
      `<path d="M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}" fill="none"` +
        ` style="stroke:var(--brass)" stroke-width="2" stroke-dasharray="4 3"/>`
    );
  }
  edgesEl.innerHTML = out.join("");
  for (const p of $$(".st-hit", edgesEl)) {
    p.addEventListener(
      "click",
      (ev) => {
        ev.stopPropagation();
        S.sel = { kind: "edge", id: p.dataset.e };
        drawAll();
      },
      { signal: ac.signal }
    );
  }
}

function onMove(e) {
  if (!drag) return;
  if (drag.mode === "node") {
    const n = nodeOf(S.proj, drag.id);
    if (!n) return;
    n.x = Math.round(drag.ox + (e.clientX - drag.sx) / S.scale);
    n.y = Math.round(drag.oy + (e.clientY - drag.sy) / S.scale);
    const el = $(`.st-node[data-id="${drag.id}"]`, nodesEl);
    if (el) el.style.transform = `translate(${n.x}px,${n.y}px)`;
    renderEdges();
  } else if (drag.mode === "port") {
    tempEdge.b = canvasPoint(e);
    renderEdges();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    for (const x of $$(".st-port.hot", nodesEl)) x.classList.remove("hot");
    if (el && el.classList && el.classList.contains("st-port") && el.dataset.dir !== drag.from.dir) {
      el.classList.add("hot");
    }
  } else if (drag.mode === "pan") {
    S.pan.x = drag.px + (e.clientX - drag.sx);
    S.pan.y = drag.py + (e.clientY - drag.sy);
    applyView();
  }
}

function onUp(e) {
  if (!drag) return;
  if (drag.mode === "node") {
    pushHistory();
  } else if (drag.mode === "port") {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    for (const x of $$(".st-port.hot", nodesEl)) x.classList.remove("hot");
    if (el && el.classList && el.classList.contains("st-port") && el.dataset.dir !== drag.from.dir) {
      connect(drag.from, { n: el.dataset.n, p: el.dataset.p, t: el.dataset.t, dir: el.dataset.dir });
    }
    tempEdge = null;
    renderEdges();
  } else if (drag.mode === "pan") {
    canvasEl.classList.remove("panning");
  }
  drag = null;
}

function connect(from, to) {
  const r = tryConnect(S.proj, from, to);
  if (!r.ok) {
    hint(r.error, true);
    return;
  }
  applyConnect(S.proj, r.edge, r.replaces || []);
  pushHistory();
  drawAll();
  hint(`接上了：${r.edge.from} → ${r.edge.to}`);
}

function applyView() {
  if (!worldEl) return;
  worldEl.style.transform = `translate(${S.pan.x}px,${S.pan.y}px) scale(${S.scale})`;
  if (zoomLv) zoomLv.textContent = Math.round(S.scale * 100) + "%";
}

function zoomAt(f, cx, cy) {
  const ns = Math.min(1.8, Math.max(0.42, S.scale * f));
  const r = canvasEl.getBoundingClientRect();
  const px = cx == null ? r.width / 2 : cx;
  const py = cy == null ? r.height / 2 : cy;
  S.pan.x = px - (px - S.pan.x) * (ns / S.scale);
  S.pan.y = py - (py - S.pan.y) * (ns / S.scale);
  S.scale = ns;
  applyView();
}

function fitView() {
  if (!canvasEl || !S.proj) return;
  if (!S.proj.nodes.length) {
    S.pan = { x: 0, y: 0 };
    S.scale = 1;
    applyView();
    return;
  }
  let minX = 1e9;
  let minY = 1e9;
  let maxX = -1e9;
  let maxY = -1e9;
  for (const n of S.proj.nodes) {
    const el = $(`.st-node[data-id="${n.id}"]`, nodesEl);
    const hgt = el ? el.offsetHeight : HD_H + 12 + ROW_H + 10;
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + NODE_W);
    maxY = Math.max(maxY, n.y + hgt);
  }
  minX -= 44;
  minY -= 44;
  maxX += 44;
  maxY += 44;
  const r = canvasEl.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const fit = Math.min(r.width / (maxX - minX), r.height / (maxY - minY));
  const s = Math.min(1.05, Math.max(0.42, fit));
  S.scale = s;
  S.pan = {
    x: (r.width - (maxX - minX) * s) / 2 - minX * s,
    y: (r.height - (maxY - minY) * s) / 2 - minY * s,
  };
  applyView();
}

function drawAll() {
  renderNodes();
  renderEdges();
  renderInsp();
  renderStatus();
}

/* ── 检查器 ─────────────────────────────────────────────── */

function mountInsp() {
  renderInsp();
  switchTab(S.tab);
}

function renderInsp() {
  if (!paneInsp || !S.proj) return;
  const p = paneInsp;

  if (S.sel && S.sel.kind === "node") {
    const n = nodeOf(S.proj, S.sel.id);
    if (!n) {
      S.sel = null;
      return renderInsp();
    }
    const d = libOf(n.ty) || { t: n.t, ins: [], outs: [], params: [] };
    const st = S.status[n.id];
    const stTxt = st === "run" ? "跑中" : st === "ok" ? "通过" : st === "err" ? "报错" : st === "skip" ? "跳过" : "未运行";
    const color = st === "ok" ? "var(--moss)" : st === "err" ? "var(--clay)" : st === "run" ? "var(--indigo)" : "#d8d3c7";

    p.innerHTML = `
      <div class="st-insp-h">
        <div class="st-k">节点</div>
        <div class="st-insp-nm"><span class="st-dot" style="background:${color}"></span>
          <input class="st-pname" id="stNodeName" value="${esc(n.t)}" style="font-size:13.5px;font-weight:600;max-width:190px">
        </div>
        <div class="st-ty2">${esc(n.ty)}${d.cap ? ` · 能力 ${esc(d.capLabel || d.cap)}` : ""}</div>
      </div>
      <div class="st-fields">
        ${(d.params || []).map((f) => fieldHTML(f, n.params[f.k])).join("") || '<div class="st-empty">这个节点没有参数。</div>'}
      </div>
      <div class="st-sect">
        <div class="st-k">端口</div>
        <div class="st-plist">
          ${(d.ins || [])
            .map((x) => `<div class="st-pline"><i style="border-color:${typeColor(x[1])}"></i>${esc(x[0])}<span class="st-r">in · ${x[1]}</span></div>`)
            .join("")}
          ${(d.outs || [])
            .map((x) => `<div class="st-pline"><i style="border-color:${typeColor(x[1])}"></i>${esc(x[0])}<span class="st-r">out · ${x[1]}</span></div>`)
            .join("")}
        </div>
      </div>
      <div class="st-sect">
        <div class="st-k">状态</div>
        <div class="st-pline" style="font-size:12px">${stTxt}${st === "ok" ? " · 上次通过" : ""}</div>
      </div>
      <div class="st-btns">
        <button class="st-mini" id="stStep">单步试跑</button>
        <button class="st-mini" id="stCopy">复制 JSON</button>
        <button class="st-mini danger" id="stDel">删除</button>
      </div>`;

    $("#stNodeName").onchange = (e) => {
      n.t = e.target.value.trim() || n.t;
      pushHistory();
      drawAll();
    };
    for (const el of $$(".st-fields input, .st-fields select, .st-fields textarea", p)) {
      if (!el.dataset.k) continue;
      el.onchange = () => {
        const k = el.dataset.k;
        n.params[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? +el.value : el.value;
        pushHistory();
        hint("改了 " + k);
      };
    }
    $("#stStep").onclick = () => stepNode(n.id);
    $("#stCopy").onclick = () => copyNodeJSON(n.id);
    $("#stDel").onclick = () => delNode(n.id);
    return;
  }

  if (S.sel && S.sel.kind === "edge") {
    const e = S.proj.edges.find((x) => x.id === S.sel.id);
    if (!e) {
      S.sel = null;
      return renderInsp();
    }
    p.innerHTML = `
      <div class="st-insp-h"><div class="st-k">连线</div>
        <div class="st-insp-nm">${esc(e.from)} → ${esc(e.to)}</div>
        <div class="st-ty2">kind: ${e.kind}</div></div>
      <div class="st-sect"><div class="st-k">说明</div>
        <div style="font-size:12px;color:var(--ink-3);line-height:1.6">
          ${e.kind === "event" ? "事件流：上游做完才触发下游，不传数据。" : "数据流：上游的输出原样交给下游的输入。"}
        </div></div>
      <div class="st-btns"><button class="st-mini danger" id="stDelEdge">删除这条线</button></div>`;
    $("#stDelEdge").onclick = () => {
      removeEdge(S.proj, e.id);
      S.sel = null;
      pushHistory();
      drawAll();
    };
    return;
  }

  // 没选中：工程概览
  const issues = validate(S.proj);
  const errs = errorsOf(issues);
  const entry = S.proj.nodes.find((n) => S.proj.ui.entry === n.id || (n.params && n.params.entry));
  p.innerHTML = `
    <div class="st-insp-h"><div class="st-k">工程</div>
      <div class="st-insp-nm">${esc(S.proj.name)}</div>
      <div class="st-ty2">${S.proj.spec} · 构建目标 plugin</div></div>
    <dl class="st-kv">
      <dt>节点</dt><dd>${S.proj.nodes.length}</dd>
      <dt>连线</dt><dd>${S.proj.edges.length}</dd>
      <dt>具体模块</dt><dd>${S.proj.nodes.filter((n) => (libOf(n.ty) || {}).cap).length}</dd>
      <dt>入口页</dt><dd>${entry ? esc(entry.t) : "—"}</dd>
      <dt>端口</dt><dd>${S.proj.port}</dd>
      <dt>校验</dt><dd style="color:${errs.length ? "var(--clay)" : "var(--moss)"}">${
        errs.length ? errs.length + " 个问题" : "通过"
      }</dd>
    </dl>
    <div class="st-sect"><div class="st-k">检查结果</div>
      ${
        issues.length
          ? issues
              .map(
                (c) => `<div class="st-pline" style="align-items:flex-start;margin-bottom:6px">
            <i style="border-color:${c.level === "error" ? "var(--clay)" : "var(--brass)"};margin-top:3px"></i>
            <span style="font-size:11.5px;line-height:1.5">${esc(c.msg)}</span></div>`
              )
              .join("")
          : '<div style="font-size:12px;color:var(--moss)">全部接上了，没有断点也没有死端。</div>'
      }
    </div>
    <div class="st-btns">
      <button class="st-mini" id="stFit2">看全图</button>
      <button class="st-mini" id="stFocusLib">从库加一个</button>
      <button class="st-mini" id="stGoal">写目标</button>
    </div>`;
  $("#stFit2").onclick = fitView;
  $("#stFocusLib").onclick = () => qInput && qInput.focus();
  $("#stGoal").onclick = editGoal;
}

function fieldHTML(f, val) {
  const v = val !== undefined ? val : f.v;
  if (f.t === "bool") {
    return `<div class="st-fld"><label class="st-chk"><input type="checkbox" data-k="${f.k}" ${
      v ? "checked" : ""
    }>${esc(f.l)}</label></div>`;
  }
  if (f.t === "select") {
    return `<div class="st-fld"><label>${esc(f.l)}</label>
      <select data-k="${f.k}">${(f.opts || []).map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div>`;
  }
  if (f.t === "num") {
    return `<div class="st-fld"><label>${esc(f.l)}</label><input type="number" data-k="${f.k}" value="${esc(v)}"></div>`;
  }
  return `<div class="st-fld"><label>${esc(f.l)}</label><input type="text" data-k="${f.k}" value="${esc(v)}"></div>`;
}

/* ── 日志 / 产物 ────────────────────────────────────────── */

function switchTab(name) {
  S.tab = name;
  for (const t of $$(".st-tab", root)) t.classList.toggle("on", t.dataset.tab === name);
  paneInsp.hidden = name !== "insp";
  paneLogs.hidden = name !== "logs";
  paneOut.hidden = name !== "out";
}

function log(nd, msg, kind = "ok") {
  const t = new Date();
  const tm = [t.getHours(), t.getMinutes(), t.getSeconds()].map((x) => String(x).padStart(2, "0")).join(":");
  S.logs.push({ tm, nd, msg, kind });
  if (S.logs.length > 400) S.logs.shift();
  const div = h("div.st-log." + kind, null, h("span.st-tm", null, tm), h("span.st-nd", null, nd), h("span", null, msg));
  logsEl.append(div);
  paneLogs.scrollTop = paneLogs.scrollHeight;
  logBadge.textContent = S.logs.length;
  logBadge.classList.toggle("bad", kind === "err");
}

function clearLogs() {
  S.logs = [];
  logsEl.replaceChildren();
  logBadge.textContent = "0";
  logBadge.classList.remove("bad");
}

function renderOut() {
  if (!outEl) return;
  if (!S.files.length) {
    outEl.replaceChildren(h("div.st-empty", null, "还没有产物。按 ⌘R 跑一遍，写出来的文件会在这里。"));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const f of S.files) {
    frag.append(
      h(
        "div.st-outrow",
        null,
        h("span.st-outnm", null, f.path),
        h("span.st-outsz", null, f.text.length + " 字"),
        h("button.st-mini", { onclick: () => previewFile(f) }, "看")
      )
    );
  }
  frag.append(
    h(
      "div.st-btns",
      { style: { padding: "10px 0 0" } },
      h("button.st-mini", { onclick: exportOutputs }, "导出全部（zip）")
    )
  );
  outEl.replaceChildren(frag);
}

function previewFile(f) {
  openScrim(
    h(
      "div.st-modal",
      null,
      h("div.st-modal-h", null, h("span.st-t", null, f.path), h("button.st-x", { onclick: closeScrim }, "✕")),
      h("pre.st-code", { style: { padding: "14px 16px" } }, f.text)
    )
  );
}

async function exportOutputs() {
  if (!S.files.length) return;
  const bytes = zipStore(S.files.map((f) => ({ name: f.path, data: f.text })));
  const { saveFile } = await import("../lib/bridge.js");
  const at = await saveFile(`${S.proj.id}-out.zip`, bytes);
  hint(at ? "已导出到 " + at : "导出失败", !at);
}

/* ── 运行 ───────────────────────────────────────────────── */

async function doRun() {
  if (S.running || !S.proj) return;
  const issues = validate(S.proj);
  const errs = errorsOf(issues);
  if (errs.length) {
    switchTab("logs");
    clearLogs();
    log("校验", `有 ${errs.length} 个问题，先修一下再跑`, "err");
    for (const c of errs.slice(0, 4)) log("·", c.msg, "err");
    hint("校验没过：" + errs[0].msg, true);
    return;
  }

  S.running = true;
  S.status = {};
  S.files = [];
  clearLogs();
  switchTab("logs");
  statusEls.run.innerHTML = '<span class="st-dot warn"></span>运行中…';
  runBtn.disabled = true;

  const order = topoOrder(S.proj);
  log("构建", `校验通过 · ${order.length} 个节点 · 按依赖排序`, "sys");

  try {
    const res = await runProject(S.proj, {
      order,
      onStart: (n) => {
        S.status[n.id] = "run";
        renderNodes();
        statusEls.run.innerHTML = `<span class="st-dot warn"></span>运行中 · ${esc(n.t)}`;
      },
      onDone: (n, rec) => {
        S.status[n.id] = rec.status;
        renderNodes();
      },
      onLog: ({ msg, kind, node }) => {
        log(node ? node.id : "·", msg, kind === "warn" ? "sys" : kind);
        if (kind === "ok") renderInspIfSelected();
      },
    });

    S.files = res.files;
    renderOut();
    const ok = res.trace.filter((r) => r.status === "ok").length;
    const skip = res.trace.filter((r) => r.status === "skip").length;
    statusEls.run.innerHTML = res.ok
      ? `<span class="st-dot"></span>跑完 · <b>${ok}</b> 做成${skip ? ` · ${skip} 跳过` : ""}`
      : '<span class="st-dot bad"></span>有节点报错';
    hint(res.ok ? `跑完了：${ok} 个节点，${S.files.length} 个文件` : "有节点报错，看日志", !res.ok);
    if (S.files.length) switchTab("out");
  } catch (e) {
    log("运行", String((e && e.message) || e), "err");
    hint("运行失败：" + (e && e.message), true);
  } finally {
    S.running = false;
    runBtn.disabled = false;
  }
}

function renderInspIfSelected() {
  if (S.sel) renderInsp();
}

async function stepNode(id) {
  const n = nodeOf(S.proj, id);
  if (!n) return;
  switchTab("logs");
  S.status[id] = "run";
  renderNodes();
  await wait(120);
  const res = await runProject({ ...S.proj, nodes: [n], edges: [] }, { order: [id] });
  const rec = res.trace[0];
  S.status[id] = rec ? rec.status : "skip";
  renderNodes();
  if (rec) log(n.id, rec.msg || rec.status, rec.status === "err" ? "err" : rec.status === "skip" ? "sys" : "ok");
  hint(`单步：${n.t} → ${S.status[id]}`);
}

/* ── 构建 ───────────────────────────────────────────────── */

async function doBuild() {
  if (!S.proj) return;
  const pkg = buildPackage(S.proj);
  const errs = errorsOf(pkg.issues);
  openScrim(
    h(
      "div.st-modal.wide",
      null,
      h(
        "div.st-modal-h",
        null,
        h("span.st-t", null, "构建产物"),
        h("span.st-s", null, `${pkg.id} · 端口 ${pkg.port} · ${pkg.files.length} 个文件`),
        h("button.st-x", { onclick: closeScrim }, "✕")
      ),
      h(
        "div.st-modal-b.one",
        null,
        h(
          "div",
          null,
          errs.length
            ? h("div.st-warnbox", null, `还有 ${errs.length} 个错误，装上去也是坏的：`, errs[0].msg)
            : h("div.st-okbox", null, "校验通过，这个包可以装。"),
          h(
            "div.st-filelist",
            null,
            ...pkg.files.map((f) =>
              h(
                "div.st-filerow",
                null,
                h("span.st-fn", null, f.name),
                h("span.st-fs", null, f.data.length + " B"),
                h(
                  "button.st-mini",
                  {
                    onclick: () =>
                      openScrim(
                        h(
                          "div.st-modal",
                          null,
                          h("div.st-modal-h", null, h("span.st-t", null, f.name), h("button.st-x", { onclick: closeScrim }, "✕")),
                          h("pre.st-code", { style: { padding: "14px 16px" } }, f.data)
                        )
                      ),
                  },
                  "看"
                )
              )
            )
          ),
          h(
            "p.st-note",
            null,
            "这一包是能跑的插件骨架：python 标准库起服务，ui/ 是数据浏览器。",
            h("br"),
            "节点真正干活的部分还没生成 —— 每个模块要接它的真实接口。"
          )
        )
      ),
      h(
        "div.st-modal-f",
        null,
        h("span", null, "导出后放进 _插件 目录，中台就能装。"),
        h(
          "span",
          { style: { marginLeft: "auto", display: "flex", gap: "6px" } },
          h(
            "button.st-mini",
            {
              onclick: async () => {
                const at = await exportBuild(pkg);
                hint(at ? "已导出到 " + at : "导出失败", !at);
              },
            },
            "导出 zip"
          ),
          h(
            "button.st-mini",
            {
              onclick: async () => {
                const n = await saveFiles(pkg.files);
                hint(`已导出 ${n.filter((x) => x.at).length}/${n.length} 个文件`);
              },
            },
            "逐个存文件"
          )
        )
      )
    )
  );
  log("构建", `${pkg.id} · ${pkg.files.length} 个文件 · 端口 ${pkg.port}`, errs.length ? "err" : "sys");
}

/* ── AI 通道 ────────────────────────────────────────────── */

function openAI(id) {
  const scope = id ? "node:" + id : S.sel && S.sel.kind === "node" ? "node:" + S.sel.id : "scene:main";
  const sub = subgraph(S.proj, scope, 1);
  const txt = JSON.stringify(sub, null, 2);
  const tok = estimateTokens(txt);
  const nm = scope.startsWith("node:") ? (nodeOf(S.proj, scope.slice(5)) || {}).t || scope.slice(5) : "整个场景";

  openScrim(
    h(
      "div.st-modal",
      null,
      h(
        "div.st-modal-h",
        null,
        h("span.st-t", null, "AI 通道"),
        h("span.st-s", null, scope.startsWith("node:") ? `只看「${nm}」` : "整个场景"),
        h("button.st-x", { onclick: closeScrim }, "✕")
      ),
      h(
        "div.st-modal-b",
        null,
        h(
          "div",
          null,
          h("div.st-k", { style: { marginBottom: "8px" } }, "它看到的东西（只有这一块）"),
          // 这里必须走 innerHTML：colorJSON 返回的是带 <span> 的标记，
          // 当成文本节点塞进去就会把标签原样显示出来（已踩过一次）
          h("pre.st-code", { html: colorJSON(txt) })
        ),
        h(
          "div",
          null,
          h("div.st-k", { style: { marginBottom: "8px" } }, "它要做的事，一条命令"),
          h("code.st-cmd", null, h("b", null, "studio get"), " --select ", h("span", null, scope), " --depth 1"),
          h("code.st-cmd", null, h("b", null, "studio patch"), " --file fix.json --dry"),
          h("code.st-cmd", null, h("b", null, "studio build"), " --port ", String(S.proj.port)),
          h("div.st-k", { style: { margin: "16px 0 6px" } }, "这次交互的 token"),
          h("div.st-metric", null, h("b", null, tok < 1000 ? String(tok) : (tok / 1000).toFixed(1) + "k"), h("span", null, "估算（字符 ÷ 3.5）")),
          h(
            "div.st-fine",
            null,
            "截图看界面改同样的东西要 3k–15k。",
            h("br"),
            "整份工程塞进去要 1.5k+。",
            h("br"),
            "这里只给它选中的节点和它的邻居。"
          ),
          h("div.st-aihint", null, "人这边：选中节点按 ", h("b", null, MOD + "⇧C"), " 复制它的 JSON，直接粘给 AI，不用描述。")
        )
      ),
      h(
        "div.st-modal-f",
        null,
        h("span", null, "同一份 project.json，人看画布，AI 看子树。"),
        h("span", { style: { marginLeft: "auto" } }, `MCP：studio_get · studio_patch · studio_build`)
      )
    )
  );
}

/** 给 JSON 上色。只转义 & 和 <：esc() 会把引号变成 &quot;，
    而这段是塞进 innerHTML 的，引号必须原样留着才好看。 */
function colorJSON(t) {
  return String(t)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"([^"]+)":/g, '<span class="st-cj-k">"$1"</span>:')
    .replace(/: "([^"]*)"/g, ': <span class="st-cj-s">"$1"</span>')
    .replace(/: (true|false|null|-?\d+\.?\d*)/g, ': <span class="st-cj-n">$1</span>');
}

/* ── 遮罩 ───────────────────────────────────────────────── */

let scrim = null;
function openScrim(box) {
  closeScrim();
  scrim = h("div.st-scrim", {
    onclick: (e) => {
      if (e.target === scrim) closeScrim();
    },
  });
  scrim.append(box);
  root.append(scrim);
}
function closeScrim() {
  if (scrim) {
    scrim.remove();
    scrim = null;
  }
}

/* ── 工程抽屉 ───────────────────────────────────────────── */

function toggleDrawer() {
  if (drawer.classList.contains("show")) return hideDrawer();
  const rows = Object.values(S.projects)
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
    .map((p) => {
      const errs = errorsOf(validate(p)).length;
      return h(
        "div.st-pop-i" + (p.id === S.activeId ? ".on" : ""),
        { onclick: () => switchProject(p.id) },
        h("span.st-dot" + (errs ? ".bad" : "")),
        h("span.st-pop-nm", null, p.name),
        h("span.st-r", null, `${p.nodes.length} 节点${errs ? ` · ${errs} 问题` : ""}`)
      );
    });

  drawer.replaceChildren(
    h("div.st-pop-h", null, h("span", null, "工程"), h("span", null, `${Object.keys(S.projects).length} 个`)),
    ...rows,
    h(
      "div.st-pop-acts",
      null,
      h(
        "button.st-mini",
        {
          onclick: () => {
            const p = createProject("新工程");
            S.projects[p.id] = p;
            switchProject(p.id);
          },
        },
        "新建"
      ),
      h(
        "button.st-mini",
        {
          onclick: async () => {
            try {
              const p = await pickProjectFile();
              if (S.projects[p.id]) p.id = p.id + "-" + uid("").slice(1, 4);
              S.projects[p.id] = p;
              saveLocal(p);
              switchProject(p.id);
              hint(`导入了「${p.name}」`);
            } catch (e) {
              hint("导入失败：" + ((e && e.message) || e), true);
            }
          },
        },
        "导入"
      ),
      h("button.st-mini", { onclick: exportCurrent }, "导出"),
      h("button.st-mini", { onclick: copyCurrent }, "复制一份"),
      h("button.st-mini.danger", { onclick: deleteCurrent }, "删除这份")
    ),
    h(
      "div.st-pop-f",
      null,
      "磁盘上：_工作台/studio/<id>/project.json —— 命令行改的就是这一份。"
    )
  );
  drawer.classList.add("show");
}

function hideDrawer() {
  if (drawer) drawer.classList.remove("show");
}

function switchProject(id) {
  const p = S.projects[id];
  if (!p) return;
  S.proj = p;
  S.activeId = id;
  setActive(id);
  S.sel = null;
  S.status = {};
  S.history = [snapshot()];
  S.future = [];
  clearLogs();
  hideDrawer();
  paintHeader();
  mountCanvas();
  mountInsp();
  drawAll();
  fitView();
  hint(`切到「${p.name}」`);
}

function deleteCurrent() {
  const id = S.activeId;
  const name = S.proj.name;
  if (!window.confirm(`删除「${name}」？磁盘上的 project.json 不会跟着删。`)) return;
  removeProject(id);
  delete S.projects[id];
  const next = Object.keys(S.projects)[0];
  if (next) switchProject(next);
  else {
    const p = createProject("新工程");
    S.projects[p.id] = p;
    switchProject(p.id);
  }
  hint(`删掉了「${name}」`);
}

async function exportCurrent() {
  const at = await exportProject(S.proj);
  hint(at ? "已导出到 " + at : "导出失败", !at);
}

function copyCurrent() {
  const p = duplicate(S.proj);
  S.projects[p.id] = p;
  switchProject(p.id);
  hint("复制成「" + p.name + "」");
}

/* ── 历史 / 保存 ────────────────────────────────────────── */

function snapshot() {
  const p = S.proj || {};
  return JSON.stringify({ name: p.name, goal: p.goal, port: p.port, ui: p.ui, nodes: p.nodes, edges: p.edges });
}

function pushHistory() {
  const s = snapshot();
  if (S.history[S.history.length - 1] === s) return;
  S.history.push(s);
  if (S.history.length > 80) S.history.shift();
  S.future = [];
  scheduleSave();
  flashSave();
}

function undo() {
  if (S.history.length < 2) return;
  S.future.push(S.history.pop());
  restore(S.history[S.history.length - 1]);
}

function redo() {
  if (!S.future.length) return;
  const s = S.future.pop();
  S.history.push(s);
  restore(s);
}

function restore(s) {
  const d = JSON.parse(s);
  Object.assign(S.proj, d);
  S.sel = null;
  paintHeader();
  drawAll();
  scheduleSave();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const at = await saveProject(S.proj);
    if (at) saveDot.title = "已保存到 " + at;
  }, 400);
}

function flashSave() {
  if (!saveDot) return;
  saveDot.style.background = "var(--brass)";
  clearTimeout(flashSave._t);
  flashSave._t = setTimeout(() => (saveDot.style.background = "var(--moss)"), 500);
}

/* ── 小动作 ─────────────────────────────────────────────── */

function delNode(id) {
  removeNode(S.proj, id);
  S.sel = null;
  pushHistory();
  drawAll();
}

function copyNodeJSON(id) {
  const n = nodeOf(S.proj, id);
  if (!n) return;
  const sub = subgraph(S.proj, "node:" + id, 1);
  const txt = JSON.stringify(sub, null, 2);
  navigator.clipboard?.writeText(txt).catch(() => {});
  hint(`已复制这个节点（${txt.length} 字符 ≈ ${estimateTokens(txt)} token）`);
}

function editGoal() {
  const ta = h("textarea.st-ta", { rows: 4, placeholder: "一句话说清这个软件替掉哪件事" }, S.proj.goal || "");
  openScrim(
    h(
      "div.st-modal.narrow",
      null,
      h("div.st-modal-h", null, h("span.st-t", null, "这个软件干什么"), h("button.st-x", { onclick: closeScrim }, "✕")),
      h("div", { style: { padding: "14px 16px" } }, ta),
      h(
        "div.st-modal-f",
        null,
        h(
          "button.st-mini",
          {
            onclick: () => {
              S.proj.goal = ta.value.trim();
              pushHistory();
              renderInsp();
              closeScrim();
            },
          },
          "存下"
        )
      )
    )
  );
  setTimeout(() => ta.focus(), 30);
}

function hint(msg, bad) {
  if (!hintEl) return;
  hintEl.innerHTML = (bad ? "<b>!</b> " : "") + esc(msg);
  hintEl.classList.add("show");
  clearTimeout(hint._t);
  hint._t = setTimeout(() => hintEl.classList.remove("show"), 2600);
}

function renderStatus() {
  if (!S.proj || !statusEls.nodes) return;
  const issues = validate(S.proj);
  const errs = errorsOf(issues);
  statusEls.nodes.innerHTML = `节点 <b>${S.proj.nodes.length}</b>`;
  statusEls.edges.innerHTML = `连线 <b>${S.proj.edges.length}</b>`;
  statusEls.check.innerHTML = errs.length
    ? `校验 <b class="bad">${errs.length} 个问题</b>`
    : `校验 <b class="ok">通过</b>`;
  statusEls.port.innerHTML = `端口 <b>${S.proj.port}</b>`;
  if (metaSub) {
    metaSub.innerHTML =
      `${S.proj.nodes.length} 节点 · ${S.proj.edges.length} 连线 · ` +
      (errs.length ? `<span class="bad">${errs.length} 个问题</span>` : '<span class="ok">校验通过</span>');
  }
  if (nameInput && nameInput !== document.activeElement) nameInput.value = S.proj.name;
}

export { S as studioState };
