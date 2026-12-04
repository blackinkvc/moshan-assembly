// main.js —— 应用外壳：顶栏、侧栏、路由、命令面板、快捷键、原生菜单。
// 壳只搭一次，之后只换 .view 里的内容。

import { h, MOD } from "./lib/dom.js";
import { icon } from "./icons.js";
import { btn, toast, modal, kv, pagehd, emptyState, clearToast } from "./components.js";
import { S, hydrate, set, subscribe, toggleTheme, applyTheme } from "./store.js";
import { register, start, go, parse, current, mountFor } from "./router.js";
import { isTauri, onMenu, appInfo, revealDataDir } from "./lib/bridge.js";
import { repoPill } from "./repo.js";
import { saveDraft } from "./lib/draft.js";
import { openExportMd } from "./lib/exportMd.js";
import { SCENES, SCAT } from "../data/catalog.js";

import { viewHome, mountHomeNav } from "./views/home.js";
import { viewScenes, mountScenesNav } from "./views/scenes.js";
import { viewStyle } from "./views/style.js";
import { viewPacks } from "./views/packs.js";
import { viewPlans } from "./views/plans.js";
import { viewWire } from "./views/wire.js";
import { viewConfirm } from "./views/confirm.js";
import { viewBuild } from "./views/build.js";
import { viewDone } from "./views/done.js";
import { viewNeed } from "./views/need.js";
import { viewDrafts, mountDraftsNav } from "./views/drafts.js";
import { viewTrial } from "./views/trial.js";
import { viewPack } from "./views/pack.js";
import { viewWip } from "./views/wip.js";
import { viewMaker, mountMakerNav } from "./views/maker.js";
import { viewRefine } from "./views/refine.js";
import { viewPlugins, mountPluginsNav } from "./views/plugins.js";
import { viewToolbox, mountToolboxNav } from "./views/toolbox.js";
import { flowView, mountFlowNav } from "./views/flow.js";
import { viewStudio } from "./views/studio.js";

// 侧栏分三组，按「这是什么」而不是按功能多寡排：
//   装配台      —— 总览，不属于任何一条流程；
//   装配        —— 一条从场景开始的流水线，加上中途存下的草稿；
//   资源        —— 手头已经有的模块，独立于这一次装配（所以不排在步骤里，
//                  否则会让人以为必须先走一遍）。
//                  两栏各管一头：顷刻炼化是**别人的项目**拆开炼化（页面由 refine
//                  在 8790 上提供），模块制作是**自己的模块** —— 本机装着的、
//                  以及仓库里还没装的。
const NAV = [
  { id: "home", nm: "装配台", ico: "shell" },
  // 工作室排在最前、不归任何一组：它不是「装配流程的一步」，
  // 而是另一个入口 —— 装配台是把现成的软件装起来，工作室是从零做软件。
  { id: "studio", nm: "工作室", ico: "spark" },
  { grp: "装配", id: "scenes", nm: "场景", ico: "layers" },
  { grp: "装配", id: "drafts", nm: "草稿箱", ico: "clock" },
  { grp: "资源", id: "refine", nm: "顷刻炼化", ico: "spark" },
  { grp: "资源", id: "maker", nm: "模块制作", ico: "box" },
];

// 排在「最近」之后的一组：工作台是日常入口 —— 装着的东西拿来就用，
// 不参与装配流程，也不是「手头有的模块」那种原料。名字跟顶上那个「装配台」是一对：
// 上面是「把东西装出来」，下面这个是把装出来的东西用起来。
const TAIL = [{ grp: "工作台", id: "toolbox", nm: "工作台", ico: "tool" }];

const CRUMB = {
  home: "装配台",
  studio: "工作室",
  scenes: "场景",
  drafts: "草稿箱",
  need: "一句话需求",
  style: "形态与规格",
  packs: "选择功能包",
  plans: "选择实现方案",
  wire: "连线与自检",
  confirm: "确认清单",
  build: "组装台",
  done: "交付",
  trial: "试用",
  pack: "打包",
  maker: "模块制作",
  refine: "顷刻炼化",
  plugins: "插件",
  toolbox: "工作台",
};

let viewEl, crumbEl, navEl, themeBtn;

/* ══ 外壳 ══════════════════════════════════════════════════ */

function buildShell(root) {
  crumbEl = h("nav.crumb", { "aria-label": "位置" });
  navEl = h("nav.scroll", { "aria-label": "主导航" });

  themeBtn = h(
    "button.iconbtn",
    { onclick: () => cycleTheme(), "aria-label": "切换外观" },
    icon("theme", { size: 15 })
  );

  const cmdBtn = h(
    "button.cmdk",
    { onclick: () => openCmdk(), "aria-label": `搜索与跳转（${MOD}K）` },
    icon("search", { size: 13 }),
    h("span", null, "搜索或跳转"),
    h("kbd", null, MOD + "K")
  );

  const topbar = h(
    "header.topbar.drag",
    null,
    h("div.brand", null, h("span.mark", null, "墨山"), h("span.sub", null, "装配台")),
    crumbEl,
    h(
      "div.right.no-drag",
      null,
      repoPill(),
      cmdBtn,
      themeBtn,
      h(
        "button.iconbtn",
        {
          onclick: () => set({ sidebar: !S.sidebar }),
          "aria-label": "收起侧栏",
          "data-tip": "收起侧栏",
        },
        icon("sidebar", { size: 15 })
      )
    )
  );

  viewEl = h("div.view.scroll", { id: "view", tabindex: "-1" });

  root.appendChild(
    h(
      "div.app",
      { id: "shell", "data-sidebar": S.sidebar ? "on" : "off" },
      topbar,
      h("aside.sidebar", null, navEl, sidebarFooter()),
      h("main.main", null, viewEl)
    )
  );
}

function sidebarFooter() {
  /* 页脚压成一行：原先「怎么用 / 偏好设置 / 版本」竖着占了 99px，
     而侧栏放不下的正是下面那棵树。三个东西都不常用，并成一行够用。 */
  return h(
    "div.sidebar-ft",
    null,
    h(
      "button.sb-ft-b",
      { onclick: () => openHelp(), title: "怎么用（快捷键、动线）" },
      icon("help", { size: 13 }),
      h("span", null, "怎么用")
    ),
    h(
      "button.sb-ft-b",
      { onclick: () => openPrefs(), title: "偏好设置" },
      icon("gear", { size: 13 }),
      h("span", null, "偏好")
    ),
    h(
      "div.ver",
      { title: isTauri ? "桌面版" : "浏览器预览" },
      h("span.mono", null, S.info ? "v" + S.info.version : "")
    )
  );
}

/* 侧栏这一列只在「条目真的变了」的时候重建。
   以前每次 renderNav 都 replaceChildren：换页一次、数据回来一次（notify 也接在这儿），
   等于把整列拔掉重插 —— 树的滚动位置、悬停高亮一起丢，点起来像左边在抖。
   现在换页只做两件事：改哪一颗亮着、把槽位里的树换掉。 */
let navSig = "";        // 上一次画的条目签名；一样就只更新高亮
let navSlot = null;     // 常驻的树槽位（不随每次重画换新元素）

function renderNav() {
  const cur = parse().name;
  const nodes = [];

  const items = (list) => {
    let grp = null;
    for (const it of list) {
      if (it.grp && it.grp !== grp) {
        grp = it.grp;
        nodes.push(h("div.nav-label", null, grp));
      }
      nodes.push(
        h(
          "button.nav-item",
          {
            "data-nav-id": it.id,
            "aria-current": cur === it.id ? "page" : null,
            onclick: () => go(it.id),
          },
          icon(it.ico, { size: 15 }),
          h("span", null, it.nm),
          it.id === "drafts" && S.drafts.length ? h("span.cnt", null, String(S.drafts.length)) : null
        )
      );
    }
  };

  items(NAV);

  // 刚选的场景留在侧栏里：中途去查东西，回来不用重挑
  const rec = S.hub && S.hub.scene ? SCENES.find((s) => s.id === S.hub.scene) : null;
  if (rec) {
    nodes.push(
      h("div.nav-label", null, "最近"),
      h(
        "button.nav-item",
        { "data-nav-id": "style", onclick: () => go("style", rec.id), "aria-current": cur === "style" ? "page" : null },
        icon(rec.art, { size: 15 }),
        h("span.ellipsis", null, rec.nm)
      )
    );
  }

  items(TAIL);

  /* 有自己那一列的页（工作台、模块制作、装配的每一步），把树挂到导航下面：
     侧栏里有它的入口，接着就是它的内容，中间那块留给工作区。
     槽位自己不画东西，页面那边画完交过来；槽位是常驻的，换页只换里面的树。 */
  const mount = mountFor(cur);
  const sig = [
    NAV.map((x) => x.id).join(","),
    rec ? rec.id : "",
    TAIL.map((x) => x.id).join(","),
    S.drafts.length,
    mount ? "1" : "0",
  ].join("|");

  if (sig !== navSig || !navSlot) {
    navSig = sig;
    navSlot = mount ? h("div.nav-slot") : null;
    if (navSlot) nodes.push(navSlot);
    navEl.classList.toggle("nav--fill", !!mount);
    navEl.replaceChildren(...nodes);
  } else {
    navEl.classList.toggle("nav--fill", !!mount);
  }

  /* 「整列让给列表」是树那边的状态，但页面换了人就得收回来 ——
     否则换到没有树的一页，导航还是藏着的，整条侧栏空成一根。
     有树的页会由 nav-list 自己按记着的状态再挂上去。 */
  if (!mount) navEl.closest(".sidebar")?.removeAttribute("data-solo");

  // 高亮只动这一处：不重建节点，悬停态和滚动位置都还在
  for (const b of navEl.querySelectorAll("button.nav-item[data-nav-id]")) {
    if (b.dataset.navId === cur) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }

  if (mount) mount(navSlot);
}

/* 侧栏是「装配台 / 装配 / 资源」三组，面包屑得跟它说同一件事：
   顶层页面（装配台、场景、模块制作、草稿箱）只写自己，不再挂一个「装配台 ›」；
   只有从场景展开的那条八步流水线，才写成「装配 › 当前步」。 */
const TOP_LEVEL = new Set(["home", "studio", "scenes", "maker", "drafts", "refine", "plugins", "toolbox"]);

function renderCrumb() {
  const { name, param } = parse();
  const sc = param ? SCENES.find((s) => s.id === param) : null;
  const here = CRUMB[name] || name;
  if (name === "home") {
    // 品牌旁边再写一次「装配台」就是废话，首页直接留空
    crumbEl.replaceChildren();
    return;
  }
  if (TOP_LEVEL.has(name)) {
    crumbEl.replaceChildren(h("b", null, here));
    return;
  }
  crumbEl.replaceChildren(
    h("span", null, "装配"),
    h("span.sep", null, "›"),
    h("b", null, sc ? `${here} · ${sc.nm}` : here)
  );
}

function cycleTheme() {
  const t = toggleTheme();
  toast(t === "system" ? "外观跟随系统" : t === "light" ? "外观：浅色" : "外观：深色", 1400);
}

/* ══ 命令面板 ══════════════════════════════════════════════ */

function commands() {
  const list = [
    { grp: "页面", nm: "装配台", ico: "shell", run: () => go("home") },
    { grp: "页面", nm: "工作室", ico: "spark", run: () => go("studio") },
    { grp: "页面", nm: "场景", ico: "layers", run: () => go("scenes") },
    { grp: "页面", nm: "顷刻炼化", ico: "spark", run: () => go("refine") },
    { grp: "页面", nm: "模块制作", ico: "box", run: () => go("maker") },
    { grp: "页面", nm: "工作台", ico: "tool", run: () => go("toolbox") },
    { grp: "页面", nm: "草稿箱", ico: "clock", run: () => go("drafts") },
    { grp: "动作", nm: "切换深浅色", ico: "theme", run: cycleTheme },
    { grp: "动作", nm: "收起 / 展开侧栏", ico: "sidebar", run: () => set({ sidebar: !S.sidebar }) },
    { grp: "动作", nm: "偏好设置", ico: "gear", run: openPrefs },
  ];
  for (const sc of SCENES) {
    list.push({
      grp: SCAT.find((g) => g.ids.includes(sc.id))?.nm || "场景",
      nm: sc.nm,
      ico: sc.art,
      run: () => go("style", sc.id),
    });
  }
  return list;
}

function openCmdk() {
  let sel = 0;
  let items = [];

  const input = h("input.cmdk-input", {
    placeholder: "搜场景、页面或动作…",
    autofocus: true,
    "aria-label": "搜索",
  });
  const list = h("div.cmdk-list", { role: "listbox" });

  const m = modal({ body: h("div", null, input, list) });
  m.box.classList.add("cmdk-modal");

  function paint() {
    const q = input.value.trim().toLowerCase();
    items = commands().filter((c) => !q || c.nm.toLowerCase().includes(q) || c.grp.toLowerCase().includes(q));
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.replaceChildren(
      ...(items.length
        ? items.map((c, i) =>
            h(
              "button.cmdk-item",
              {
                role: "option",
                "aria-selected": String(i === sel),
                onclick: () => {
                  m.close();
                  c.run();
                },
                onmousemove: () => {
                  if (sel !== i) {
                    sel = i;
                    paint();
                  }
                },
              },
              icon(c.ico, { size: 15 }),
              h("span", null, c.nm),
              h("span.grp", null, c.grp)
            )
          )
        : [h("div.cmdk-empty", null, "没有匹配项，可尝试「场景」「外观」「草稿」。")])
    );
  }

  input.addEventListener("input", () => {
    sel = 0;
    paint();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      sel = Math.min(sel + 1, items.length - 1);
      paint();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      sel = Math.max(sel - 1, 0);
      paint();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const c = items[sel];
      if (c) {
        m.close();
        c.run();
      }
    }
  });

  paint();
}

/* ══ 帮助与偏好 ════════════════════════════════════════════ */

function openHelp() {
  const row = (k, v) => h("div.row.gap-3", { style: { padding: "5px 0" } }, h("kbd", null, k), h("span.t-13.dim", null, v));
  modal({
    title: "使用说明",
    body: h(
      "div.col.gap-3",
      null,
      h(
        "p.prose.t-13",
        null,
        "共八步：选择场景 → 形态与规格 → 选择功能包 → 选择实现方案 → 连线与自检 → 确认清单 → 组装 → 交付。每步只需做一个决定，可随时退回上一步。"
      ),
      h("div.sep-h"),
      h("div.t-12.faint.wide", null, "键盘"),
      row(MOD + "K", "搜索场景、跳转、切换外观"),
      row(MOD + "1", "返回装配台"),
      row(MOD + "N", "新建装配"),
      row(MOD + "S", "保存草稿"),
      row(MOD + "⇧ L", "切换深浅色"),
      row(MOD + "⇧ S", "收起侧栏"),
      h("p.t-12.faint", null, "菜单栏中的「文件 / 视图」与本页快捷键对应同一组动作。")
    ),
    footer: btn("关闭", { kind: "primary", onclick: () => document.querySelector(".modal-scrim")?.remove() }),
  });
}

async function openPrefs() {
  const info = S.info || (await appInfo());
  const themeRow = h(
    "div.row.gap-2",
    null,
    ["system", "light", "dark"].map((t) =>
      h(
        "button.chip",
        {
          "aria-pressed": String(S.theme === t),
          onclick: (e) => {
            set({ theme: t });
            applyTheme();
            e.currentTarget.parentElement.querySelectorAll(".chip").forEach((c) => c.setAttribute("aria-pressed", "false"));
            e.currentTarget.setAttribute("aria-pressed", "true");
          },
        },
        t === "system" ? "跟随系统" : t === "light" ? "浅色" : "深色"
      )
    )
  );

  modal({
    title: "偏好设置",
    body: h(
      "div.col.gap-4",
      null,
      h("div.col.gap-2", null, h("div.t-12.faint.wide", null, "外观"), themeRow),
      h("div.sep-h"),
      h(
        "div.col.gap-2",
        null,
        kv("版本", info.version),
        kv("运行", isTauri ? "Tauri 桌面壳" : "浏览器"),
        kv("数据目录", h("span.mono.t-12", null, info.data_dir || "—")),
        h(
          "div.row.gap-2",
          { style: { marginTop: "4px" } },
          btn("在访达中显示", {
            size: "sm",
            onclick: async () => {
              const p = await revealDataDir();
              toast(p ? "已打开数据目录" : "浏览器预览下没有本地目录", 1800);
            },
          })
        )
      )
    ),
  });
}

/* ══ 菜单与快捷键 ══════════════════════════════════════════ */

function wireMenu() {
  onMenu((id) => {
    switch (id) {
      case "new":
        go("scenes");
        break;
      case "open":
        go("drafts");
        break;
      case "save":
        saveDraft(S.hub, current());
        break;
      case "export":
        // 没有装配时导出没有意义，直接说清楚
        if (S.hub && S.hub.mods && S.hub.mods.length) openExportMd(S.hub);
        else toast("还没有可导出的装配", 1600);
        break;
      case "prefs":
        openPrefs();
        break;
      case "toggle-theme":
        cycleTheme();
        break;
      case "toggle-sidebar":
        set({ sidebar: !S.sidebar });
        break;
      case "welcome":
        go("home");
        break;
      case "help":
        openHelp();
        break;
      case "reveal":
        revealDataDir().then((p) => toast(p ? "已打开数据目录" : "浏览器预览下没有本地目录", 1600));
        break;
      case "reload":
        location.reload();
        break;
      default:
        break;
    }
  });

  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCmdk();
      return;
    }
    /* ⌘S：浏览器里这个键是「保存网页」，要拦下来；Tauri 里菜单的保存也走同一条路 */
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (S.hub && S.hub.mods && S.hub.mods.length) saveDraft(S.hub, current());
    }
  });
}

/* ══ 启动 ══════════════════════════════════════════════════ */

async function boot() {
  if (isTauri) document.documentElement.classList.add("is-tauri");
  await hydrate();
  S.info = await appInfo();

  const root = document.getElementById("app");
  buildShell(root);

  register("home", viewHome, mountHomeNav);
  register("studio", viewStudio);
  register("scenes", viewScenes, mountScenesNav);
  /* 装配这条线：每一步都是「左树 / 中签 / 右说明 / 底进度」同一个壳，
     树是同一棵（views/flow-rail.js），切步就是切签。 */
  register("need", flowView("need", viewNeed), mountFlowNav);
  register("style", flowView("style", viewStyle), mountFlowNav);
  register("packs", flowView("packs", viewPacks), mountFlowNav);
  register("plans", flowView("plans", viewPlans), mountFlowNav);
  register("wire", flowView("wire", viewWire), mountFlowNav);
  register("confirm", flowView("confirm", viewConfirm), mountFlowNav);
  register("build", flowView("build", viewBuild), mountFlowNav);
  register("done", flowView("done", viewDone), mountFlowNav);
  register("trial", flowView("trial", viewTrial), mountFlowNav);
  register("pack", flowView("pack", viewPack), mountFlowNav);
  register("drafts", viewDrafts, mountDraftsNav);
  register("maker", viewMaker, mountMakerNav);
  register("refine", viewRefine);
  // 「插件」那一页已经不挂在导航上了：别人的项目归「顷刻炼化」，
  // 自己的仓库归「模块制作 → 仓库」。hash 里还留着 #/plugins 的老链接能开，
  // 只是没有入口 —— 该退休的是入口，不是那份代码。
  register("plugins", viewPlugins, mountPluginsNav);
  register("toolbox", viewToolbox, mountToolboxNav);
  start(viewEl, viewWip);

  // 侧栏折叠要重画外壳的 grid 标记
  subscribe(() => {
    const shell = document.getElementById("shell");
    if (shell) shell.dataset.sidebar = S.sidebar ? "on" : "off";
  });

  document.addEventListener("route:change", () => {
    // 上一页的提示不该跟着走到下一页
    clearToast();
    renderNav();
    renderCrumb();
  });
  renderNav();
  renderCrumb();

  wireMenu();
}

boot();
