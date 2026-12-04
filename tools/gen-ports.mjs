#!/usr/bin/env node
// gen-ports.mjs —— 把 catalog 里的 54 条能力 / 63 个软件 / 99 个模块，
// 变成工作室画布能用的「带类型端口的节点」。
//
// 为什么要有这一步：catalog 说的是「这台软件能干什么」，画布需要的是
// 「它的入口吃什么、出口吐什么」。缺了端口，节点就只能一个个手写，
// 99 个模块补一遍就是 99 次重复劳动，而且改一次能力口径要跟着改 99 处。
//
// 用法：node tools/gen-ports.mjs [--check]
//   产出  app/ui/data/modules.gen.js
//   同时写 catalog/ports.json（CLI / MCP / 别的语言也要用同一份口径）
//   --check 只比对不落盘，退出码 1 表示产物过期（给 CI / 提交前用）

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = path.join(ROOT, "catalog", "moshan-catalog.json");
const OUT_JS = path.join(ROOT, "app", "ui", "data", "modules.gen.js");
const OUT_JSON = path.join(ROOT, "catalog", "ports.json");

/* ── 能力 → 端口口径 ────────────────────────────────────────
   一条能力在两个方向上的类型。没列出的能力按「any → any」处理：
   宁可放过，也不要把还没想清楚的能力钉死成错的类型。
   类型词表与画布一致：url / text / json / items / files / rows / event / scene / any */
const PORTS = {
  "media.download":    { in: [["url", "url"]],                out: [["files", "files"], ["items", "items"]] },
  "media.library":     { in: [["files", "files"]],            out: [["items", "items"]] },
  "media.stream":      { in: [["items", "items"]],            out: [["event", "event"]] },
  "media.transcode":   { in: [["files", "files"]],            out: [["files", "files"]] },
  "media.music":       { in: [["files", "files"]],            out: [["items", "items"]] },

  "note.store":        { in: [["text", "text"]],              out: [["items", "items"]] },
  "note.edit":         { in: [["text", "text"]],              out: [["text", "text"]] },
  "note.search":       { in: [["text", "text"]],              out: [["items", "items"]] },
  "search.fulltext":   { in: [["text", "text"]],              out: [["items", "items"]] },

  "db.relational":     { in: [["json", "json"]],              out: [["rows", "rows"]] },
  "cache.kv":          { in: [["json", "json"]],              out: [["json", "json"]] },
  "storage.object":    { in: [["files", "files"]],            out: [["url", "url"]] },
  "auth.vault":        { in: [["text", "text"]],              out: [["json", "json"]] },
  "analytics.stats":   { in: [["event", "event"]],            out: [["rows", "rows"]] },

  "news.fetch":        { in: [["url", "url"]],                out: [["text", "text"], ["items", "items"]] },
  "news.digest":       { in: [["items", "items"]],            out: [["items", "items"]] },

  "ai.usage":          { in: [["event", "event"]],            out: [["rows", "rows"]] },
  "automation.glue":   { in: [["any", "any"]],                out: [["any", "any"]] },

  "dev.runtime":       { in: [],                              out: [["event", "event"]] },
  "dev.build":         { in: [["files", "files"]],            out: [["files", "files"]] },
  "ai.protocol":       { in: [["json", "json"]],              out: [["json", "json"]] },
  "dev.vcs":           { in: [["files", "files"]],            out: [["event", "event"]] },

  "sys.diagnose":      { in: [],                              out: [["json", "json"]] },
  "sys.mount":         { in: [],                              out: [["files", "files"]] },
  "os.distro":         { in: [],                              out: [["event", "event"]] },
  "doc.office":        { in: [["text", "text"]],              out: [["files", "files"]] },

  "remote.desktop":    { in: [["url", "url"]],                out: [["event", "event"]] },
  "net.overlay":       { in: [["url", "url"]],                out: [["url", "url"]] },
  "net.transfer":      { in: [["files", "files"]],            out: [["url", "url"]] },

  "ui.overlay":        { in: [["items", "items"]],            out: [["event", "event"]] },
  "file.shelf":        { in: [["files", "files"]],            out: [["files", "files"]] },
  "ops.monitor":       { in: [],                              out: [["rows", "rows"]] },

  "ai.agent":          { in: [["text", "text"]],              out: [["text", "text"]] },
  "ai.skill":          { in: [["text", "text"]],              out: [["text", "text"]] },
  "ai.local":          { in: [["text", "text"]],              out: [["text", "text"]] },
  "ai.client":         { in: [["text", "text"]],              out: [["text", "text"]] },
  "ai.model":          { in: [],                              out: [["event", "event"]] },
  "ai.inference":      { in: [["text", "text"]],              out: [["text", "text"]] },

  "geo.map":           { in: [["json", "json"]],              out: [["items", "items"]] },

  "kb.ingest":         { in: [["files", "files"]],            out: [["items", "items"]] },
  "kb.chunk":          { in: [["items", "items"]],            out: [["items", "items"]] },
  "kb.rag":            { in: [["text", "text"]],              out: [["items", "items"]] },
  "kb.fulltext":       { in: [["text", "text"]],              out: [["items", "items"]] },
  "kb.graph":          { in: [["text", "text"]],              out: [["items", "items"]] },
  "kb.file":           { in: [["files", "files"]],            out: [["text", "text"]] },
  "kb.agentic":        { in: [["text", "text"]],              out: [["text", "text"]] },
  "kb.inject":         { in: [["items", "items"]],            out: [["text", "text"]] },
  "kb.manage":         { in: [],                              out: [["json", "json"]] },

  "hw.display":        { in: [["text", "text"]],              out: [["event", "event"]] },
  "hw.eink":           { in: [["text", "text"]],              out: [["event", "event"]] },
  "hw.node":           { in: [],                              out: [["json", "json"]] },
  "hw.npu":            { in: [["text", "text"]],              out: [["text", "text"]] },
  "hw.switch":         { in: [],                              out: [["event", "event"]] },
  "hw.storage":        { in: [["files", "files"]],            out: [["files", "files"]] },
};

/* ── 能力 → 画布分组 ────────────────────────────────────────
   不按 catalog 的 17 个分组照搬：那 17 个是「这台机器上有哪类软件」，
   画布要的是「我在做软件的哪一段」。所以合并成 8 段。 */
const GROUP = {
  "news.fetch": "数据源", "sys.mount": "数据源", "kb.file": "数据源",
  "hw.storage": "数据源", "storage.object": "数据源",

  "news.digest": "采集", "media.download": "采集", "net.transfer": "采集",

  "note.edit": "处理", "doc.office": "处理", "media.transcode": "处理",
  "automation.glue": "处理", "dev.build": "处理", "cache.kv": "处理",
  "db.relational": "处理", "auth.vault": "处理", "analytics.stats": "处理",
  "ops.monitor": "处理", "dev.vcs": "处理", "ai.usage": "处理",

  "note.store": "知识库", "note.search": "知识库", "search.fulltext": "知识库",
  "kb.ingest": "知识库", "kb.chunk": "知识库", "kb.rag": "知识库",
  "kb.fulltext": "知识库", "kb.graph": "知识库", "kb.agentic": "知识库",
  "kb.inject": "知识库", "kb.manage": "知识库",

  "ui.overlay": "界面", "file.shelf": "界面", "media.stream": "界面",
  "media.library": "界面", "media.music": "界面", "hw.display": "界面",
  "hw.eink": "界面",

  "remote.desktop": "网络与系统", "net.overlay": "网络与系统",
  "sys.diagnose": "网络与系统", "os.distro": "网络与系统",
  "dev.runtime": "网络与系统", "hw.node": "网络与系统",
  "hw.switch": "网络与系统", "geo.map": "网络与系统",
};

/** 能力前缀兜底分组：新加的能力没进 GROUP 表也不会漏掉 */
function groupOf(cap) {
  if (GROUP[cap]) return GROUP[cap];
  if (cap.startsWith("ai.")) return "AI";
  if (cap.startsWith("kb.")) return "知识库";
  if (cap.startsWith("hw.")) return "网络与系统";
  if (cap.startsWith("media.")) return "界面";
  return "处理";
}

const ORDER = ["数据源", "采集", "处理", "AI", "知识库", "界面", "网络与系统"];

/* 模块专属参数：通用的（端口、数据目录）在 moduleNode 里生成，
   某个模块要额外几个键的写这里。键名要和胶水读的一致 —— 胶水读不到就退回默认。 */
const EXTRA = {
  "qbittorrent/torrent": [
    { k: "host", l: "地址", t: "text", v: "" },
    { k: "user", l: "账号", t: "text", v: "admin" },
    { k: "pass", l: "密码", t: "text", v: "" },
    { k: "waitSec", l: "等下载(s)", t: "num", v: 0 },
    { k: "hostDir", l: "本机目录", t: "text", v: "" },
  ],
};

/* 模块 → 节点。参数只取两样最常用的：端口、数据目录。
   其余配置项留着（`cfg`），等节点真跑起来再由构建器展开，不在画布上堆表单。 */
function moduleNode(entry, mod, caps) {
  const cap = mod.capability;
  const p = PORTS[cap] || { in: [["any", "any"]], out: [["any", "any"]] };
  const params = [];
  if (mod.port && mod.port.port) {
    params.push({ k: "port", l: "端口", t: "num", v: mod.port.port });
  }
  if (mod.shared && mod.shared.container) {
    params.push({ k: "dir", l: "数据目录", t: "text", v: mod.shared.container });
  }
  for (const e of EXTRA[entry.id + "/" + mod.id] || []) params.push({ ...e });
  return {
    t: mod.label || entry.name,
    ty: "moshan." + entry.id + "." + mod.id,
    ins: p.in.map((x) => [x[0], x[1]]),
    outs: p.out.map((x) => [x[0], x[1]]),
    params,
    cap,
    src: entry.id + "/" + mod.id,
    note: mod.note || "",
    capLabel: caps[cap] || cap,
  };
}

function js(v) {
  return JSON.stringify(v);
}

async function main() {
  const check = process.argv.includes("--check");
  const cat = JSON.parse(await readFile(CATALOG, "utf8"));
  const caps = Object.fromEntries((cat.capabilities || []).map((c) => [c.id, c.label]));

  const buckets = new Map(ORDER.map((g) => [g, []]));
  let n = 0;
  const portTable = {};

  for (const entry of cat.entries || []) {
    for (const mod of entry.modules || []) {
      if (!mod.capability) continue;
      if (!portTable[mod.capability]) {
        const p = PORTS[mod.capability] || { in: [["any", "any"]], out: [["any", "any"]] };
        portTable[mod.capability] = { in: p.in, out: p.out, label: caps[mod.capability] || "" };
      }
      const node = moduleNode(entry, mod, caps);
      const g = groupOf(mod.capability);
      if (!buckets.has(g)) buckets.set(g, []);
      buckets.get(g).push(node);
      n++;
    }
  }

  const groups = [...buckets.entries()]
    .filter(([, items]) => items.length)
    .map(([g, items]) => {
      items.sort((a, b) => a.cap.localeCompare(b.cap) || a.t.localeCompare(b.t, "zh"));
      return { g, items };
    });

  // 不写生成时间：--check 靠「产物与现算的一致」判断，多一个时间戳就永远不一致
  const lines = [];
  lines.push("// 由 tools/gen-ports.mjs 生成 —— 别手改，改 catalog 或生成器后重跑：");
  lines.push("//   node tools/gen-ports.mjs");
  lines.push("// 这一份是「具体软件模块」：每个模块一个节点，端口由它声明的能力决定。");
  lines.push("");
  lines.push(`export const GEN_META = ${js({
    entries: (cat.entries || []).length,
    caps: (cat.capabilities || []).length,
    modules: n,
  })};`);
  lines.push("");
  lines.push("export const GEN_GROUPS = [");
  for (const g of groups) {
    lines.push(`  { g: ${js(g.g)}, items: [`);
    for (const it of g.items) {
      lines.push(
        "    " +
          js({
            t: it.t,
            ty: it.ty,
            ins: it.ins,
            outs: it.outs,
            params: it.params,
            cap: it.cap,
            src: it.src,
          }) +
          ","
      );
    }
    lines.push("  ]},");
  }
  lines.push("];");
  lines.push("");

  const jsOut = lines.join("\n");
  const jsonOut = JSON.stringify({ ports: portTable }, null, 2) + "\n";

  if (check) {
    const [a, b] = await Promise.all([
      readFile(OUT_JS, "utf8").catch(() => ""),
      readFile(OUT_JSON, "utf8").catch(() => ""),
    ]);
    const stale = a !== jsOut || b !== jsonOut;
    console.log(stale ? "产物过期，需要重跑 gen-ports" : "产物是最新的");
    if (stale) process.exit(1);
    return;
  }

  await writeFile(OUT_JS, jsOut);
  await writeFile(OUT_JSON, jsonOut);
  console.log(
    `写好 ${path.relative(ROOT, OUT_JS)}：${groups.length} 组 / ${n} 个模块；` +
      `另写 ${path.relative(ROOT, OUT_JSON)}（${Object.keys(portTable).length} 条能力口径）`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
