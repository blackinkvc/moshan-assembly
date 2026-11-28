// repo.js —— 顶栏那一格「这份装配台的源码」。
//
// 它原来长在「模块制作」的工具条里，紧挨着「挂到中台」：
// 一个动作的对象是仓库，一个对象是列表里选中的那个模块，摆在一起必然被读成同一类事。
// 现在挪到顶栏，只留一格状态；点开才看见详情和两个动作。
//
// 两个动作也分开写清楚：
//   推送并回灌 —— 提交 → push origin/main → fetch → 快进 → 对账；
//   取回线上   —— 只做后半段，本地有未提交改动时不动任何文件。

import { h } from "./lib/dom.js";
import { icon } from "./icons.js";
import { btn, kv, modal, toast } from "./components.js";
import { isTauri, repoState, repoSync } from "./lib/bridge.js";

let pillEl = null;
let state = null;
let busy = false;
let lastRead = 0;

export function repoPill() {
  // 浏览器预览里没有仓库可读，放一格「读不到」只是噪声
  if (!isTauri) return h("span", { hidden: true });

  pillEl = h("button.repo-pill", {
    onclick: () => openRepo(),
    "aria-label": "仓库状态",
    "data-tip": "这个装配台的源码：看它推到哪了，推上去并与线上对齐",
  });
  paint();
  refresh();
  // 切回来时顺手看一眼（本机 git 很快，一分钟最多一次）
  window.addEventListener("focus", () => {
    if (busy) return;
    if (Date.now() - lastRead > 60_000) refresh();
  });
  return pillEl;
}

async function refresh() {
  lastRead = Date.now();
  state = await repoState();
  paint();
  return state;
}

function paint() {
  if (!pillEl) return;
  pillEl.classList.toggle("repo-pill--bad", !!state && state.ok === false);
  pillEl.classList.toggle("repo-pill--warn", !!state && state.ok !== false && (state.ahead > 0 || (state.dirty || []).length > 0));

  if (!state) {
    pillEl.replaceChildren(icon("sync", { size: 13 }), h("span", null, "仓库…"));
    return;
  }
  if (state.ok === false) {
    pillEl.replaceChildren(icon("sync", { size: 13 }), h("span", null, "读不到仓库"));
    return;
  }
  pillEl.replaceChildren(
    icon("sync", { size: 13 }),
    h("span", null, state.branch || "main"),
    h("i.dot-sep", { "aria-hidden": "true" }),
    h("span", null, short(state))
  );
}

function short(st) {
  const n = (st.dirty || []).length;
  if (n) return n + " 未提交";
  if (st.ahead && st.behind) return "分叉 " + st.ahead + "/" + st.behind;
  if (st.ahead) return "领先 " + st.ahead;
  if (st.behind) return "落后 " + st.behind;
  return "已同步";
}

function line(st) {
  const n = (st.dirty || []).length;
  if (n) return n + " 个文件没提交";
  if (st.ahead && st.behind) return "与线上分叉：领先 " + st.ahead + "、落后 " + st.behind;
  if (st.ahead) return "领先线上 " + st.ahead + " 个提交";
  if (st.behind) return "落后线上 " + st.behind + " 个提交";
  return "与线上一致";
}

function ago(ts) {
  if (!ts) return "还没取过";
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 90) return "刚刚";
  if (s < 3600) return Math.floor(s / 60) + " 分钟前";
  if (s < 86400) return Math.floor(s / 3600) + " 小时前";
  return Math.floor(s / 86400) + " 天前";
}

/* ── 面板 ────────────────────────────────────────────────── */

async function openRepo() {
  if (!state) await refresh();
  const body = h("div.col.gap-3");
  const foot = h("div.row");
  const d = modal({ title: "仓库 · 这个装配台的源码", body, footer: foot });

  const paintBody = () => {
    if (!state || state.ok === false) {
      body.replaceChildren(h("p.tip", null, (state && state.note) || "读不到仓库"));
      foot.replaceChildren(btn("重试", { size: "sm", onclick: () => refresh().then(paintAll) }));
      return;
    }
    const dirty = state.dirty || [];
    body.replaceChildren(
      h(
        "div.col.gap-1",
        null,
        kv("分支", h("span.mono", null, (state.branch || "?") + "  " + (state.head || ""))),
        kv("状态", line(state)),
        dirty.length
          ? kv("未提交", h("div.mk-files", null, dirty.slice(0, 8).map((f) => h("code", null, f))))
          : null,
        kv("远端", h("span.mono.t-12", null, state.url || "—")),
        kv("上次取回", ago(state.fetched_at))
      ),
      h(
        "p.tip",
        null,
        "「推送并回灌」先把本地提交推到 GitHub，再把线上那份取回来快进，最后对账 —— 本机跟线上就是同一份。有未提交的文件会先列出来问你。"
      )
    );
    foot.replaceChildren(
      btn("取回线上", { kind: "ghost", size: "sm", iconName: "update", onclick: () => run(false) }),
      btn("推送并回灌", { kind: "primary", size: "sm", iconName: "sync", onclick: () => run(true) })
    );
  };

  const paintAll = () => {
    paint();
    paintBody();
  };

  const run = async (push) => {
    if (busy) return;
    state = await refresh();
    paintBody();
    if (push) {
      const n = (state.dirty || []).length;
      if (n && !(await askCommit(n, state.dirty))) return;
    }
    busy = true;
    foot.replaceChildren(h("span.t-12.dim", null, push ? "提交并推送中…要联网" : "取回线中…要联网"));
    const r = await repoSync(push, "");
    busy = false;
    state = r && r.state ? Object.assign({ ok: true }, r.state) : await refresh();
    paintAll();
    if (r && r.ok) {
      toast(push ? "推上去了，本机与线上一致" : "已取回线上，本机与线上一致", 2600);
      d.close();
      return;
    }
    // 失败报告自己是一张完整的单子，不要叠在仓库面板上
    d.close();
    report(r);
  };

  // 初始
  paintAll();
  if (!state || state.ok === false) return;
}

function askCommit(n, files) {
  return new Promise((resolve) => {
    let ok = false;
    const d = modal({
      title: "先提交，再推",
      body: h(
        "div.mk-ask",
        null,
        h("p", null, "本机有 " + n + " 个文件没提交。推送会把它们一起提交（git add -A），提交信息用「sync: 装配台推送 + 时间」。"),
        h("div.mk-files", null, files.slice(0, 12).map((f) => h("code", null, f))),
        n > 12 ? h("p.tip", null, "另外 " + (n - 12) + " 个没列出来") : null
      ),
      footer: h(
        "div.row",
        null,
        btn("取消", { kind: "ghost", size: "sm", onclick: () => d.close() }),
        btn("提交并推送", {
          kind: "primary",
          size: "sm",
          iconName: "export",
          onclick: () => {
            ok = true;
            d.close();
          },
        })
      ),
      onClose: () => resolve(ok),
    });
  });
}

function report(r) {
  const rows = [...((r && r.steps) || []), ...((r && r.detail) || []), r && r.note ? r.note : ""].filter(Boolean);
  modal({
    title: (r && r.error) || "没推成",
    body: h(
      "div",
      null,
      h("div.mk-report", null, rows.map((t) => h("p", null, t))),
      h("p.tip", null, "两条通道都试过：https 走系统代理，ssh 走 22 端口（要公钥在 GitHub 账号上）。上面是它们各自的原话，没有替它们猜。")
    ),
  });
}
