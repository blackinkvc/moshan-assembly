// views/refine.js —— 顷刻炼化：把别人的项目拆开、炼成中台模块。
//
// 这一页没有自己的逻辑。界面由 refine（胶水 / glue）在 8790 上提供：
// 贴一个 GitHub 链接 → 拆解 → 炼化，下面列着已经炼化过的项目
// （hindsight / desktop-overlay / orca 这些「别人的项目」）。
//
// 装配台不抄一份自己的列表，只把那一页原样嵌进来 —— 抄一份的结果是
// 两边迟早对不上：这边看着有、那边已经卸了。
//
// 为什么是 8790：refine 在中台 plugins.json 里就是 8790，装配台测试那份
// 走 dev 端口，但「已炼化」这批东西记在胶水账本里，只有 8790 那一个进程
// 认它们。所以这一页固定看 8790，不跟车道走。

import { h } from "../lib/dom.js";
import { btn, pagehd, dot } from "../components.js";
import { openUrl } from "../lib/bridge.js";
import { createBench } from "./bench.js";

const REFINE = "http://127.0.0.1:8790";

export function viewRefine() {
  const frame = h("iframe.tbx-frame", {
    title: "顷刻炼化",
    src: REFINE + "/",
    // 它自己要用 fetch 调 8790 的 /api/*，所以要 allow-same-origin；
    // 其余按嵌一整个应用的最小集给。
    sandbox: "allow-same-origin allow-scripts allow-forms allow-popups",
    referrerpolicy: "no-referrer",
  });

  /* 跨源拿不到它的 window，刷新只能换 src —— 加个空参数强制重来，不留在历史里。 */
  const reload = () => {
    frame.src = REFINE + "/?t=" + Date.now();
  };

  const bench = createBench({
    key: "refine",
    empty: { iconName: "spark", title: "顷刻炼化", desc: "这一页就一张台子。" },
  });

  const bodyEl = h("div.tbx-body", null, bench.stageEl, bench.infoEl);
  bench.place(bodyEl);

  bench.open({
    key: "refine:main",
    title: "拆一个 GitHub 项目",
    url: REFINE + "/",
    render: () => frame,
    onReload: reload,
  });

  const row = (k, v) =>
    h(
      "div.tbx-kv",
      null,
      h("span.k", null, k),
      v ? h("span.v", { title: String(v) }, String(v)) : h("span.v.faint", null, "—")
    );

  bench.setInfo(
    h(
      "div.tbx-info-in",
      null,
      h("div.tbx-info-hd", null, h("h2", null, "顷刻炼化"), h("div.row.gap-2", null, dot("brass", true), h("span.t-12.faint", null, ":8790"))),
      h("p.tbx-lead", null, "从别人的项目里拆出形状，再接线成一个中台模块。拆解看的是它怎么跑，炼化写的是接线账本。"),
      h(
        "div.tbx-sec",
        null,
        h("div.tbx-sec-t", null, "这一页"),
        h(
          "div.tbx-src",
          null,
          row("提供方", "refine（胶水 / glue）"),
          row("地址", REFINE + "/"),
          row("已炼化的", "desktop-overlay · hindsight · orca"),
          row("账本", "胶水账本（_内核/glue）")
        )
      ),
      h(
        "div.row.gap-2",
        null,
        btn("在新窗口打开", { size: "sm", kind: "ghost", iconName: "export", onclick: () => openUrl(REFINE + "/") }),
        btn("重开", { size: "sm", kind: "ghost", iconName: "scan", onclick: reload })
      ),
      h(
        "p.t-12.faint",
        null,
        "中间是空白的话，多半是 8790 没起：到「工作台」里把 refine 开起来，或者先点「在新窗口打开」看一眼。"
      )
    )
  );

  bench.setStatus([
    dot("brass", true),
    h("span", null, "顷刻炼化"),
    h("span.mono", null, ":8790"),
    h("span.faint", null, "炼化过的项目在它自己的列表里，装配台不另抄一份"),
    h("span.mono.tbx-status-url", { title: REFINE + "/" }, REFINE + "/"),
  ]);

  return h(
    "div.wrap.tbx.refine",
    null,
    pagehd({
      title: "顷刻炼化",
      lead:
        "贴一个 GitHub 链接：先拆解看它怎么跑，再炼化成中台模块。已经炼化过的那些（hindsight、desktop-overlay、orca）就在这张台子里 —— " +
        "它们本来就是这个页面在管，装配台只是把门开在这儿。",
      aside: h(
        "div.row.gap-2",
        null,
        btn("重开", { kind: "ghost", size: "sm", iconName: "scan", onclick: reload }),
        btn("在新窗口打开", { kind: "ghost", size: "sm", iconName: "export", onclick: () => openUrl(REFINE + "/") })
      ),
    }),
    bodyEl,
    bench.statusEl
  );
}
