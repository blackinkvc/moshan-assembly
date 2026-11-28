// views/maker.js —— 模块制作：把「这台机器上已经有什么」摆成一张能做决定的台子。
//
// 为什么是嵌一页而不是重写一遍：market.html 那份页面已经是三栏（列表 / 预览 / 说明）、
// 数据内嵌、离线能开、205 KB 一个文件。重写等于把同一套逻辑维护两遍，改一处漏一处。
// 这一页有两组动作，对象不同，别混：
//   模块（下面列表里的东西）—— 重扫本机：让 moshan-plugin 重读一遍本机；
//                              挂到中台：把选中的一条写成中台侧栏的一行。
//   仓库（这份装配台源码）—— 推送并回灌：提交 + 推到 origin/main，再把线上那份取回来，
//                              确认本机与线上一致。它跟列表里选的是哪一条无关。
//
// 页面用 srcdoc 而不是 iframe src：重扫后是「刚生成的新 HTML」，它没有落成一个
// 能被 WebView 直接访问的路径（打包后 ui/ 是内嵌进二进制的，写不进去）。

import { h } from "../lib/dom.js";
import { btn, modal, pagehd, toast } from "../components.js";
import { makerHtml, makerPush, isTauri, repoState, repoSync } from "../lib/bridge.js";

let cache = null; // { html, stats, reg } —— 切页不重取，点「重扫本机」才刷新

export function viewMaker() {
  const frame = h("iframe.mk-frame", {
    title: "模块制作",
    // 要 allow-same-origin 才读得到里面选中的是哪一条；srcdoc 与父页同源，风险只在自己家
    sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
  });

  const say = h("div.mk-say", null, "正在读本机…");

  const paint = (data) => {
    if (!data || !data.html) {
      say.replaceChildren(h("b", null, "取不到页面"), h("span", null, data && data.note ? " · " + data.note : ""));
      return;
    }
    cache = data;
    // 里面那个「搭建画布 →」是相对链接，srcdoc 下会按父页地址解析，指到不存在的地方。
    // 给它一个 base，链接就落到 vendor/ 里那份 canvas.html 上。
    frame.srcdoc = data.html.replace("<head>", '<head><base href="vendor/">');
    const s = data.stats || {};
    const kids = [
      h("b", null, String(s.total || 0) + " 条"),
      h("span", null, " · 炼化 " + (s.refined || 0) + " · 自建 " + (s.self || 0) + " · 活着 " + (s.live || 0)),
      s.at ? h("span", null, " · " + s.at + " 生成") : null,
      data.note ? h("span.mk-warn", null, " · " + data.note) : null,
    ].filter(Boolean);
    say.replaceChildren(...kids);
  };

  const load = async (refresh) => {
    say.replaceChildren(h("span", null, refresh ? "重扫中：读本机装着的模块…" : "正在读本机…"));
    let data;
    try {
      data = await makerHtml(refresh);
    } catch (e) {
      data = { note: String((e && e.message) || e) };
    }
    paint(data);
    if (refresh) {
      toast(data && data.html ? "重扫完成：" + ((data.stats && data.stats.total) || "?") + " 条" : "重扫失败，还在看旧那份", 2400);
    }
  };

  // 里面选的是哪一条：两份文档同源，直接读 DOM，不必给那个页面加什么接口
  const picked = () => {
    try {
      const doc = frame.contentDocument;
      const on = doc && doc.querySelector("#list .item.on");
      return on ? on.dataset.id : null;
    } catch {
      return null;
    }
  };

  const push = async () => {
    const id = picked();
    if (!id) return toast("先在左边选一条", 1800);
    const it = (cache && cache.reg && cache.reg[id]) || null;
    const url = it && (it.url || (it.port ? "http://127.0.0.1:" + it.port + "/" : ""));
    if (!url) return toast("这条没有能推的地址（它只能在本机点开）", 2600);
    const r = await makerPush(it.name, url);
    if (r && r.ok) toast("已挂到中台侧栏：" + it.name, 2600);
    else toast("没挂上：" + ((r && r.error) || "未知原因"), 3000);
  };

  /* ── 仓库这一侧：推送并回灌 ────────────────────────────────
     按钮的名字就是它做的事：先把本地提交推上去，再把线上那份取回来对账。
     推不上去时不弹一句「网络错误」—— 两条通道各自的原始报错摆出来，人才知道
     该换代理，还是该把公钥加到账号上。 */

  const repo = h("span.mk-repo", null, "");

  const paintRepo = (st) => {
    if (!st || !st.ok) {
      repo.classList.add("mk-repo--bad");
      repo.replaceChildren(h("span", null, (st && st.note) || "读不到仓库"));
      return;
    }
    repo.classList.remove("mk-repo--bad");
    const n = (st.dirty || []).length;
    const bits = [h("b", null, st.branch || "?"), h("code", null, st.head || "")];
    if (n) bits.push(h("span.mk-warn", null, n + " 个文件没提交"));
    else if (st.ahead) bits.push(h("span.mk-warn", null, "领先线上 " + st.ahead));
    else if (st.behind) bits.push(h("span.mk-warn", null, "落后线上 " + st.behind));
    else bits.push(h("span", null, "与线上一致"));
    repo.replaceChildren(...bits);
    repo.title = "仓库 " + (st.repo || "") + "\n远端 " + (st.url || "");
  };

  const report = (title, rows) =>
    modal({
      title,
      body: h("div.mk-report", null, rows.filter(Boolean).map((t) => h("p", null, t))),
    });

  const doSync = async (withCommit) => {
    say.replaceChildren(h("span", null, withCommit ? "提交并推送中…要联网" : "推送中…要联网"));
    const r = await repoSync(true, "");
    if (r && r.state) paintRepo(Object.assign({ ok: true }, r.state));
    if (r && r.ok) {
      say.replaceChildren(h("span", null, "已推送并回灌 · 与线上一致 · " + ((r.state && r.state.head) || "")));
      toast("推上去了，本机与线上一致", 2600);
      load(true); // 推的可能是这一页自己，顺手重扫一份新的
      return;
    }
    say.replaceChildren(h("span.mk-warn", null, "没推成：" + ((r && r.error) || "未知原因")));
    report("推送没成", [
      ...((r && r.steps) || []),
      ...((r && r.detail) || []),
      r && r.note ? r.note : "",
      "两条通道：https 走系统代理（本机常年 502），ssh 走 22 端口（要公钥在 GitHub 账号上）。",
    ]);
  };

  const sync = async () => {
    const st = await repoState();
    paintRepo(st);
    if (!st || !st.ok) return toast((st && st.note) || "读不到仓库", 3000);
    const n = (st.dirty || []).length;
    if (!n) return doSync(false);

    const d = modal({
      title: "先提交，再推",
      body: h(
        "div.mk-ask",
        null,
        h("p", null, "本机有 " + n + " 个文件没提交。推送会把它们一起提交（git add -A），提交信息用「sync: 装配台推送 + 时间」。"),
        h("div.mk-files", null, st.dirty.slice(0, 12).map((f) => h("code", null, f))),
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
            d.close();
            doSync(true);
          },
        })
      ),
    });
  };

  const bar = h(
    "div.mk-bar",
    null,
    say,
    repo,
    h("span.mk-sp"),
    btn("重扫本机", {
      kind: "ghost",
      size: "sm",
      iconName: "scan",
      tip: "重读本机装着的模块（中台清单、glue 账本、端口探活），只读不动文件",
      onclick: () => load(true),
    }),
    btn("挂到中台", {
      kind: "ghost",
      size: "sm",
      iconName: "plug",
      tip: isTauri ? "把左边选中的那一条写成中台侧栏的一行" : "浏览器预览下加不了，用桌面版",
      onclick: push,
    }),
    btn("推送并回灌", {
      kind: "primary",
      size: "sm",
      iconName: "sync",
      tip: isTauri
        ? "把这个仓库的提交推到 GitHub，再把线上那份取回来，确认本机与线上一致"
        : "浏览器预览下推不了，用桌面版",
      onclick: sync,
    })
  );

  // 先给旧的那份（立刻有画面），再在后台取一份新的
  if (cache) paint(cache);
  setTimeout(async () => {
    const data = await makerHtml(false).catch(() => null);
    if (data && data.html) paint(data);
    else if (!cache) paint(data || {});
    if (isTauri) paintRepo(await repoState());
    else paintRepo({ ok: false, note: "浏览器里读不到仓库" });
  }, 0);

  return h(
    "div.wrap.maker",
    null,
    pagehd({
      title: "模块制作",
      lead:
        "左边是本机真实装着的模块（炼化来的、自己写的、只登记的），中间是它现在的画面，右边是它从哪来、谁做的。" +
        "「推送并回灌」对的是这个仓库本身：推到 GitHub，再把线上那份取回来对账，与左边选的是哪一条无关。",
    }),
    bar,
    frame
  );
}
