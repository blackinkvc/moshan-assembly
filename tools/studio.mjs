#!/usr/bin/env node
// studio.mjs —— 工作室的命令行。AI 走这条，人走画布，改的是同一份 project.json。
//
// 设计只有一条铁律：**默认输出 JSON，不给客套话**。调它的是模型或脚本，
// 多一句「好的，我来帮你…」都是白烧 token。
//
//   node tools/studio.mjs list
//   node tools/studio.mjs get   --file p.json --select node:tag --depth 1
//   node tools/studio.mjs add   --file p.json --type moshan.ai.summary --at 620,360
//   node tools/studio.mjs connect --file p.json --from tag.text --to sum.text
//   node tools/studio.mjs patch --file p.json --json '{"ops":[...]}' [--dry]
//   node tools/studio.mjs validate --file p.json
//   node tools/studio.mjs build --file p.json --out ./.build
//   node tools/studio.mjs run   --file p.json [--out ./产物]
//
// 不带 --file 时：如果工作目录下有 project.json 就用它，否则在
// ~/Documents/Moshan/_工作台/studio/*/project.json 里找唯一的一份。

import { readFile, writeFile, mkdir, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL = path.join(HERE, "..", "app", "ui", "js", "lib", "studio-model.js");
const RUNNER = path.join(HERE, "..", "app", "ui", "js", "lib", "studio-run.js");

const {
  validate,
  errorsOf,
  topoOrder,
  tryConnect,
  applyConnect,
  removeNode,
  removeEdge,
  subgraph,
  estimateTokens,
  buildPackage,
  normalize,
  nodeOf,
  uid,
} = await import(MODEL);
const { libOf } = await import(path.join(HERE, "..", "app", "ui", "data", "modules.js"));
const { runProject } = await import(RUNNER);

/* ── 参数 ─────────────────────────────────────────────── */

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

function die(msg, code = 1) {
  process.stderr.write(typeof msg === "string" ? msg + "\n" : JSON.stringify(msg, null, 2) + "\n");
  process.exit(code);
}

function say(v) {
  process.stdout.write(JSON.stringify(v, null, 2) + "\n");
}

/* ── 找工程 ───────────────────────────────────────────── */

function studioHome() {
  return path.join(os.homedir(), "Documents", "Moshan", "_工作台", "studio");
}

async function resolveFile(a) {
  if (a.file && a.file !== true) return path.resolve(String(a.file));
  const local = path.resolve("project.json");
  if (existsSync(local)) return local;
  const root = studioHome();
  if (!existsSync(root)) die(`找不到工程：没有 ${local}，也没有 ${root}`);
  const found = [];
  for (const d of await readdir(root)) {
    const p = path.join(root, d, "project.json");
    if (existsSync(p)) found.push(p);
  }
  if (found.length === 1) return found[0];
  if (!found.length) die(`找不到工程：${root} 下没有 project.json`);
  die(`有 ${found.length} 份工程，用 --file 指定一份：\n` + found.map((f) => "  " + f).join("\n"));
}

async function load(file) {
  const text = await readFile(file, "utf8");
  try {
    return normalize(JSON.parse(text));
  } catch (e) {
    die(`${file} 读不了：${e.message}`);
  }
}

async function save(file, proj) {
  proj.updated = new Date().toISOString();
  await writeFile(file, JSON.stringify(proj, null, 1) + "\n");
}

/* ── 子命令 ───────────────────────────────────────────── */

const CMDS = {
  async list(a) {
    const root = a.dir ? path.resolve(String(a.dir)) : studioHome();
    if (!existsSync(root)) return say({ root, projects: [], note: "这个目录还不存在" });
    const projects = [];
    for (const d of await readdir(root)) {
      const p = path.join(root, d, "project.json");
      if (!existsSync(p)) continue;
      try {
        const proj = JSON.parse(await readFile(p, "utf8"));
        const errs = errorsOf(validate(proj));
        projects.push({
          id: proj.id,
          name: proj.name,
          nodes: (proj.nodes || []).length,
          edges: (proj.edges || []).length,
          errors: errs.length,
          updated: proj.updated || "",
          file: p,
        });
      } catch {
        projects.push({ id: d, name: "(读不了)", file: p });
      }
    }
    projects.sort((x, y) => String(y.updated).localeCompare(String(x.updated)));
    say({ root, projects });
  },

  async get(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const select = a.select ? String(a.select) : "scene:main";
    const depth = a.depth ? Number(a.depth) : 1;
    const sub = subgraph(proj, select, depth);
    const text = JSON.stringify(sub, null, 2);
    say({ file, select, depth, tokens: estimateTokens(text), data: sub });
  },

  async add(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const ty = String(a.type || "");
    const d = libOf(ty);
    if (!d) die(`模块库里没有 ${ty}。用 \`studio modules --q 关键词\` 查。`);
    const [x, y] = String(a.at || "120,120").split(",").map(Number);
    const params = {};
    for (const p of d.params || []) params[p.k] = p.v;
    for (const kv of [].concat(a.param || [])) {
      const i = String(kv).indexOf("=");
      if (i > 0) params[String(kv).slice(0, i)] = coerce(String(kv).slice(i + 1));
    }
    const id = a.id ? String(a.id) : uid();
    if (nodeOf(proj, id)) die(`已经有 id 为 ${id} 的节点`);
    proj.nodes.push({ id, t: a.name ? String(a.name) : d.t, ty, x, y, params });
    await save(file, proj);
    say({ ok: true, file, node: { id, t: d.t, ty, x, y, params }, ports: { in: d.ins, out: d.outs } });
  },

  async connect(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const from = resolvePort(proj, a.from, "out");
    const to = resolvePort(proj, a.to, "in");
    const r = tryConnect(proj, from, to);
    if (!r.ok) die(r.error);
    applyConnect(proj, r.edge, r.replaces || []);
    await save(file, proj);
    say({ ok: true, edge: r.edge, replaced: r.replaces || [] });
  },

  async patch(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    let ops;
    if (a.json && a.json !== true) ops = JSON.parse(String(a.json)).ops || JSON.parse(String(a.json));
    else if (a.ops && a.ops !== true) ops = JSON.parse(await readFile(String(a.ops), "utf8")).ops;
    else die("要给 --json '<ops>' 或者 --ops patch.json");
    if (!Array.isArray(ops)) die("ops 得是数组");

    const before = JSON.stringify(proj);
    const applied = [];
    for (const op of ops) {
      try {
        applied.push(applyOp(proj, op));
      } catch (e) {
        die({ ok: false, failed: op, error: e.message, applied_before: applied });
      }
    }
    const after = JSON.stringify(proj);
    const issues = validate(proj);
    const errs = errorsOf(issues);
    const diff = diffCounts(before, after);

    if (a.dry) {
      say({ ok: true, dry: true, applied, changes: diff, errors: errs.length, issues });
      return;
    }
    await save(file, proj);
    say({ ok: errs.length === 0, applied, changes: diff, errors: errs.length, issues });
  },

  async validate(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const issues = validate(proj);
    say({
      file,
      ok: errorsOf(issues).length === 0,
      errors: errorsOf(issues).length,
      warns: issues.length - errorsOf(issues).length,
      issues,
      order: topoOrder(proj),
    });
    if (errorsOf(issues).length) process.exit(2);
  },

  async build(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const pkg = buildPackage(proj, a.port ? { port: Number(a.port) } : {});
    const out = path.resolve(String(a.out || path.join(path.dirname(file), ".build", pkg.id)));
    for (const f of pkg.files) {
      const p = path.join(out, f.name);
      await mkdir(path.dirname(p), { recursive: true });
      await writeFile(p, f.data);
    }
    // run.command 要可执行，否则双击没反应
    try {
      const { chmod } = await import("node:fs/promises");
      await chmod(path.join(out, "run.command"), 0o755);
    } catch {}
    const errs = errorsOf(pkg.issues);
    say({ ok: errs.length === 0, out, files: pkg.files.map((f) => f.name), port: pkg.port, errors: errs.length });
  },

  async run(a) {
    const file = await resolveFile(a);
    const proj = await load(file);
    const errs = errorsOf(validate(proj));
    if (errs.length) die({ ok: false, error: "校验没过", issues: errs });
    const res = await runProject(proj, {});
    const outDir = a.out ? path.resolve(String(a.out)) : null;
    if (outDir) {
      for (const f of res.files) {
        const p = path.join(outDir, f.path);
        await mkdir(path.dirname(p), { recursive: true });
        await writeFile(p, f.text);
      }
    }
    say({
      ok: res.ok,
      ms: res.ms,
      trace: res.trace,
      files: res.files.map((f) => ({ path: f.path, chars: f.text.length, written: outDir ? path.join(outDir, f.path) : null })),
    });
    if (!res.ok) process.exit(2);
  },

  /** 模块库查询：给 AI 找 type 用，不读工程 */
  async modules(a) {
    const { GROUPS } = await import(path.join(HERE, "..", "app", "ui", "data", "modules.js"));
    const q = String(a.q || "").toLowerCase();
    const list = [];
    for (const g of GROUPS)
      for (const it of g.items) {
        if (q && !(it.t + " " + it.ty + " " + (it.cap || "")).toLowerCase().includes(q)) continue;
        list.push({ t: it.t, ty: it.ty, g: g.g, cap: it.cap || null, in: it.ins.length, out: it.outs.length });
      }
    say({ count: list.length, modules: a.full ? list : list.slice(0, 40) });
  },

  help() {
    say({
      usage: "node tools/studio.mjs <command> [options]",
      commands: {
        list: "列出工程（--dir）",
        get: "取一块子树（--select node:id|scene:main --depth 1）",
        add: "加节点（--type --at x,y --name --param k=v --id）",
        connect: "连线（--from a.port --to b.port）",
        patch: "批量改（--json '<ops>' | --ops file.json，--dry 只看不改）",
        validate: "校验（有 error 退出码 2）",
        build: "构建成插件包（--out 目录 --port）",
        run: "无头跑一遍（--out 产物目录）",
        modules: "查模块库（--q 关键词 --full）",
      },
    });
  },
};

/* ── patch 的单个操作 ─────────────────────────────────── */

function parsePort(s) {
  if (!s || s === true) return null;
  const i = String(s).lastIndexOf(".");
  if (i <= 0) return null;
  return { n: String(s).slice(0, i), p: String(s).slice(i + 1) };
}

/** 端口在哪个方向。prefer 很重要：`ai.summary` 两边都叫 text，
    不指定方向就会把「下游的输入」认成「输出」，然后报「方向相同」。 */
function resolvePort(proj, spec, prefer) {
  const p = parsePort(spec);
  if (!p) throw new Error(`端口要写成 节点id.端口名，收到的是 ${spec}`);
  const n = nodeOf(proj, p.n);
  if (!n) throw new Error(`没有节点 ${p.n}`);
  const d = libOf(n.ty) || { ins: [], outs: [] };
  const find = (list) => list.find(([nm]) => nm === p.p);
  const order = prefer === "in" ? [["in", d.ins], ["out", d.outs]] : [["out", d.outs], ["in", d.ins]];
  for (const [dir, list] of order) {
    const hit = find(list);
    if (hit) return { ...p, t: hit[1], dir };
  }
  throw new Error(
    `${p.n} 没有端口 ${p.p}；它有 输入 ${d.ins.map((x) => x[0]).join(",") || "（无）"} / 输出 ${d.outs.map((x) => x[0]).join(",") || "（无）"}`
  );
}

function coerce(v) {
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

function applyOp(proj, op) {
  const t = op.op;
  if (t === "add") {
    const d = libOf(op.type);
    if (!d) throw new Error(`没有模块 ${op.type}`);
    const id = op.id || uid();
    if (nodeOf(proj, id)) throw new Error(`id 重复：${id}`);
    const params = {};
    for (const p of d.params || []) params[p.k] = p.v;
    Object.assign(params, op.params || {});
    const at = Array.isArray(op.at) ? op.at : [120, 120];
    proj.nodes.push({ id, t: op.name || d.t, ty: op.type, x: Number(at[0]) || 0, y: Number(at[1]) || 0, params });
    return { op: "add", id };
  }
  if (t === "remove") {
    if (!nodeOf(proj, op.node)) throw new Error(`没有节点 ${op.node}`);
    removeNode(proj, op.node);
    return { op: "remove", id: op.node };
  }
  if (t === "rename") {
    const n = nodeOf(proj, op.node);
    if (!n) throw new Error(`没有节点 ${op.node}`);
    n.t = String(op.name);
    return { op: "rename", id: n.id, name: n.t };
  }
  if (t === "move") {
    const n = nodeOf(proj, op.node);
    if (!n) throw new Error(`没有节点 ${op.node}`);
    if (op.x !== undefined) n.x = Number(op.x);
    if (op.y !== undefined) n.y = Number(op.y);
    return { op: "move", id: n.id, x: n.x, y: n.y };
  }
  if (t === "set") {
    const n = nodeOf(proj, op.node);
    if (!n) throw new Error(`没有节点 ${op.node}`);
    Object.assign(n.params || (n.params = {}), op.params || {});
    return { op: "set", id: n.id, params: op.params };
  }
  if (t === "connect") {
    const from = resolvePort(proj, op.from, "out");
    const to = resolvePort(proj, op.to, "in");
    const r = tryConnect(proj, from, to);
    if (!r.ok) throw new Error(r.error);
    applyConnect(proj, r.edge, r.replaces || []);
    return { op: "connect", edge: r.edge.id, from: r.edge.from, to: r.edge.to };
  }
  if (t === "disconnect") {
    const hit = proj.edges.find(
      (e) => (op.from && op.from === e.from && (!op.to || op.to === e.to)) || (op.id && op.id === e.id)
    );
    if (!hit) throw new Error("没找到那条线");
    removeEdge(proj, hit.id);
    return { op: "disconnect", id: hit.id };
  }
  if (t === "entry") {
    const n = nodeOf(proj, op.node);
    if (!n) throw new Error(`没有节点 ${op.node}`);
    proj.ui = proj.ui || {};
    proj.ui.entry = op.node;
    return { op: "entry", id: op.node };
  }
  throw new Error(`不认识的 op：${t}`);
}

function diffCounts(before, after) {
  const a = JSON.parse(before);
  const b = JSON.parse(after);
  return {
    nodes: `${(a.nodes || []).length} → ${(b.nodes || []).length}`,
    edges: `${(a.edges || []).length} → ${(b.edges || []).length}`,
    chars: after.length - before.length,
  };
}

/* ── 跑 ───────────────────────────────────────────────── */

const a = args(process.argv.slice(2));
const cmd = a._[0];
if (!cmd || cmd === "help" || a.help) {
  CMDS.help();
} else if (CMDS[cmd]) {
  await CMDS[cmd](a).catch((e) => die({ ok: false, error: String((e && e.message) || e) }));
} else {
  die(`不认识的命令：${cmd}。试 \`node tools/studio.mjs help\``);
}
