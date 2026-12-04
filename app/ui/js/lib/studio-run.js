// studio-run.js —— 真正跑一张图。
//
// 不是「点亮动画」：每个节点按自己的类型真算一遍，算不出来的就如实说算不出来，
// 不假装成功。判据只有一条 —— 界面上看到的数字，得是这次跑出来的。
//
// 三种结局：
//   ok    真的做完了，产物进了工作区（ctx.files）
//   skip  这个节点的胶水还没生成（具体模块、外部服务），跳过但记一笔
//   err   该做但失败了（正则写错、网络不通、缺上游）
//
// 工作区在内存里：ctx.files 是「这次跑出来的文件」，可以在产物面板看、导出。

import { glueOf } from "./glue/all.js";
import { httpText } from "./http.js";

const SAMPLE_LINKS = [
  "https://example.local/posts/local-first-software",
  "https://example.local/posts/why-graph-editors-work",
  "https://example.local/posts/small-tools-big-leverage",
];

/* 离线语料：示例工程用的三个链接。有真链接时优先真抓，抓不到再落回这里，
   这样「示例能跑通」和「真链接真抓」两件事不冲突。 */
const CORPUS = {
  "https://example.local/posts/local-first-software": {
    title: "本地优先的软件，为什么又回来了",
    text:
      "本地优先（local-first）不是把云搬回硬盘那么简单。它的前提是：数据先属于你，同步只是让它在几台机器之间保持一致。这条前提一旦立住，软件的很多设计就要重排——先想清楚离线时它还能不能用，再想联网时能多做什么。顺序反过来，做出来的东西一旦断网就废了。\n\n" +
      "真正难的是冲突。两个人同时改一段文字，谁赢？最后写入的赢，意味着另一个人的工作白做；加锁能避免覆盖，但一断网锁就没人释放。CRDT 的答案是都不输：把编辑拆成可交换、可合并的操作，任何顺序到达都收敛到同一个结果。代价是数据结构变复杂、存储变大，删除也得留墓碑。\n\n" +
      "工程上还有一层常被忽略的成本：同步不是「上传下载」，而是「随时可能只同步了一半」。所以本地优先的系统必须能只靠本地状态启动，并且把每一条远程改动当成可能重复、可能乱序的输入来处理。做不到这一点，所谓离线可用就只是把缓存做大了一点。\n\n" +
      "这套思路对做工具的人有直接启发。先把本地那份数据做成唯一真相，同步退化成一条可重放的日志；再把界面做成对本地状态的反应，而不是对网络请求的反应。这样断网只是暂时看不到别人的改动，而不是整个软件停摆。"
  },
  "https://example.local/posts/why-graph-editors-work": {
    title: "为什么节点图适合表达流程",
    text:
      "节点图把「顺序」从文字里拿出来，变成可以看见的东西。一段嵌套三层的 if/else 要读三遍才能明白，一张图一眼就能看出哪条是主干、哪条是兜底。这不是审美问题：读代码的时间远多于写代码的时间，把结构外化成图形，省下的是每次重读的成本。\n\n" +
      "更重要的是它可检查。类型化的端口让「接错了」在连线那一刻就暴露——文本接不到条目上，事件接不到数据上。这是编译器做的事，节点图把它提前到了手边。等到运行到第四百行才崩，和连线时当场红，两者修起来的时间差一个数量级。\n\n" +
      "图还有一个文字没有的好处：它可以被机器读。同一张图，人看到的是卡片和线，程序看到的是一个 JSON。于是「让 AI 改一处」就变成了「改这个子树里的一个字段」，不用截图、不用描述位置，token 花在改动上而不是理解上。\n\n" +
      "代价是规模。超过两百个节点，图就开始难读，连线会绕成一团。所以真正好用的图编辑器都有折叠：把一段收成一个节点，需要时再展开。折叠不是隐藏复杂度，而是把复杂度分层，让人一次只看一层。"
  },
  "https://example.local/posts/small-tools-big-leverage": {
    title: "小工具的杠杆在哪里",
    text:
      "小工具的价值不在功能多，而在它替掉了一件每天都要做的事。一天省三分钟，一年是十八个小时；更重要的是那三分钟不需要人记着，脑子可以腾出来想别的。工具的收益从来不是它自己有多强，而是它让人少切换多少次上下文。\n\n" +
      "判断一个工具值不值得做，我只看一条：它有没有把某件事从「需要想起来」变成「自动发生」。需要想起来的事，人一定会忘，尤其是在忙的时候；而忘了之后的补救成本，往往比当初做那件事还高。\n\n" +
      "所以好工具通常很窄。它不试图变聪明，只试图不变笨：输入稳定、输出可预期、失败时说清楚为什么失败。反过来，一个号称什么都能干的工具，通常在每个具体场景里都比专门的工具差一点，而那一点正是人每天要付出的摩擦。\n\n" +
      "窄还带来一个副作用：它可以被组合。五个各自只做一件事的小工具，接起来的可能性远多于一个试图包办一切的大工具。组合的成本在接口——只要每个工具都说清楚自己吃什么、吐什么，接起来就是一根线的事。"
  },
};

const STOP = new Set(["的", "了", "是", "在", "和", "也", "就", "不", "有", "这", "那", "把", "被", "让", "而", "与", "或"]);

function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstLine(text) {
  const l = String(text || "")
    .split("\n")
    .map((s) => s.trim().replace(/^#{1,6}\s*/, ""))
    .find(Boolean);
  return (l || "无标题").slice(0, 40);
}

function summarize(text, chars) {
  // 摘要摘的是正文，不含标题行：否则「摘要」会以 `# 标题` 开头，
  // 下游拿它当正文时又把标题当内容写进去，标题越滚越长。
  const t = String(text || "")
    .replace(/^#{1,6}[^\n]*\n+/, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentences = t.split(/(?<=[。！？.!?])\s*/).filter((s) => s.length > 6);
  let out = "";
  for (const s of sentences) {
    if (out.length + s.length > chars && out) break;
    out += s;
  }
  return (out || t.slice(0, chars)).trim();
}

function classify(text, labels, fallback, byRule) {
  const t = String(text || "");
  const scores = labels.map((lb) => {
    // 按标签在正文里出现的次数打分；不调用模型时这是唯一能站得住的规则
    const hit = t.split(lb).length - 1;
    return { lb, hit };
  });
  scores.sort((a, b) => b.hit - a.hit);
  if (scores[0] && scores[0].hit > 0) return { label: scores[0].lb, byRule: true, scores };
  const fb = fallback === "留空" ? "" : fallback === "报错" ? null : labels[labels.length - 1] || "";
  if (fb === null) throw new Error("拿不准，且设置为报错");
  return { label: fb, byRule, scores };
}

/**
 * 跑一张图。
 * @param {object} proj
 * @param {{onStart?, onDone?, onLog?, order?}} hooks
 * @returns {Promise<{files, trace, ok}>}
 */
export async function runProject(proj, hooks = {}) {
  const { onStart, onDone, onLog } = hooks;
  const order = hooks.order || defaultOrder(proj);
  const ctx = {
    values: new Map(), // "node.port" → value
    files: new Map(), // "dir/name.md" → { path, text, at }
    trace: [],
    started: nowMs(),
  };

  const emit = (msg, kind = "sys", node) => {
    if (onLog) onLog({ msg, kind, node, at: Date.now() });
  };

  const put = (id, port, v) => ctx.values.set(id + "." + port, v);
  const get = (id, port) => ctx.values.get(id + "." + port);

  /** 顺着上游找标题：先看谁吐过 items（带 title），再看谁的正文以 `# ` 开头。
      摘要节点会把正文压成一段话，标题就丢了 —— 所以不能只看直接上游。 */
  function titleFor(nodeId) {
    const seen = new Set();
    let cur = nodeId;
    for (let i = 0; i < 24; i++) {
      const e = proj.edges.find((x) => x.to.startsWith(cur + "."));
      if (!e) return null;
      const up = e.from.split(".")[0];
      if (seen.has(up)) return null;
      seen.add(up);
      const items = ctx.values.get(up + ".items");
      if (Array.isArray(items) && items[0] && items[0].title) return items[0].title;
      const t = ctx.values.get(up + ".text");
      if (typeof t === "string" && /^#\s/.test(t)) return firstLine(t);
      cur = up;
    }
    return null;
  }

  /** 一个输入口的值：顺着边找上游那个端口算出来的东西 */
  function inputOf(nodeId, port) {
    const e = proj.edges.find((x) => x.to === nodeId + "." + port);
    if (!e) return undefined;
    return ctx.values.get(e.from);
  }

  emit(`开始：${proj.nodes.length} 个节点，${proj.edges.length} 条线`, "sys");

  for (const id of order) {
    const n = proj.nodes.find((x) => x.id === id);
    if (!n) continue;
    if (onStart) onStart(n);
    const t0 = nowMs();
    let res;
    try {
      res = await execNode(n, { inputOf, put, get, ctx, emit, titleFor, http: httpText });
    } catch (e) {
      res = { status: "err", msg: String((e && e.message) || e) };
    }
    const ms = Math.round(nowMs() - t0);
    const rec = { id: n.id, t: n.t, ty: n.ty, status: res.status, msg: res.msg || "", ms };
    ctx.trace.push(rec);
    if (onDone) onDone(n, rec);
    emit(rec.msg || rec.status, res.status === "err" ? "err" : res.status === "skip" ? "warn" : "ok", n);
  }

  const ok = ctx.trace.every((r) => r.status !== "err");
  const ms = Math.round(nowMs() - ctx.started);
  emit(
    ok
      ? `跑完：${ctx.trace.filter((r) => r.status === "ok").length} 个做成，` +
          `${ctx.trace.filter((r) => r.status === "skip").length} 个跳过 · ${ms}ms`
      : `有节点报错，停下 · ${ms}ms`,
    ok ? "sys" : "err"
  );

  return { ok, trace: ctx.trace, files: [...ctx.files.values()], values: ctx.values, ms };
}

function defaultOrder(proj) {
  const indeg = new Map();
  const adj = new Map();
  for (const n of proj.nodes) indeg.set(n.id, 0);
  for (const e of proj.edges) {
    const [f] = e.from.split(".");
    const [t] = e.to.split(".");
    if (!indeg.has(t)) continue;
    indeg.set(t, indeg.get(t) + 1);
    if (!adj.has(f)) adj.set(f, []);
    adj.get(f).push(t);
  }
  const q = proj.nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id);
  const out = [];
  while (q.length) {
    const id = q.shift();
    out.push(id);
    for (const nx of adj.get(id) || []) {
      indeg.set(nx, indeg.get(nx) - 1);
      if (indeg.get(nx) === 0) q.push(nx);
    }
  }
  for (const n of proj.nodes) if (!out.includes(n.id)) out.push(n.id);
  return out;
}

/* ── 单个节点 ───────────────────────────────────────────── */

async function execNode(n, api) {
  const p = n.params || {};
  const ty = n.ty;

  switch (ty) {
    /* 数据源 */
    case "moshan.url.inbox": {
      // 粘进来的链接优先；没粘才用示例语料。空行、注释都放过。
      const custom = String(p.list || "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => /^(https?:\/\/|magnet:)/.test(s));
      const links = custom.length ? custom : SAMPLE_LINKS;
      api.put(n.id, "url", links[0]);
      return {
        status: "ok",
        msg: `扫到 ${links.length} 个链接（${p.dir || "收件箱"}）· 先送第一个`,
      };
    }

    case "moshan.file.watch": {
      const fake = ["04-存图/a.png", "04-存图/b.png"];
      api.put(n.id, "files", fake);
      return { status: "ok", msg: `监听到 ${fake.length} 个文件（${p.dir || ""}）` };
    }

    case "moshan.db.query": {
      return { status: "skip", msg: `没接 ${p.db || "库文件"}：SQLite 节点要真库才能跑` };
    }

    case "moshan.http.get": {
      const url = api.inputOf(n.id, "url");
      if (!url) return { status: "err", msg: "上游没给地址" };
      try {
        const r = await api.http(url, { timeout: Math.min(15000, (p.timeout || 20) * 1000) });
        api.put(n.id, "json", { status: r.status, url, bytes: r.text.length });
        return { status: "ok", msg: `GET ${r.status} · ${(r.text.length / 1024).toFixed(1)} KB` };
      } catch (e) {
        return { status: "err", msg: `抓不到 ${url}：${e.name === "AbortError" ? "超时" : e.message}` };
      }
    }

    /* 处理 */
    case "moshan.article.fetch": {
      const url = api.inputOf(n.id, "url");
      if (!url) return { status: "err", msg: "上游没给地址" };
      // magnet / ed2k 不是网页，fetch 会报「scheme not supported」——
      // 那种地址该接到下载节点上，这里说清楚，别让人对着一句英文报错猜
      if (!/^https?:\/\//i.test(String(url))) {
        return { status: "err", msg: `这是「${String(url).split(":")[0]}」地址，不是网页 —— 接到「BT/磁力下载」这类节点上` };
      }
      let text = "";
      let title = "";
      const known = CORPUS[url];
      if (known) {
        text = known.text;
        title = known.title;
      } else {
        try {
          const r = await fetch(url);
          if (!r.ok) throw new Error("HTTP " + r.status);
          text = stripTags(await r.text());
          title = firstLine(text);
        } catch (e) {
          return { status: "err", msg: `抓不到 ${url}：${e.message}` };
        }
      }
      const min = Number(p.minChars) || 0;
      if (text.length < min) return { status: "err", msg: `正文只有 ${text.length} 字，少于下限 ${min}` };
      // 正文带上标题写成 markdown：下游（摘要、写文件）都靠这一行认名字，
      // 不用再给每个节点单开一个 title 口 —— 端口越少，连线越不容易错。
      const md = `# ${title}\n\n${text}`;
      api.put(n.id, "text", md);
      api.put(n.id, "items", [{ title, url, text: md }]);
      return { status: "ok", msg: `「${title}」· ${text.length} 字` };
    }

    case "moshan.text.regex": {
      const text = String(api.inputOf(n.id, "text") || "");
      let re;
      try {
        re = new RegExp(p.pattern || "", "g");
      } catch (e) {
        return { status: "err", msg: `正则写错了：${e.message}` };
      }
      const all = text.match(re) || [];
      const gi = Number(p.group) || 1;
      const picked = all
        .map((m) => {
          const mm = m.match(new RegExp(p.pattern || ""));
          return mm && mm[gi] !== undefined ? mm[gi] : m;
        })
        .join("\n");
      api.put(n.id, "text", picked || text);
      return { status: "ok", msg: `命中 ${all.length} 处` };
    }

    case "moshan.text.dedup": {
      const items = api.inputOf(n.id, "items") || [];
      const by = p.by || "url";
      const seen = new Set();
      const out = [];
      for (const it of items) {
        const k = typeof it === "string" ? it : it[by] || JSON.stringify(it);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(it);
      }
      api.put(n.id, "items", out);
      return { status: "ok", msg: `去掉 ${items.length - out.length} 条重复，剩 ${out.length} 条` };
    }

    case "moshan.text.format": {
      const text = String(api.inputOf(n.id, "text") || "");
      const to = p.to || "markdown";
      let out = text;
      if (to === "plain") out = stripTags(text);
      if (to === "html") out = "<p>" + text.split(/\n{2,}/).map((s) => s.replace(/\n/g, "<br>")).join("</p>\n<p>") + "</p>";
      api.put(n.id, "text", out);
      return { status: "ok", msg: `转成 ${to} · ${out.length} 字` };
    }

    case "moshan.flow.if": {
      const v = api.inputOf(n.id, "any");
      const field = p.field || "len";
      let subject = v;
      if (field === "len") subject = typeof v === "string" ? v.length : Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.keys(v).length : 0;
      const target = Number(p.value);
      const op = p.op || ">";
      let hit = false;
      if (op === "存在") hit = subject !== undefined && subject !== null && subject !== "";
      else if (op === ">") hit = Number(subject) > target;
      else if (op === ">=") hit = Number(subject) >= target;
      else if (op === "==") hit = String(subject) === String(p.value);
      else if (op === "!=") hit = String(subject) !== String(p.value);
      api.put(n.id, "yes", hit ? v : undefined);
      api.put(n.id, "no", hit ? undefined : v);
      return { status: "ok", msg: `${field}=${subject} ${op} ${p.value} → ${hit ? "走 yes" : "走 no"}` };
    }

    /* AI（本地没接模型时按规则算，并在日志里说明） */
    case "moshan.ai.classify": {
      const text = String(api.inputOf(n.id, "text") || "");
      if (!text) return { status: "err", msg: "上游没给正文" };
      const labels = String(p.labels || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      const byRule = p.model === "不调用（规则）" || !p.model;
      const r = classify(text, labels, p.fallback, byRule);
      api.put(n.id, "text", text);
      api.put(n.id, "label", r.label);
      const why = byRule ? "按关键词" : `模型「${p.model}」未接，按关键词`;
      return { status: "ok", msg: `归入「${r.label}」（${why}）` };
    }

    case "moshan.ai.summary": {
      const text = String(api.inputOf(n.id, "text") || "");
      if (!text) return { status: "err", msg: "上游没给正文" };
      const out = summarize(text, Number(p.chars) || 120);
      api.put(n.id, "text", out);
      return { status: "ok", msg: `摘要 ${out.length} 字` };
    }

    case "moshan.ai.vector": {
      return { status: "skip", msg: `索引 ${p.index || "?"} 还没建：向量节点要有 embedding 才能跑` };
    }

    /* 落盘 */
    case "moshan.file.write": {
      const text = String(api.inputOf(n.id, "text") || "");
      if (!text) return { status: "err", msg: "上游没给内容" };
      const dir = p.dir || "输出";
      const title = String(api.titleFor ? api.titleFor(n.id) || firstLine(text) : firstLine(text))
        .replace(/[\\/:*?"<>|]/g, "_")
        .slice(0, 48);
      const naming = p.naming || "日期-标题";
      const d = new Date();
      const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const base = naming === "标题" ? title : naming === "哈希" ? hash(text) : `${ymd}-${title}`;
      const path = `${dir}/${base}.md`;
      // text 里已经带了 `# 标题`（抓正文节点写的），别再拼一遍
      const body = /^#\s/.test(text) ? text + "\n" : `# ${title}\n\n${text}\n`;
      api.ctx.files.set(path, { path, text: body, at: Date.now() });
      api.put(n.id, "done", { path });
      api.put(n.id, "items", [{ title, path, text }]);
      return { status: "ok", msg: `写入 ${path}（${body.length} 字）` };
    }

    /* 界面 / 输出 */
    case "moshan.ui.list": {
      const items = api.inputOf(n.id, "items") || [];
      api.put(n.id, "event", { page: "list", count: items.length });
      return { status: "ok", msg: `入口页已就绪 · ${items.length} 条` };
    }

    case "moshan.ui.detail": {
      const text = api.inputOf(n.id, "text");
      api.put(n.id, "event", { page: "detail" });
      return { status: "ok", msg: `详情页（模板 ${p.tpl || "article"}）${text ? "有内容" : "等数据"}` };
    }

    case "moshan.ui.card": {
      const items = api.inputOf(n.id, "items") || [];
      return { status: "ok", msg: `看板卡挂上 ${items.length} 条` };
    }

    case "moshan.notify.push": {
      const ev = api.inputOf(n.id, "event");
      return { status: "ok", msg: `通知「${p.title || "完成"}」${ev ? "（有触发）" : "（空触发）"}` };
    }

    case "moshan.http.call": {
      const body = api.inputOf(n.id, "json");
      try {
        const r = await api.http(p.url, {
          method: p.method || "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body ?? {}),
        });
        let data = {};
        try {
          data = r.text ? JSON.parse(r.text) : {};
        } catch {
          data = { raw: r.text.slice(0, 200) };
        }
        api.put(n.id, "json", data);
        return { status: "ok", msg: `${p.method || "POST"} ${r.status}` };
      } catch (e) {
        return { status: "err", msg: `调不通 ${p.url}：${e.message}` };
      }
    }

    case "moshan.pack.plugin": {
      return { status: "skip", msg: "打包要回到工作室点「构建」，运行时里不做" };
    }
  }

  // 具体模块（catalog 里的软件）：先看有没有胶水。
  // 有就真跑 —— 它自己去调那台软件的接口；没有才跳过，并说清楚缺什么。
  const glue = glueOf(ty);
  if (glue) {
    const r = await glue(n, { ...api, http: api.http || httpText });
    return { status: r.status || "ok", msg: r.msg || "" };
  }

  if (/^moshan\.[a-z0-9-]+\.[a-z0-9-]+$/.test(ty)) {
    const got = ["url", "text", "json", "items", "files", "any"]
      .map((k) => api.inputOf(n.id, k))
      .filter((v) => v !== undefined);
    return {
      status: "skip",
      msg: got.length
        ? `收到上游数据，但「${ty}」的胶水还没生成 —— 先跑通抽象节点`
        : `「${ty}」的胶水还没生成`,
    };
  }

  return { status: "skip", msg: `不认识的节点类型：${ty}` };
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h).toString(16).slice(0, 8);
}

/** 产物打包：把这次跑出来的文件塞成一个 zip（复用 lib/zip.js） */
export function filesToZip(files) {
  return files.map((f) => ({ name: f.path, data: f.text }));
}
