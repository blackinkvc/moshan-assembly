// views/warehouse.js —— 「仓库」面板：装配台仓库里有什么、装到本机、装进中台。
//
// 这块原来是「插件」一整页（侧栏按分类一棵树 + 每个插件一张签）。现在那一页
// 让给了「顷刻炼化」—— 那才是别人的项目待的地方。仓库这一套是「自己的东西
// 怎么从 GitHub 装下来」，跟着模块制作走：模块制作管本机装着什么，这一块管
// 还没装的从哪来、装到哪个基座。
//
// 所以这里不再自己开一列树，也不自己开签：列表就摆在模块制作那张签里，
// 选中的详情由页面右栏画（见 views/maker.js）。动作仍然只有一套实现 ——
// 全部经 bridge 转给 tools/pluginctl.py，这里不拼命令。
//
// 两条车道（与 plugins.js 时代一致，规则没变）：
//   测试（dev）  Application Support/…/_插件/<id>   端口 dev.port   数据 那份里的 .dev/data
//   中台（live） ~/Documents/Moshan/_插件/<id>       端口 port       数据 data_default
// 这一块能起停「测试」那份；「中台」那份只显示不碰。

import CAT from "../../data/plugins.js";
import { h } from "../lib/dom.js";
import { btn, badge, toast, dot, modal } from "../components.js";
import { icon } from "../icons.js";
import {
  isTauri, pluginList, pluginRun, pluginStop, pluginInstall, pluginInstallSelf, pluginIndex, pluginNew, openUrl,
} from "../lib/bridge.js";

const CATS = [
  ["workbench", "工作台"], ["collect", "收集"], ["read", "阅读"], ["media", "影音"],
  ["create", "创作"], ["dev", "开发"], ["life", "生活"], ["sys", "系统"],
];
const catName = (id) => (CATS.find((c) => c[0] === id) || [])[1] || id || "未分类";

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

/**
 * @param {object} o
 * @param {(id:string|null) => void} [o.onChange] 选中的换了人（外层据此重画右栏）
 * @param {(url:string, title:string) => void} [o.onPreview] 在台子里开一张签看它
 *   —— 测试实例跑着的时候用，不跳浏览器。这一块不自己画舞台，舞台在外层（maker）。
 */
export function createWarehouse(o = {}) {
  let DATA = null;
  let sel = null;
  let busy = false;

  const all = () => (DATA && DATA.plugins) || [];
  const find = (id) => all().find((p) => p.id === id) || null;

  /* ── 两条车道 ─────────────────────────────────────────── */

  const devOf = (p) => (p && p.dev) || null;
  const devInstalled = (p) => !!(p && (p.dev || p.dev_installed));
  const liveOf = (p) => (p && (p.live || { installed: !!p.installed, port: p.port, running: false })) || null;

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
      line("中台", l.port, l.running, !l.installed ? "没装" : l.running ? "装着并在跑 · 这里不碰它" : "装着，没在跑")
    );
  }

  /* ── 列表 ─────────────────────────────────────────────── */

  const bar = h("div.wh-bar");

  const idxBtn = btn("重生成索引", {
    kind: "ghost",
    size: "sm",
    iconName: "scan",
    tip: "改了 plugin.json 或打了新包之后点；只写仓库文件，不推不装",
    onclick: async () => {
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
    },
  });

  const addBtn = btn("新建插件", {
    kind: "ghost",
    size: "sm",
    iconName: "box",
    tip: "从模板复制一份到 plugins/<分类>/，端口自动挑",
    onclick: () => openNew(),
  });

  const countEl = h("span.wh-count.faint");
  bar.append(h("div.row.gap-2", null, idxBtn, addBtn), countEl);

  const listEl = h("div.wh-list");

  function paintList() {
    const rows = [];
    if (!all().length) {
      rows.push(
        h(
          "div.wh-empty",
          null,
          icon("box", { size: 22 }),
          h("b", null, "仓库里还没有插件"),
          h("span.faint", null, "点「重生成索引」读一遍 plugins/，或者「新建插件」从模板起一个")
        )
      );
    } else {
      for (const [id, nm] of CATS) {
        const arr = all().filter((p) => (p.category || "sys") === id);
        if (!arr.length) continue;
        rows.push(h("div.wh-grp", null, h("span", null, nm), h("span.faint", null, String(arr.length))));
        for (const p of arr) {
          const d = devOf(p);
          const l = liveOf(p);
          rows.push(
            h(
              "button",
              {
                type: "button",
                "data-id": p.id,
                class: sel === p.id ? "wh-item on" : "wh-item",
                title: p.summary || p.name || p.id,
                onclick: () => select(p.id),
              },
              h("span", { class: d || (l && l.running) ? "wh-dot live" : "wh-dot" }),
              h("span.wh-nm", null, p.name || p.id),
              h("span.wh-sub", null, laneLine(p)),
              h("span.wh-ver.mono.faint", null, "v" + (p.version || "?"))
            )
          );
        }
      }
    }
    listEl.replaceChildren(...rows);
    countEl.textContent = all().length ? `仓库里 ${all().length} 个` : "";
  }

  const el = h("div.wh", null, bar, listEl);

  function select(id) {
    sel = id;
    paintList();
    o.onChange?.(id);
  }

  /* ── 右栏：这一条 ─────────────────────────────────────── */

  function info(p) {
    const row = (k, v, click) =>
      h(
        "div.tbx-kv",
        null,
        h("span.k", null, k),
        click
          ? h("button.v.link", { type: "button", title: String(v), onclick: click }, String(v))
          : v
            ? h("span.v", { title: String(v) }, String(v))
            : h("span.v.faint", null, "—")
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
          ? btn("在台子里看", { size: "sm", kind: "ghost", iconName: "layers", onclick: () => o.onPreview?.(run.url, p.name || p.id) })
          : btn("起测试实例", { size: "sm", kind: "ghost", iconName: "rocket", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "run") }),
        run
          ? btn("浏览器", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(run.url) })
          : null,
        run ? btn("停止测试", { size: "sm", kind: "ghost", iconName: "x", onclick: (e) => act(e.currentTarget, p.id, "stop") }) : null,
        btn("装进中台", { size: "sm", kind: "primary", iconName: "plug", disabled: !isTauri, onclick: (e) => act(e.currentTarget, p.id, "install") })
      ),
      DATA && DATA.note ? h("p.t-12.faint", null, DATA.note) : null
    );
  }

  /** 右栏节点：没选中时给一句人话。 */
  function infoNode() {
    const p = find(sel);
    return p ? info(p) : h("div.tbx-none", null, "仓库里选一条，这里是它的清单。");
  }

  function statusNodes() {
    const p = find(sel);
    if (!p) {
      return [h("span", null, "仓库"), h("span.faint", null, "左边点一条，看它装到哪、跑没跑")];
    }
    const run = p.dev || null;
    const lv = p.live || null;
    return [
      dot(run ? "moss" : "", !!run),
      h("span", null, run ? "测试在跑" : "测试没起"),
      run ? h("span.mono", null, ":" + run.port) : h("span.mono.faint", null, ":" + (p.dev_port || "自动")),
      h("span.faint", null, run ? "可以直接在上面点" : "起一份就能在签里点"),
      lv ? h("span.faint", null, "｜ 中台") : null,
      lv && lv.running ? h("span.mono", null, ":" + lv.port + " 在跑") : null,
      lv && !lv.running ? h("span.faint", null, lv.installed ? "装着没跑" : "没装") : null,
      h("span.mono.tbx-status-url", { title: run ? run.url : "plugins/" }, run ? run.url : "插件仓库 · plugins/"),
    ].filter(Boolean);
  }

  /* ── 动作 ─────────────────────────────────────────────── */

  async function act(el, id, kind) {
    if (el && el.disabled) return;
    const p = find(id);
    if (kind === "install" && p && p.live && p.live.running) {
      const go = await ask(
        "中台那份正在跑",
        `「${p.name || id}」在 :${p.live.port} 上跑着。装会把新代码铺到 _插件/${id}，正在跑的那个进程不会自己换 —— ` +
          `装完要在中台里停一下再开。测试实例不受影响。`,
        "继续装"
      );
      if (!go) return;
    }
    const old = el ? el.textContent : "";
    if (el) {
      el.disabled = true;
      el.textContent = kind === "run" ? "起着…" : kind === "stop" ? "停着…" : "装着…";
    }
    try {
      if (kind === "run") {
        const r = await pluginRun(id);
        toast(`测试实例已起 · ${r.url || ""}`, 2400);
      } else if (kind === "stop") {
        await pluginStop(id);
        toast("测试实例已停（中台那份没动）", 2000);
      } else if (kind === "install-self") {
        const r = await pluginInstallSelf(id);
        if (!r || r.ok === false) throw new Error((r && r.error) || "装不上");
        toast(`已装到本机 v${r.version || "?"} · 数据写在它自己的 .dev 里`, 3200);
      } else {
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

  async function load(force) {
    if (busy) return;
    if (DATA && !force) return;
    if (!isTauri) {
      DATA = { ...CAT, note: "浏览器预览：只有索引，不能装、不能起停" };
      if (!sel && all()[0]) sel = all()[0].id;
      paintList();
      o.onChange?.(sel);
      return;
    }
    busy = true;
    try {
      DATA = await pluginList();
      if (!sel || !find(sel)) sel = all()[0] ? all()[0].id : null;
      paintList();
      o.onChange?.(sel);
    } catch (e) {
      listEl.replaceChildren(
        h(
          "div.wh-empty",
          null,
          icon("warn", { size: 20 }),
          h("b", null, "读不到插件索引"),
          h("span.faint", null, String((e && e.message) || e)),
          btn("重试", { kind: "ghost", size: "sm", onclick: () => load(true) })
        )
      );
    } finally {
      busy = false;
    }
  }

  /* ── 新建（从模板起一份）───────────────────────────────── */

  function openNew() {
    const idIn = h("input.field", { placeholder: "小写字母开头，如 moondesk", autofocus: true });
    const nmIn = h("input.field", { placeholder: "给人看的名字" });
    const selEl = h("select.field", null, ...CATS.map(([v, t]) => h("option", { value: v }, t)));
    const errEl = h("div.plug-formerr");
    let wasBusy = false;

    const m = modal({
      title: "新建插件",
      body: h(
        "div.plug-form",
        null,
        h("label", null, h("span", null, "id"), idIn),
        h("label", null, h("span", null, "名字"), nmIn),
        h("label", null, h("span", null, "分类"), selEl),
        errEl
      ),
      footer: [
        btn("取消", { kind: "ghost", onclick: () => m.close() }),
        btn("创建", {
          kind: "primary",
          onclick: async (e) => {
            if (wasBusy) return;
            const id = idIn.value.trim();
            const nm = nmIn.value.trim() || id;
            if (!/^[a-z][a-z0-9_-]{0,31}$/.test(id)) {
              errEl.textContent = "id 只能小写字母开头，含小写字母、数字、_ 和 -";
              return;
            }
            wasBusy = true;
            e.currentTarget.disabled = true;
            try {
              const r = await pluginNew(id, nm, selEl.value);
              if (!r || r.ok === false) throw new Error((r && r.error) || "建不了");
              m.close();
              toast(`已建 ${id}`, 1800);
              await load(true);
              select(id);
            } catch (err) {
              errEl.textContent = String((err && err.message) || err);
              e.currentTarget.disabled = false;
              wasBusy = false;
            }
          },
        }),
      ],
    });
  }

  return {
    el,
    load,
    infoNode,
    statusNodes,
    select,
    selected: () => sel,
    has: (id) => !!find(id),
  };
}
