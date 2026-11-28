// views/flow.js —— 装配流程的统一外壳。
//
// 八步不是八个各自为政的页面：它们共用一棵左树（哪一步、走没走过）、
// 一个中间的工作区（签能切、能关，点回走过的步骤就回到那一步）、
// 一条底边状态栏（第几步、场景、多少模块）。所以这里不重写任何一步的内容，
// 只把现成的视图裹进 views/bench.js 那套壳里：
//
//   中间那一签 = 这一步自己的页面（各 viewXxx 原样，页头与八步条藏掉）
//   右栏       = 这一步在做什么 + 这一份装配长什么样 + 前后步
//   底栏       = 第几步 / 场景 / 模块与能力格
//
// 之所以把页里的 `.pagehd` 和 `.steps` 藏掉：标题已经在签上，进度已经在左树和底栏，
// 再画一遍就是三处说同一件事。

import { h } from "../lib/dom.js";
import { createBench } from "./bench.js";
import { createFlowRail, flowStep, flowInfo, flowStatus } from "./flow-rail.js";
import { parse, go } from "../router.js";

let hookRail = null;

/** 当前完整路由（带参数），用来判断「点这张签」是不是已经在它上面。 */
function here() {
  const p = parse();
  return p.name + (p.param ? "/" + p.param : "");
}

/** 侧栏槽位：八个流程页共用同一棵树，谁在台上谁把它挂上去。 */
export function mountFlowNav(slot, inline) {
  if (hookRail) hookRail(slot, inline);
}

/** 把一步的视图包成「工作区」。 */
export function flowView(name, viewFn) {
  return (opts = {}) => {
    const rail = createFlowRail();
    rail.setStep(name);
    // 侧栏收起时树回到页面里那一列
    hookRail = (slot, inline) => rail.mount(slot, inline || inlineSlot);

    // 这一步自己的页面：只画一次，签被切走再切回来时用同一份（路由已经重建过整页）
    const node = viewFn(opts);
    if (node && node.querySelectorAll) {
      // 页头与八步条跟外壳重复：标题在签上、进度在左树与底栏
      node.querySelectorAll(".pagehd, .steps").forEach((n) => n.classList.add("flow-dup"));
    }

    const bench = createBench({
      key: "flow",
      empty: { iconName: "route", title: "还没进入装配", desc: "左边选一步。" },
      onActivate: (t) => {
        // 点回一张走过的签 = 走回那一步（重新算一遍最新状态），不是翻一张旧照片
        if (!t || !t.spec || !t.spec.to || t.spec.to === here()) return;
        const [n, p] = t.spec.to.split("/");
        go(n, p);
      },
    });

    const inlineSlot = h("div.tbx-inline-slot");
    const bodyEl = h("div.tbx-body", null, inlineSlot, bench.stageEl, bench.infoEl);
    bench.place(bodyEl);
    rail.onPlace = (inline) => bodyEl.classList.toggle("tbx-body--3", inline);

    bench.open({
      key: "flow:" + name,
      title: (flowStep(name) || {}).nm || name,
      to: name + (opts && opts.param ? "/" + opts.param : ""),
      render: () => node,
    });

    bench.setInfo(flowInfo(name));
    bench.setStatus(flowStatus(name));

    return h("div.wrap.tbx.flow", null, bodyEl, bench.statusEl);
  };
}
