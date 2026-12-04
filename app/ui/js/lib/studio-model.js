// studio-model.js —— 工作室的模型层。**不含任何 DOM**，这样 CLI（tools/studio.mjs）
// 能直接 import 它，人点界面和 AI 走命令行走的是同一套校验、同一套构建。
//
// 一份工程就是 project.json：
//   { spec, id, name, goal, port, nodes[], edges[], ui{}, created, updated }
// 节点 { id, t, ty, x, y, params }，边 { id, from:"n.port", to:"m.port", kind }
// 边只有两种：data（传值）、event（上游做完触发下游，不传数据）。

import { libOf, typeHint, isConcrete } from "../../data/modules.js";
import { glueOf } from "./glue/all.js";

export const SPEC = "studio/2.0";
export const NODE_W = 170;
export const HD_H = 34;
export const ROW_H = 22;
export const PORT_R = 5.5;

/* ── id ─────────────────────────────────────────────────── */

export function uid(prefix = "n") {
  const rnd = Math.random().toString(36).slice(2, 6);
  return prefix + rnd;
}

export function slugify(name, fallback = "app") {
  const s = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, "-")
    .replace(/[\u4e00-\u9fa5]/g, "")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return (s || fallback).slice(0, 40);
}

/** 中文名转不出 ascii 时，别全落到 "app"：用名字的短哈希兜住，
    这样两个叫「阅读台」「看图」的工程不会互相覆盖。 */
export function idFromName(name) {
  const s = slugify(name, "");
  if (s.length >= 2) return s;
  let h = 0;
  for (const ch of String(name || "app")) h = (h * 31 + ch.codePointAt(0)) | 0;
  return "app-" + Math.abs(h).toString(36).slice(0, 4);
}

/* ── 建工程 ─────────────────────────────────────────────── */

export function newProject(name = "未命名工程") {
  const now = new Date().toISOString();
  return {
    spec: SPEC,
    id: idFromName(name),
    name,
    goal: "",
    port: 8790,
    nodes: [],
    edges: [],
    ui: { entry: null, theme: "light" },
    created: now,
    updated: now,
  };
}

/** 示例工程：链接 → 抓正文 → AI 分类 → 写文件，写完刷新列表。
    选它当默认是因为它把四种节点都占上了：源、处理、AI、落盘 + 一个界面。 */
export function seedProject() {
  const p = newProject("阅读台");
  p.id = "read-desk";
  p.goal = "把收件箱里的链接抓成正文，按主题分好，落到 08-阅读 并在列表里看";
  p.port = 8790;
  // 间距 210 而不是 280：五个节点横排要能一屏放得下，否则一进来就得缩到 60%，
  // 字小到看不清 —— 那还不如让人自己拖。
  p.nodes = [
    { id: "src", t: "收件箱链接", ty: "moshan.url.inbox", x: 50, y: 70, params: { dir: "07-收件箱", watch: true } },
    { id: "grab", t: "抓正文", ty: "moshan.article.fetch", x: 260, y: 70, params: { keepImg: true, minChars: 300 } },
    {
      id: "tag",
      t: "AI 分类",
      ty: "moshan.ai.classify",
      x: 470,
      y: 70,
      params: { labels: "技术,产品,其他", model: "本地 qwen", fallback: "归入其他" },
    },
    { id: "save", t: "写文件", ty: "moshan.file.write", x: 680, y: 70, params: { dir: "08-阅读", naming: "日期-标题" } },
    { id: "ui", t: "列表页", ty: "moshan.ui.list", x: 470, y: 260, params: { bind: "save.items", entry: true } },
  ];
  p.edges = [
    { id: "e1", from: "src.url", to: "grab.url", kind: "data" },
    { id: "e2", from: "grab.text", to: "tag.text", kind: "data" },
    { id: "e3", from: "tag.text", to: "save.text", kind: "data" },
    { id: "e4", from: "save.items", to: "ui.items", kind: "data" },
  ];
  p.ui.entry = "ui";
  return p;
}

/* ── 查询 ───────────────────────────────────────────────── */

export const nodeOf = (proj, id) => proj.nodes.find((n) => n.id === id) || null;

export function portsOf(ty) {
  const d = libOf(ty);
  return { ins: (d && d.ins) || [], outs: (d && d.outs) || [] };
}

/** 节点卡片的高度：端口行数决定。画布与 fitView 共用，免得两处算法打架。 */
export function nodeHeight(ty) {
  const d = libOf(ty);
  if (!d) return HD_H + 12 + ROW_H + 10;
  const rows = Math.max(d.ins.length, d.outs.length, 1);
  return HD_H + 12 + rows * ROW_H + 10;
}

/* ── 连线 ───────────────────────────────────────────────── */

/** 类型能不能接。any 两边都放行；其余必须同名 —— 宁可当场拒，也不要跑起来才炸。 */
export function canConnect(fromType, toType) {
  if (fromType === toType) return true;
  if (fromType === "any" || toType === "any") return true;
  return false;
}

/**
 * 试连一条。返回 { ok, edge?, error? }，**不改工程** —— 调用方决定要不要落。
 * 规则：不能自连；类型必须匹配；一个输入口只接一条（新的顶掉旧的）。
 */
export function tryConnect(proj, from, to) {
  if (!from || !to) return { ok: false, error: "端口不存在" };
  if (from.n === to.n) return { ok: false, error: "同一个节点自己连自己，跳过" };
  if (from.dir === to.dir) return { ok: false, error: "两个端口方向相同，接不上" };
  // 允许从输入口往输出口反着拉，归一成 out → in
  const a = from.dir === "out" ? from : to;
  const b = from.dir === "out" ? to : from;
  if (!canConnect(a.t, b.t)) {
    return {
      ok: false,
      error: `接不上：${a.t}（${typeHint(a.t)}）→ ${b.t}（${typeHint(b.t)}），中间缺一步转换`,
    };
  }
  const fromKey = a.n + "." + a.p;
  const toKey = b.n + "." + b.p;
  if (proj.edges.some((e) => e.from === fromKey && e.to === toKey)) {
    return { ok: false, error: "这两根已经连过了" };
  }
  const edge = {
    id: uid("e"),
    from: fromKey,
    to: toKey,
    kind: a.t === "event" ? "event" : "data",
  };
  return { ok: true, edge, replaces: proj.edges.filter((e) => e.to === toKey).map((e) => e.id) };
}

/** 落一条边（先摘掉同一个输入口上旧的） */
export function applyConnect(proj, edge, replaces = []) {
  if (replaces.length) proj.edges = proj.edges.filter((e) => !replaces.includes(e.id));
  proj.edges.push(edge);
  proj.updated = new Date().toISOString();
  return edge;
}

export function removeNode(proj, id) {
  proj.nodes = proj.nodes.filter((n) => n.id !== id);
  proj.edges = proj.edges.filter((e) => !e.from.startsWith(id + ".") && !e.to.startsWith(id + "."));
  if (proj.ui && proj.ui.entry === id) proj.ui.entry = null;
  proj.updated = new Date().toISOString();
}

export function removeEdge(proj, id) {
  proj.edges = proj.edges.filter((e) => e.id !== id);
  proj.updated = new Date().toISOString();
}

/* ── 校验 ───────────────────────────────────────────────── */

/**
 * 返回问题列表：{ level:'error'|'warn', msg, node?, edge? }
 * error 会挡住运行；warn 只提示（比如「还没定入口页」）。
 */
export function validate(proj) {
  const out = [];
  const seen = new Set();

  for (const n of proj.nodes) {
    if (seen.has(n.id)) out.push({ level: "error", msg: `节点 id 重复：${n.id}`, node: n.id });
    seen.add(n.id);
    const d = libOf(n.ty);
    if (!d) {
      out.push({ level: "error", msg: `「${n.t}」用的类型 ${n.ty} 不在模块库里 —— 可能来自更新过的 catalog`, node: n.id });
    }
  }

  // 输入没接
  for (const n of proj.nodes) {
    const d = libOf(n.ty);
    if (!d) continue;
    for (const [p] of d.ins) {
      const hit = proj.edges.some((e) => e.to === n.id + "." + p);
      if (!hit) out.push({ level: "error", msg: `「${n.t}」的 ${p} 还没接上 —— 它会拿不到数据`, node: n.id });
    }
  }

  // 输出没人用。多输出的节点只要有一路被用就算用上了：
  // 分类节点同时吐 text 和 label，只接 text 是正常写法。
  for (const n of proj.nodes) {
    const d = libOf(n.ty);
    if (!d) continue;
    if (d.outs.length === 0) continue;
    const isEntry = (n.params && n.params.entry) || proj.ui.entry === n.id;
    if (isEntry) continue;
    const used = d.outs.some(([p]) => proj.edges.some((e) => e.from === n.id + "." + p));
    if (!used) out.push({ level: "warn", msg: `「${n.t}」的输出没人接 —— 算出来就扔了`, node: n.id });
  }

  // 边两端是否真的存在，类型是否还对得上（导入的旧工程可能对不上）
  for (const e of proj.edges) {
    const [fn, fp] = e.from.split(".");
    const [tn, tp] = e.to.split(".");
    const f = nodeOf(proj, fn);
    const t = nodeOf(proj, tn);
    if (!f || !t) {
      out.push({ level: "error", msg: `连线 ${e.from} → ${e.to} 有一端不存在`, edge: e.id });
      continue;
    }
    const fd = libOf(f.ty);
    const td = libOf(t.ty);
    const fo = fd && fd.outs.find(([p]) => p === fp);
    const ti = td && td.ins.find(([p]) => p === tp);
    if (!fo || !ti) {
      out.push({ level: "error", msg: `连线 ${e.from} → ${e.to} 指向了不存在的端口`, edge: e.id });
    } else if (!canConnect(fo[1], ti[1])) {
      out.push({ level: "error", msg: `连线 ${f.t}.${fp}（${fo[1]}）→ ${t.t}.${tp}（${ti[1]}）类型不匹配`, edge: e.id });
    }
  }

  // 数据流有环
  const adj = new Map();
  for (const e of proj.edges) {
    if (e.kind !== "data") continue;
    const [f] = e.from.split(".");
    const [t] = e.to.split(".");
    if (!adj.has(f)) adj.set(f, []);
    adj.get(f).push(t);
  }
  const mark = new Map();
  const dfs = (id) => {
    if (mark.get(id) === 1) return true;
    if (mark.get(id) === 2) return false;
    mark.set(id, 1);
    for (const nx of adj.get(id) || []) if (dfs(nx)) return true;
    mark.set(id, 2);
    return false;
  };
  for (const n of proj.nodes) {
    if (dfs(n.id)) {
      out.push({ level: "error", msg: "数据流里有环 —— 会一直转，接不出来" });
      break;
    }
  }

  // 入口页
  const hasEntry = proj.nodes.some((n) => proj.ui.entry === n.id || (n.params && n.params.entry));
  if (proj.nodes.length && !hasEntry) {
    out.push({ level: "warn", msg: "还没有入口页 —— 装好之后点开是空的，得有一个节点当入口" });
  }

  return out;
}

export const errorsOf = (issues) => issues.filter((i) => i.level === "error");
export const isRunnable = (proj) => errorsOf(validate(proj)).length === 0;

/* ── 拓扑序 ─────────────────────────────────────────────── */

/** 按边算入度，先跑没有上游的。有环时把剩下的按原顺序补上，不丢节点。 */
export function topoOrder(proj) {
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

/** 从某个节点出发，向上游找「它的数据从哪来」，给运行时和 AI 通道用 */
export function upstreamOf(proj, id) {
  const byTo = new Map();
  for (const e of proj.edges) {
    const [t] = e.to.split(".");
    if (!byTo.has(t)) byTo.set(t, []);
    byTo.get(t).push(e.from.split(".")[0]);
  }
  const seen = new Set();
  const walk = (n) => {
    for (const up of byTo.get(n) || []) {
      if (seen.has(up)) continue;
      seen.add(up);
      walk(up);
    }
  };
  walk(id);
  return [...seen];
}

/* ── AI 通道：只给一块 ───────────────────────────────────── */

/**
 * 选中范围 → 交给 AI 的最小 JSON。
 * node:<id> 只给这个节点 + 端口 + 它的邻居；scene 只给目录级清单。
 * 这是「省 token」的全部秘密：不是压缩，是**不给它看别的**。
 */
export function subgraph(proj, select = "scene:main", depth = 1) {
  if (select.startsWith("node:")) {
    const id = select.slice(5);
    const n = nodeOf(proj, id);
    if (!n) return { select, error: "没有这个节点" };
    const d = libOf(n.ty);
    const near = proj.edges
      .filter((e) => e.from.startsWith(id + ".") || e.to.startsWith(id + "."))
      .map((e) => ({ from: e.from, to: e.to, kind: e.kind }));
    const out = {
      select,
      depth,
      node: { id: n.id, t: n.t, ty: n.ty, params: n.params || {} },
      ports: {
        in: ((d && d.ins) || []).map(([name, type]) => ({ name, type })),
        out: ((d && d.outs) || []).map(([name, type]) => ({ name, type })),
      },
      edges: near,
    };
    if (depth > 1) {
      const up = upstreamOf(proj, id);
      out.upstream = up.map((x) => {
        const m = nodeOf(proj, x);
        return m ? { id: m.id, t: m.t, ty: m.ty } : { id: x };
      });
    }
    return out;
  }
  return {
    select: "scene:main",
    name: proj.name,
    goal: proj.goal || "",
    counts: { nodes: proj.nodes.length, edges: proj.edges.length },
    nodes: proj.nodes.map((n) => ({ id: n.id, t: n.t, ty: n.ty })),
  };
}

/** 粗估 token。JSON 里中文与符号混排，实测约 3–4 字符/token，取 3.5。 */
export function estimateTokens(text) {
  return Math.round(String(text).length / 3.5);
}

/* ── 构建：工程 → 可安装的插件包 ─────────────────────────── */

function entryNode(proj) {
  return proj.nodes.find((n) => proj.ui.entry === n.id || (n.params && n.params.entry)) || proj.nodes[0] || null;
}

/**
 * 生成插件包的文件清单（不落盘，交给调用方决定写哪）。
 * 产物是一个真能跑的插件：python 标准库起 HTTP，ui/ 是数据浏览器。
 * 为什么不是「生成一堆代码」：现在的节点还是声明式的，生成胶水代码需要
 * 每个模块的真实 API。先把**骨架 + 数据契约**定下来，胶水逐个补。
 */
export function buildPackage(proj, opts = {}) {
  const id = proj.id || slugify(proj.name);
  const port = opts.port || proj.port || 8790;
  const entry = entryNode(proj);
  const order = topoOrder(proj);
  const issues = validate(proj);
  const errs = errorsOf(issues);

  const plugin = {
    schema: "moshan.plugin/1",
    id,
    name: proj.name,
    version: opts.version || "0.1.0",
    summary: proj.goal || `${proj.nodes.length} 个节点的流程`,
    category: "studio",
    group: "plugin",
    kind: "service",
    entry: "run.command",
    port,
    url: `http://127.0.0.1:${port}/`,
    ping: "/api/ping",
    open: "embed",
    nav: { show: true, group: "plugin", order: 60 },
    generated_by: "moshan-studio",
    generated_at: new Date().toISOString(),
  };

  const graph = {
    spec: SPEC,
    id,
    name: proj.name,
    goal: proj.goal || "",
    entry: entry ? entry.id : null,
    order,
    // wired = 这个节点在工作室里能真跑（有胶水）。构建出的服务端还不执行图，
    // 但至少要让人一眼看出「哪些是真的接了接口」。
    nodes: proj.nodes.map((n) => ({ ...n, wired: !!glueOf(n.ty) })),
    edges: proj.edges.map((e) => ({ ...e })),
    issues,
  };

  const files = [
    { name: "plugin.json", data: JSON.stringify(plugin, null, 1) + "\n" },
    { name: "graph.json", data: JSON.stringify(graph, null, 1) + "\n" },
    { name: "project.json", data: JSON.stringify(proj, null, 1) + "\n" },
    { name: "run.command", data: runCommand(id) },
    { name: "run.py", data: runPy() },
    { name: "ui/index.html", data: uiHtml(proj, graph) },
    { name: "README.md", data: readme(proj, graph, issues) },
  ];
  return { id, port, files, issues, entry, graph };
}

function runCommand(id) {
  return `#!/bin/sh
# 墨山工作室生成：起这个插件的服务。
# 只用 python3 标准库，不需要装任何东西。
cd "$(dirname "$0")" || exit 1
exec python3 run.py "$@"
`;
}

function runPy() {
  return `#!/usr/bin/env python3
"""墨山工作室生成的服务端（零依赖）。

只做三件事：
  /            静态托管 ui/（数据浏览器）
  /api/ping    中台探活用
  /api/graph   把 graph.json 原样给界面（节点、连线、上次校验结果）

节点真正干活的部分还没生成：现在的节点是声明式的（「抓正文」「AI 分类」），
要变成可执行代码，得按模块的真实接口逐个接。这一步留在 graph.json 里，
改一个节点不用重新生成服务端。
"""
import json
import os
import sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.join(HERE, "ui")
PORT = int(os.environ.get("MOSHAN_STUDIO_PORT") or 0)


def graph_bytes():
    with open(os.path.join(HERE, "graph.json"), "rb") as f:
        return f.read()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=UI, **kw)

    def do_GET(self):
        if self.path.startswith("/api/ping"):
            body = json.dumps({"ok": True, "app": "studio", "nodes": len(json.loads(graph_bytes())["nodes"])}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path.startswith("/api/graph"):
            body = graph_bytes()
            self.send_response(200)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("cache-control", "no-store")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\\n" % (self.address_string(), fmt % args))


def main():
    port = PORT
    if not port:
        pj = json.load(open(os.path.join(HERE, "plugin.json"), encoding="utf-8"))
        port = int(pj.get("port") or 8790)
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(json.dumps({"ok": True, "port": port, "url": "http://127.0.0.1:%d/" % port}), flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
`;
}

function uiHtml(proj, graph) {
  const data = JSON.stringify(graph).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(proj.name)}</title>
<style>
:root{--canvas:#f7f6f2;--surface:#fffefb;--line:#e4e0d6;--ink:#1a1a18;--ink-2:#4a4741;
  --ink-3:#7a7569;--brass:#b08b3a;--brass-ink:#7d5f1d;--moss:#2f6f4e;--clay:#b0472e;
  --mono:ui-monospace,SFMono-Regular,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--ink);
  font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
header{display:flex;align-items:center;gap:10px;padding:14px 18px;background:var(--surface);
  border-bottom:1px solid var(--line);position:sticky;top:0}
h1{font-size:15px;margin:0;font-weight:650}
.sub{color:var(--ink-3);font-size:12px}
.wrap{padding:18px;max-width:900px;margin:0 auto}
.card{background:var(--surface);border:1px solid var(--line);border-radius:10px;
  padding:14px 16px;margin-bottom:12px}
.card h2{font-size:11px;letter-spacing:.06em;color:var(--ink-3);margin:0 0 10px;font-weight:600}
.row{display:flex;align-items:center;gap:9px;padding:7px 0;border-bottom:1px solid #f0ece2}
.row:last-child{border-bottom:0}
.dot{width:7px;height:7px;border-radius:50%;background:var(--brass);flex:none}
.nm{font-weight:550}
.ty{font:11px/1 var(--mono);color:var(--ink-3);margin-left:auto}
.kv{display:grid;grid-template-columns:auto 1fr;gap:7px 14px;font-size:12.5px}
.kv dt{color:var(--ink-3)}
.kv dd{margin:0;font-family:var(--mono);font-size:12px}
.bad{color:var(--clay)}
.ok{color:var(--moss)}
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(proj.name)}</h1>
  <span class="sub">${escapeHtml(proj.goal || "")}</span>
</header>
<div class="wrap">
  <div class="card"><h2>流程</h2><div id="nodes"></div></div>
  <div class="card"><h2>这份软件</h2>
    <dl class="kv">
      <dt>节点</dt><dd id="kNodes"></dd>
      <dt>连线</dt><dd id="kEdges"></dd>
      <dt>入口</dt><dd id="kEntry"></dd>
      <dt>校验</dt><dd id="kCheck"></dd>
    </dl>
  </div>
  <div class="card"><h2>说明</h2>
    <p style="margin:0;color:var(--ink-2);font-size:12.5px;line-height:1.7">
      这个界面由墨山工作室生成：左边这张图就是软件的全部定义，
      <code>graph.json</code> 是它的数据契约。要改行为，回工作室改节点，再构建一次。
    </p>
  </div>
</div>
<script id="graph" type="application/json">${data}</script>
<script>
const G = JSON.parse(document.getElementById('graph').textContent);
const errs = (G.issues || []).filter(i => i.level === 'error');
document.getElementById('nodes').innerHTML = G.order.map(id => {
  const n = G.nodes.find(x => x.id === id) || {};
  return '<div class="row"><i class="dot"></i><span class="nm">' + esc(n.t || id) +
    '</span><span class="ty">' + esc(n.ty || '') + '</span></div>';
}).join('') || '<div class="row" style="color:#7a7569">还没有节点</div>';
document.getElementById('kNodes').textContent = G.nodes.length;
document.getElementById('kEdges').textContent = G.edges.length;
document.getElementById('kEntry').textContent = G.entry || '—';
const c = document.getElementById('kCheck');
c.textContent = errs.length ? errs.length + ' 个问题' : '通过';
c.className = errs.length ? 'bad' : 'ok';
function esc(s){ return String(s).replace(/[&<>"]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m])); }
</script>
</body>
</html>
`;
}

function readme(proj, graph, issues) {
  const errs = errorsOf(issues);
  const wiredList = (graph.nodes || [])
    .filter((n) => n.wired)
    .map((n) => n.t)
    .join("、");
  return `# ${proj.name}

由墨山工作室（moshan-studio）从一张节点图生成。

- 节点 ${proj.nodes.length} 个，连线 ${proj.edges.length} 条
- 入口：${graph.entry || "（未定）"}
- 端口：${proj.port}
- 校验：${errs.length ? errs.length + " 个错误" : "通过"}

## 怎么跑

\`\`\`sh
./run.command        # 或 python3 run.py
\`\`\`

然后打开 http://127.0.0.1:${proj.port}/

## 文件

| 文件 | 是什么 |
|---|---|
| \`plugin.json\` | 插件清单，中台按它登记 |
| \`graph.json\` | 节点图（软件的定义） |
| \`project.json\` | 工作室里的原始工程，拖回画布能继续改 |
| \`run.py\` | 零依赖服务端：静态托管 ui/ + /api/ping + /api/graph |
| \`ui/index.html\` | 数据浏览器 |

## 还没生成的

这张图在**工作室里能真跑**：${wiredList || "（没有接胶水的节点）"}。
但生成出来的 \`run.py\` 还不执行图 —— 它只托管界面和把 graph.json 给出去。
要让装好的插件自己也按图干活，得把执行器搬进服务端（同一套胶水，换语言实现）。

\`graph.json\` 里每个节点带 \`wired\` 字段，标着它有没有接真实接口。
`;
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));
}

/* ── 序列化 / 反序列化 ──────────────────────────────────── */

export function clone(proj) {
  return JSON.parse(JSON.stringify(proj));
}

/** 导入时把不合规的地方兜住：缺字段补上，多余字段丢掉，id 冲突重编。 */
export function normalize(raw) {
  if (!raw || typeof raw !== "object") throw new Error("不是一份工程");
  const p = newProject(raw.name || "导入的工程");
  p.id = raw.id ? slugify(raw.id, p.id) : p.id;
  p.name = raw.name || p.name;
  p.goal = raw.goal || "";
  p.port = Number(raw.port) || 8790;
  p.created = raw.created || p.created;
  p.updated = new Date().toISOString();
  const ids = new Set();
  p.nodes = (Array.isArray(raw.nodes) ? raw.nodes : [])
    .filter((n) => n && n.ty)
    .map((n) => {
      let id = String(n.id || uid());
      while (ids.has(id)) id = uid();
      ids.add(id);
      return {
        id,
        t: String(n.t || (libOf(n.ty) || {}).t || n.ty),
        ty: String(n.ty),
        x: Number(n.x) || 0,
        y: Number(n.y) || 0,
        params: n.params && typeof n.params === "object" ? n.params : {},
      };
    });
  p.edges = (Array.isArray(raw.edges) ? raw.edges : [])
    .filter((e) => e && typeof e.from === "string" && typeof e.to === "string")
    .map((e) => ({
      id: String(e.id || uid("e")),
      from: e.from,
      to: e.to,
      kind: e.kind === "event" ? "event" : "data",
    }))
    // 端点不存在的边直接丢掉，免得画布上挂一根指向虚空的线
    .filter((e) => ids.has(e.from.split(".")[0]) && ids.has(e.to.split(".")[0]));
  p.ui = { entry: null, theme: "light", ...(raw.ui || {}) };
  if (p.ui.entry && !ids.has(p.ui.entry)) p.ui.entry = null;
  return p;
}

/** 工程摘要，给「工程列表」用 —— 不读全图，只读能画一张卡的信息 */
export function summary(proj) {
  const issues = validate(proj);
  return {
    id: proj.id,
    name: proj.name,
    goal: proj.goal || "",
    nodes: proj.nodes.length,
    edges: proj.edges.length,
    errors: errorsOf(issues).length,
    warns: issues.length - errorsOf(issues).length,
    updated: proj.updated,
    concrete: proj.nodes.filter((n) => isConcrete(n.ty)).length,
  };
}
