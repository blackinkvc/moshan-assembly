// views/plugins.js —— 插件页：仓库里有什么、装到本机跑一遍、装进中台。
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
  isTauri, pluginList, pluginRun, pluginStop, pluginInstall, pluginInstallSelf, pluginIndex, pluginNew, openUrl,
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

/** 一个小确认框（返回 Promise<boolean>）。装之前要问一句的时候用。 */
function ask(title, text, okText = "确定") {
  return new Promise((resolve) => {
    let done = false;
    let m = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      if (m) m.close();
      resolve(v);
    };
    m = modal({
      title,
      body: h("p.t-13", { style: { margin: 0, lineHeight: "1.75" } }, text),
      footer: [
        btn("算了", { kind: "ghost", size: "sm", onclick: () => finish(false) }),
        btn(okText, { kind: "primary", size: "sm", onclick: () => finish(true) }),
      ],
      onClose: () => finish(false),
    });
  });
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
      sub: laneLine(p),
      live: !!(p.dev || (p.live && p.live.running)),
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

  /* ── 两条车道 ───────────────────────────────────────────
     同一个插件在两边各装一份，各起各的进程，谁也不接管谁：

       测试（dev）  Application Support/…/_插件/<id>  端口 dev.port  数据 那份里的 .dev/data
       中台（live） ~/Documents/Moshan/_插件/<id>      端口 port      数据 data_default

     两份都是从 GitHub 仓库 main 拉同一个包装出来的，装法和目录结构一模一样，
     只是根不同。这一页能起停「测试」那份；「中台」那份只显示不碰 ——
     装配台是拿来调代码的，不能顺手把正在用的那份停掉。 */

  const devOf = (p) => (p && p.dev) || null;
  /** 本机装没装（跟跑没跑分开）：Tauri 下 Rust 补 `dev_installed`。 */
  const devInstalled = (p) => !!(p && (p.dev || p.dev_installed));
  /** live 那份：Tauri 下由 Rust 补 `{installed,port,running}`；浏览器预览只有索引里的 installed。 */
  const liveOf = (p) => (p && (p.live || { installed: !!p.installed, port: p.port, running: false })) || null;

  /** 树里那一行副标题：说清「现在哪一边在跑」。 */
  function laneLine(p) {
    const d = devOf(p);
    const l = liveOf(p);
    const bits = [];
    if (d) bits.push(`测试 :${d.port}`);
    else if (devInstalled(p)) bits.push("本机已装 · 没在跑");
    if (l && l.running) bits.push(`中台 :${l.port}`);
    if (!bits.length) bits.push(l && l.installed ? "中台已装 · 没在跑" : "本机未装 · 中台未装");
    return bits.join(" · ");
  }

  /** 右栏「两条车道」那张小表。 */
  function lanes(p) {
    const d = devOf(p);
    const l = liveOf(p) || { installed: false, port: p.port, running: false };
    const line = (nm, port, on, extra) =>
      h(
        "div.tbx-kv",
        null,
        h("span.k", null, nm),
        h(
          "span.v",
          null,
          on ? dot("moss", true) : dot(""),
          port ? h("span.mono", null, " :" + port) : h("span.faint", null, " —"),
          h("span.faint", null, " · " + extra)
        )
      );
    return h(
      "div.tbx-sec",
      null,
      h("div.tbx-sec-t", null, "两条车道"),
      line("测试", (d && d.port) || p.dev_port || p.port, !!d,
        d ? "装在本机 · 数据在那份的 .dev" : devInstalled(p) ? "装着，没在跑" : "点「装到本机」"),
      line(
        "中台",
        l.port,
        l.running,
        !l.installed ? "没装" : l.running ? "装着并在跑 · 这里不碰它" : "装着，没在跑"
      )
    );
  }

  /* ── 中：这一条本身 ───────────────────────────────────── */

  /** 跑起来的那个地址：测试实例自己的端口。中台那份不在这里嵌。 */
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
    const d = devOf(p);
    const l = liveOf(p);
    return h(
      "div.tbx-void",
      null,
      h("div.tbx-void-hd", null, icon("plug", { size: 26 })),
      h("h3", null, p.name || p.id),
      h("p", null, d ? "测试实例跑着，但没有能嵌进来的地址。" : "测试实例没在跑 —— 起一份就能在中间直接点。"),
      h(
        "p.faint.t-12",
        null,
        `v${p.version || "?"} · 测试端口 ${p.dev_port || "自动挑"} · ${Math.max(1, Math.round((p.size || 0) / 1024))} KB`,
        p.data_default ? ` · 正式数据在 ${p.data_default}` : ""
      ),
      l && l.running
        ? h("p.faint.t-12", null, `中台那份正在 :${l.port} 上跑 —— 起测试实例不动它，两边各一个进程。`)
        : null,
      h(
        "div.row.gap-2",
        null,
        btn(d ? "重装本机" : "装到本机", {
          kind: d ? "ghost" : "primary",
          size: "sm",
          iconName: "save",
          disabled: !isTauri,
          tip: isTauri
            ? "从 GitHub 仓库 main 拉这个插件，装进装配台自己的 _插件/<id>（和中台那份是两个目录）"
            : "桌面版才能装",
          onclick: (e) => act(e.currentTarget, p.id, "install-self"),
        }),
        devInstalled(p) && !d
          ? btn("起测试实例", {
              size: "sm",
              kind: "primary",
              iconName: "rocket",
              disabled: !isTauri,
              tip: isTauri
                ? "跑刚装在 Application Support 里的那一份、用 dev 端口、数据写在那份的 .dev/data —— 不碰中台那份"
                : "桌面版才能起",
              onclick: (e) => act(e.currentTarget, p.id, "run"),
            })
          : null,
        btn("装进中台", {
          size: "sm",
          kind: "ghost",
          iconName: "plug",
          disabled: !isTauri,
          tip: isTauri ? "中台自己从 GitHub 拉一份，装进 ~/Documents/Moshan/_插件/<id>" : "桌面版才能装",
          onclick: (e) => act(e.currentTarget, p.id, "install"),
        }),
        d ? btn("在新窗口打开", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(liveUrl(p)) }) : null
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
    const lv = p.live || null;
    return h(
      "div.tbx-info-in",
      null,
      h(
        "div.tbx-info-hd",
        null,
        h("h2", null, p.name || p.id),
        h(
          "div.row.gap-2",
          null,
          badge("v" + (p.version || "?"), "plain"),
          run ? badge("测试 :" + run.port, "moss") : null,
          lv && lv.running ? badge("中台 :" + lv.port, "plain") : null,
          !run && !(lv && lv.running) ? badge("没在跑", "plain") : null
        )
      ),
      p.summary ? h("p.tbx-lead", null, p.summary) : null,
      lanes(p),
      h(
        "div.tbx-sec",
        null,
        h("div.tbx-sec-t", null, "清单"),
        h(
          "div.tbx-src",
          null,
          row("分类", catName(p.category)),
          row("测试端口", p.dev_port || "自动挑"),
          row("中台端口", p.port),
          row("体积", Math.max(1, Math.round((p.size || 0) / 1024)) + " KB"),
          row("数据", p.data_default || "插件自己的目录"),
          run ? row("本机装在哪", run.path) : null,
          run ? row("测试地址", run.url, () => openUrl(run.url)) : null,
          row("源码目录", p.path || "plugins/")
        )
      ),
      h(
        "div.row.gap-2",
        { style: { flexWrap: "wrap" } },
        btn("装到本机", { size: "sm", kind: "ghost", iconName: "save", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "install-self") }),
        run
          ? btn("打开", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(run.url) })
          : btn("起测试实例", { size: "sm", kind: "ghost", iconName: "rocket", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "run") }),
        run
          ? btn("停止测试", { size: "sm", kind: "ghost", iconName: "x", onclick: (e) => act(e.currentTarget, p.id, "stop") })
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
    const lv = p.live || null;
    bench.setStatus([
      dot(run ? "moss" : "", !!run),
      h("span", null, run ? "测试在跑" : "测试没起"),
      run ? h("span.mono", null, ":" + run.port) : h("span.mono.faint", null, ":" + (p.dev_port || "自动")),
      h("span.faint", null, run ? "可以直接在上面点" : "起一份就能在中间点"),
      lv ? h("span.faint", null, "｜ 中台") : null,
      lv && lv.running ? h("span.mono", null, ":" + lv.port + " 在跑") : null,
      lv && !lv.running ? h("span.faint", null, lv.installed ? "装着没跑" : "没装") : null,
      h("span.mono.tbx-status-url", { title: run ? run.url : "plugins/" }, run ? run.url : "插件仓库 · plugins/"),
    ]);
  }

  /* ── 动作 ─────────────────────────────────────────────── */

  /** 三个动作共用：按下去就禁用，回来再放开；失败说人话。 */
  async function act(el, id, kind) {
    if (el && el.disabled) return;
    const p = find(id);
    // 装是「把新代码铺到 _插件/<id>」；中台那份如果正跑着，它不会自己换代码，
    // 装完要点一下重启才生效 —— 这跟「测试实例」无关，测试那边不用停。
    if (kind === "install" && p && p.live && p.live.running) {
      const go = await ask(
        "中台那份正在跑",
        `「${p.name || id}」在 :${p.live.port} 上跑着。装会把新代码铺到 _插件/${id}，` +
          `正在跑的那个进程不会自己换 —— 装完要在中台里停一下再开。测试实例不受影响。`,
        "继续装"
      );
      if (!go) return;
    }
    const old = el ? el.textContent : "";
    if (el) {
      el.disabled = true;
      el.textContent =
        kind === "run" ? "起着…" : kind === "stop" ? "停着…" : kind === "install-self" ? "装着…" : "装着…";
    }
    try {
      if (kind === "run") {
        const r = await pluginRun(id);
        toast(`测试实例已起 · ${r.url || ""}`, 2400);
      } else if (kind === "stop") {
        await pluginStop(id);
        toast("测试实例已停（中台那份没动）", 2000);
      } else if (kind === "install-self") {
        // 装的是装配台自己那份：从 GitHub 拉，落到 Application Support/…/_插件/<id>
        const r = await pluginInstallSelf(id);
        if (!r || r.ok === false) throw new Error((r && r.error) || "装不上");
        toast(`已装到本机 v${r.version || "?"} · 数据写在它自己的 .dev 里`, 3200);
      } else {
        // 装进中台：中台自己从 GitHub 拉一份，落到 ~/Documents/Moshan/_插件/<id>
        const r = await pluginInstall(id);
        if (!r || r.ok === false) throw new Error((r && r.error) || "装不上");
        const nm = (r.plugin && (r.plugin.name || r.plugin.id)) || (r.id || id);
        toast(`中台已装 ${nm}${p && p.live && p.live.running ? " · 记得重启那一份" : ""}`, 3000);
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
      lead: "插件的源码住在 plugins/ 下，两边都从 GitHub 仓库拉同一个包装上：装到本机是装配台那份，装进中台是中台那份，两个目录、两个进程。左边按分类找，中间就是它自己。",
      aside: h("div.row.gap-2", null, idxBtn, addBtn),
    }),
    bodyEl,
    bench.statusEl
  );
}
