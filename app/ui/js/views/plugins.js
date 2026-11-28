// views/plugins.js —— 插件页：仓库里有什么、在这里跑一遍、装进中台。
//
// 这一页的每个动作都只调 `tools/pluginctl.py`（经 Rust 壳转一手），不自己拼命令。
// 命令行、这个页面、中台装完之后跑的，是同一个 run.py —— 三处只有一份实现，
// 所以「装配台能跑、中台跑不了」这件事没有发生的机会。
//
// 布局跟工作台同一套工作区（views/bench.js）：左边按分类分树，中间一条一条开签
// （跑起来就是它自己的界面，点得动），右边是清单信息，底边是运行状态。
// 浏览器预览（没有 Tauri）时退回 `data/plugins.js` 那份静态索引：能看到有什么，
// 但按钮按不了，提示写清楚原因，不做假动作。

import CAT from "../../data/plugins.js";
import { h } from "../lib/dom.js";
import { pagehd, btn, badge, toast, emptyState, modal, dot } from "../components.js";
import { icon } from "../icons.js";
import {
  isTauri, pluginList, pluginRun, pluginStop, pluginInstall, pluginIndex, pluginNew, openUrl,
} from "../lib/bridge.js";
import { createBench } from "./bench.js";
import { createRail } from "./rail.js";

const CATS = [
  ["workbench", "工作台"], ["collect", "收集"], ["read", "阅读"], ["media", "影音"],
  ["create", "创作"], ["dev", "开发"], ["life", "生活"], ["sys", "系统"],
];
const catName = (id) => (CATS.find((c) => c[0] === id) || [])[1] || id || "未分类";

let hookRail = null;
export function mountPluginsNav(slot, inline) {
  if (hookRail) hookRail(slot, inline);
}

export function viewPlugins() {
  let DATA = null;

  const rail = createRail({
    key: "plugins",
    groups: () =>
      CATS.map(([id, nm]) => ({
        id,
        nm,
        items: ((DATA && DATA.plugins) || []).filter((p) => (p.category || "sys") === id),
      })),
    row: (p) => ({
      id: p.id,
      name: p.name || p.id,
      icon: "plug",
      sub: p.summary || `v${p.version || "?"} · 端口 ${p.port || "—"}`,
      live: !!p.dev,
    }),
    onPick: (p) => openPlug(p.id),
    empty: "仓库里还没有插件",
    onPlace: (inline) => bodyEl?.classList.toggle("tbx-body--3", inline),
  });
  // 侧栏收起时树要回到页面里那一列（跟工作台同一套规矩）
  hookRail = (slot, inline) => rail.mount(slot, inline || inlineSlot);

  const bench = createBench({
    key: "plugins",
    empty: { iconName: "plug", title: "挑一个插件", desc: "左边按分类排好了，点一条就在这儿开一张签。" },
    onActivate: (t) => {
      const id = String(t.key).replace(/^plug:/, "");
      rail.select(id);
      paintInfo(id);
      paintStatus(id);
    },
  });

  const inlineSlot = h("div.tbx-inline-slot");
  const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);
  bench.place(bodyEl);

  const all = () => (DATA && DATA.plugins) || [];
  const find = (id) => all().find((p) => p.id === id) || null;

  /* ── 中：这一条本身 ───────────────────────────────────── */

  /** 跑起来的那个地址：临时起的 dev 服务自己的端口。 */
  const liveUrl = (p) => (p && p.dev && p.dev.url) || "";

  function frame(p) {
    return h("iframe.tbx-frame", {
      title: p.name || p.id,
      src: liveUrl(p),
      sandbox: "allow-scripts allow-forms allow-popups allow-downloads allow-same-origin",
      referrerpolicy: "no-referrer",
    });
  }

  function idlePane(p) {
    return h(
      "div.tbx-void",
      null,
      h("div.tbx-void-hd", null, icon("plug", { size: 26 })),
      h("h3", null, p.name || p.id),
      h("p", null, liveUrl(p) ? "它跑着，但没有能嵌进来的地址。" : "它现在没在跑 —— 起一份就能在中间直接点。"),
      h(
        "p.faint.t-12",
        null,
        `v${p.version || "?"} · 端口 ${p.port || "—"} · ${Math.max(1, Math.round((p.size || 0) / 1024))} KB`,
        p.data_default ? ` · 数据在 ${p.data_default}` : ""
      ),
      h(
        "div.row.gap-2",
        null,
        !liveUrl(p)
          ? btn("运行测试", {
              kind: "primary",
              size: "sm",
              iconName: "rocket",
              disabled: !isTauri,
              tip: isTauri ? "临时端口起一份，数据在插件自己的 .dev 下，不碰中台那份" : "桌面版才能起",
              onclick: (e) => act(e.currentTarget, p.id, "run"),
            })
          : null,
        btn("装进中台", {
          size: "sm",
          kind: liveUrl(p) ? "primary" : "ghost",
          iconName: "plug",
          disabled: !isTauri,
          onclick: (e) => act(e.currentTarget, p.id, "install"),
        }),
        liveUrl(p) ? btn("在新窗口打开", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(liveUrl(p)) }) : null
      )
    );
  }

  /** 一张签的规格：跑着的就嵌它自己，没跑就说明 + 起一份。 */
  function specOf(p) {
    return {
      key: "plug:" + p.id,
      title: p.name || p.id,
      live: !!p.dev,
      url: liveUrl(p),
      render: () => (liveUrl(p) ? frame(p) : idlePane(p)),
      onReload: () => {
        const t = bench.active();
        const f = t && t.pane && t.pane.querySelector(".tbx-frame");
        if (f) f.src = liveUrl(p);
        else load(true);
      },
    };
  }

  function openPlug(id) {
    const p = find(id);
    if (!p) return;
    bench.open(specOf(p));
  }

  /** 数据变了之后把还开着的那几张签按新数据重画（起停之后必须做，否则还是旧画面）。 */
  function syncTabs() {
    for (const t of bench.list()) {
      const id = String(t.key).replace(/^plug:/, "");
      const p = find(id);
      if (!p) continue;
      const wasFrame = !!(t.pane && t.pane.querySelector(".tbx-frame"));
      const nowFrame = !!liveUrl(p);
      bench.retitle((x) => (x.key === t.key ? { title: p.name || p.id, live: !!p.dev, spec: specOf(p) } : null));
      if (wasFrame !== nowFrame) bench.refresh(t.key);
    }
  }

  /* ── 右：清单信息 ─────────────────────────────────────── */

  function info(p) {
    const row = (k, v, click) =>
      h(
        "div.tbx-kv",
        null,
        h("span.k", null, k),
        click ? h("button.v.link", { type: "button", title: String(v), onclick: click }, String(v)) : v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—")
      );
    const run = p.dev || null;
    return h(
      "div.tbx-info-in",
      null,
      h(
        "div.tbx-info-hd",
        null,
        h("h2", null, p.name || p.id),
        h("div.row.gap-2", null, badge("v" + (p.version || "?"), "plain"), run ? badge("运行中 · " + run.port, "moss") : badge("没在跑", "plain"))
      ),
      p.summary ? h("p.tbx-lead", null, p.summary) : null,
      h(
        "div.tbx-sec",
        null,
        h("div.tbx-sec-t", null, "清单"),
        h(
          "div.tbx-src",
          null,
          row("分类", catName(p.category)),
          row("端口", p.port),
          row("体积", Math.max(1, Math.round((p.size || 0) / 1024)) + " KB"),
          row("数据", p.data_default || "插件自己的目录"),
          run ? row("临时地址", run.url, () => openUrl(run.url)) : null
        )
      ),
      h(
        "div.row.gap-2",
        { style: { flexWrap: "wrap" } },
        run
          ? btn("打开", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(run.url) })
          : btn("运行测试", { size: "sm", kind: "ghost", iconName: "rocket", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "run") }),
        run
          ? btn("停止", { size: "sm", kind: "ghost", iconName: "x", onclick: (e) => act(e.currentTarget, p.id, "stop") })
          : null,
        btn("装进中台", { size: "sm", kind: "primary", iconName: "plug", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "install") })
      ),
      DATA && DATA.note ? h("p.t-12.faint", null, DATA.note) : null
    );
  }

  function paintInfo(id) {
    const p = find(id);
    bench.setInfo(p ? info(p) : h("div.tbx-none", null, "选一条，这里是它的清单。"));
  }

  /* ── 底：一条状态栏 ───────────────────────────────────── */

  function paintStatus(id) {
    const p = find(id);
    if (!p) {
      bench.setStatus([h("span", null, "没有打开的签"), h("span.faint", null, "左边点一条")]);
      return;
    }
    const run = p.dev || null;
    bench.setStatus([
      dot(run ? "moss" : "", !!run),
      h("span", null, run ? "运行中" : "没在跑"),
      run ? h("span.mono", null, ":" + run.port) : p.port ? h("span.mono", null, ":" + p.port) : null,
      h("span.faint", null, run ? "可以直接在上面点" : "起一份就能在中间点"),
      h("span.mono.tbx-status-url", { title: run ? run.url : "plugins/" }, run ? run.url : "插件仓库 · plugins/"),
    ]);
  }

  /* ── 动作 ─────────────────────────────────────────────── */

  /** 三个动作共用：按下去就禁用，回来再放开；失败说人话。 */
  async function act(el, id, kind) {
    if (el && el.disabled) return;
    const old = el ? el.textContent : "";
    if (el) {
      el.disabled = true;
      el.textContent = kind === "run" ? "起着…" : kind === "stop" ? "停着…" : "装着…";
    }
    try {
      if (kind === "run") {
        const r = await pluginRun(id);
        toast(`已起 · ${r.url || ""}`, 2200);
      } else if (kind === "stop") {
        await pluginStop(id);
        toast("已停", 1400);
      } else {
        const r = await pluginInstall(id);
        if (!r || r.ok === false) throw new Error((r && r.error) || "装不上");
        const nm = (r.plugin && (r.plugin.name || r.plugin.id)) || id;
        toast(`中台已装 ${nm}`, 2200);
      }
      await load(true);
    } catch (e) {
      const msg = String((e && e.message) || e);
      toast(msg.slice(0, 140), 4000);
      if (el) {
        el.disabled = false;
        el.textContent = old;
      }
    }
  }

  /* ── 取数 ─────────────────────────────────────────────── */

  const idxBtn = btn("重生成索引", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "改了 plugin.json 或打了新包之后点；只写仓库文件，不推不装",
  });
  idxBtn.onclick = async () => {
    if (idxBtn.disabled) return;
    idxBtn.disabled = true;
    try {
      const r = await pluginIndex();
      if (!r || r.ok === false) throw new Error((r && r.error) || "失败");
      toast("索引已重生成", 1600);
      await load(true);
    } catch (e) {
      toast(String((e && e.message) || e).slice(0, 140), 3600);
    } finally {
      idxBtn.disabled = false;
    }
  };

  const addBtn = btn("新建插件", {
    kind: "ghost",
    size: "sm",
    iconName: "box",
    tip: "从模板复制一份到 plugins/<分类>/，端口自动挑",
    onclick: () => openNew(),
  });

  async function load(force) {
    if (DATA && !force) return;
    if (!isTauri) {
      DATA = { ...CAT, note: "浏览器预览：只有索引，不能起停" };
      rail.repaint();
      syncTabs();
      if (bench.active()) paintInfo(bench.active().key.slice(5));
      if (!bench.active() && all()[0]) openPlug(all()[0].id);
      return;
    }
    try {
      DATA = await pluginList();
      rail.repaint();
      syncTabs();
      if (bench.active()) paintInfo(bench.active().key.slice(5));
      if (bench.active()) paintStatus(bench.active().key.slice(5));
      // 这一页的中间本来就是「某一条插件」，开一条比空着一块更说明问题
      if (!bench.active() && all()[0]) openPlug(all()[0].id);
    } catch (e) {
      bench.setInfo(
        emptyState({
          iconName: "box",
          title: "读不到插件索引",
          desc: String((e && e.message) || e),
          action: btn("重试", { kind: "ghost", size: "sm", onclick: () => load(true) }),
        })
      );
    }
  }

  function openNew() {
    const idIn = h("input.field", { placeholder: "小写字母开头，如 moondesk", autofocus: true });
    const nmIn = h("input.field", { placeholder: "给人看的名字" });
    const sel = h("select.field", null, ...CATS.map(([v, t]) => h("option", { value: v }, t)));
    const errEl = h("div.plug-formerr");
    let busy = false;

    const m = modal({
      title: "新建插件",
      body: h(
        "div.plug-form",
        null,
        h("label", null, h("span", null, "id"), idIn),
        h("label", null, h("span", null, "名字"), nmIn),
        h("label", null, h("span", null, "分类"), sel),
        errEl
      ),
      footer: [
        btn("取消", { kind: "ghost", onclick: () => m.close() }),
        btn("创建", {
          kind: "primary",
          onclick: async (e) => {
            if (busy) return;
            const id = idIn.value.trim();
            const nm = nmIn.value.trim() || id;
            if (!/^[a-z][a-z0-9_-]{0,31}$/.test(id)) {
              errEl.textContent = "id 只能小写字母开头，含小写字母、数字、_ 和 -";
              return;
            }
            busy = true;
            e.currentTarget.disabled = true;
            try {
              const r = await pluginNew(id, nm, sel.value);
              if (!r || r.ok === false) throw new Error((r && r.error) || "建不了");
              m.close();
              toast(`已建 ${id}`, 1800);
              await load(true);
              openPlug(id);
            } catch (err) {
              errEl.textContent = String((err && err.message) || err);
              e.currentTarget.disabled = false;
              busy = false;
            }
          },
        }),
      ],
    });
  }

  load(false);

  // 一进来不预开签 —— 预开等于替人决定看什么；上一回开着的那张接回来
  const back = bench.active();
  if (back) bench.activate(back.key);

  return h(
    "div.wrap.tbx.plugins",
    null,
    pagehd({
      title: "插件",
      lead: "插件的源住在 plugins/ 下。这里跑的是源码，装进中台的是同一份清单打出来的包。左边按分类找，中间就是它自己。",
      aside: h("div.row.gap-2", null, idxBtn, addBtn),
    }),
    bodyEl,
    bench.statusEl
  );
}
