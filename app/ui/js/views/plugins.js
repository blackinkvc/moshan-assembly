// views/plugins.js —— 插件页：仓库里有什么、在这里跑一遍、装进中台。
//
// 这一页的每个动作都只调 `tools/pluginctl.py`（经 Rust 壳转一手），不自己拼命令。
// 命令行、这个页面、中台装完之后跑的，是同一个 run.py —— 三处只有一份实现，
// 所以「装配台能跑、中台跑不了」这件事没有发生的机会。
//
// 浏览器预览（没有 Tauri）时退回 `data/plugins.js` 那份静态索引：能看到有什么，
// 但按钮按不了，提示写清楚原因，不做假动作。

import CAT from "../../data/plugins.js";
import { h } from "../lib/dom.js";
import { pagehd, btn, badge, toast, emptyState, modal } from "../components.js";
import {
  isTauri, pluginList, pluginRun, pluginStop, pluginInstall, pluginIndex, pluginNew, openUrl,
} from "../lib/bridge.js";

const CATS = [
  ["workbench", "工作台"], ["collect", "收集"], ["read", "阅读"], ["media", "影音"],
  ["create", "创作"], ["dev", "开发"], ["life", "生活"], ["sys", "系统"],
];

export function viewPlugins() {
  const box = h("div.plug-list");
  const tail = h("div.plug-tail");
  let DATA = null;

  const addBtn = btn("新建插件", {
    kind: "ghost", size: "sm", iconName: "box",
    tip: "从模板复制一份到 plugins/<分类>/，端口自动挑",
    onclick: () => openNew(),
  });
  const idxBtn = btn("重生成索引", {
    kind: "ghost", size: "sm", iconName: "scan",
    tip: "改了 plugin.json 或打了新包之后点；只写仓库文件，不推不装",
    onclick: () => run(idxBtn, async () => {
      const r = await pluginIndex();
      if (!r || r.ok === false) throw new Error((r && r.error) || "失败");
      toast("索引已重生成", 1600);
      await load(true);
    }),
  });

  async function load(force) {
    if (DATA && !force) return;
    box.replaceChildren(h("div.plug-load", null, "读索引…"));
    if (!isTauri) {
      DATA = { ...CAT, note: "浏览器预览：只有索引，不能起停" };
      paint();
      return;
    }
    try {
      DATA = await pluginList();
      paint();
    } catch (e) {
      box.replaceChildren(
        emptyState({
          iconName: "box",
          title: "读不到插件索引",
          desc: String((e && e.message) || e),
          action: btn("重试", { kind: "ghost", size: "sm", onclick: () => load(true) }),
        })
      );
    }
  }

  function paint() {
    const ps = (DATA && DATA.plugins) || [];
    tail.replaceChildren();
    if (!ps.length) {
      box.replaceChildren(
        emptyState({
          iconName: "box",
          title: "仓库里还没有插件",
          desc: "这里面的东西都住在 plugins/<分类>/<id>/，不在别处。先建一个。",
          action: addBtn,
        })
      );
      return;
    }

    const groups = [];
    for (const [id, nm] of CATS) {
      const rows = ps.filter((p) => p.category === id);
      if (!rows.length) continue;
      groups.push(
        h(
          "section.plug-cat",
          null,
          h("div.secttl", null, h("b", null, nm), h("span", null, String(rows.length))),
          ...rows.map(rowOf)
        )
      );
    }
    box.replaceChildren(...groups);

    if (!isTauri || (DATA && DATA.note)) {
      tail.replaceChildren(note(DATA && DATA.note ? DATA.note : "只有索引，不能起停"));
    }
  }

  function note(t) {
    return h("div.plug-note", null, t);
  }

  function rowOf(p) {
    const run = p.dev || null;                      // 跑着的会带这一段
    const live = !!run;
    const acts = h("div.plug-act");

    if (live) {
      acts.append(
        btn("打开", {
          kind: "ghost", size: "sm", iconName: "box",
          tip: run.url || "",
          onclick: () => openUrl(run.url || ""),
        }),
        btn("停止", {
          kind: "ghost", size: "sm",
          tip: `停掉后台这一份（端口 ${run.port}）`,
          onclick: (e) => run_(e.currentTarget, p.id, "stop"),
        })
      );
    } else {
      acts.append(
        btn("运行测试", {
          kind: "ghost", size: "sm", iconName: "play",
          tip: isTauri ? "临时端口起一份，数据在插件自己的 .dev 下，不碰中台那份" : "桌面版才能起",
          disabled: !isTauri,
          onclick: (e) => run_(e.currentTarget, p.id, "run"),
        })
      );
    }
    acts.append(
      btn("装进中台", {
        kind: "primary", size: "sm", iconName: "plug",
        tip: isTauri ? "把仓库里这一条的包交给中台装（中台要开着）" : "桌面版才能装",
        disabled: !isTauri,
        onclick: (e) => run_(e.currentTarget, p.id, "install"),
      })
    );

    return h(
      "div.plug-row",
      { "data-id": p.id },
      h(
        "div.plug-main",
        null,
        h(
          "div.plug-nm",
          null,
          h("b", null, p.name || p.id),
          badge("v" + (p.version || "?"), "plain"),
          live ? badge("运行中 · " + run.port, "moss") : null
        ),
        h("div.plug-sum", null, p.summary || ""),
        h(
          "div.plug-met",
          null,
          `端口 ${p.port || "—"} · ${Math.max(1, Math.round((p.size || 0) / 1024))} KB` +
          (p.data_default ? ` · ${p.data_default}` : "")
        )
      ),
      acts
    );
  }

  /** 三个动作共用：按下去就禁用，回来再放开；失败说人话。 */
  async function run_(el, id, act) {
    if (el.disabled) return;
    const old = el.textContent;
    el.disabled = true;
    el.textContent = act === "run" ? "起着…" : act === "stop" ? "停着…" : "装着…";
    try {
      if (act === "run") {
        const r = await pluginRun(id);
        toast(`已起 · ${r.url || ""}`, 2200);
      } else if (act === "stop") {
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
      el.disabled = false;
      el.textContent = old;
    }
  }

  function openNew() {
    const idIn = h("input.field", { placeholder: "小写字母开头，如 moondesk", autofocus: true });
    const nmIn = h("input.field", { placeholder: "给人看的名字" });
    const sel = h(
      "select.field",
      null,
      ...CATS.map(([v, t]) => h("option", { value: v }, t))
    );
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

  return h(
    "div.wrap",
    null,
    pagehd({
      title: "插件",
      lead: "插件的源住在 plugins/ 下。这里跑的是源码，装进中台的是同一份清单打出来的包。",
      aside: h("div.row.gap-2", null, idxBtn, addBtn),
    }),
    box,
    tail
  );
}
