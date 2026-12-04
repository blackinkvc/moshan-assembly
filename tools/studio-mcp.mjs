#!/usr/bin/env node
// studio-mcp.mjs —— 把工作室接到 MCP 上（stdio）。
//
// 为什么要它：AI 在客户端里能开工具，但拿不到终端。有了这个，它就能
// 「读一个节点 → 改它 → 校验 → 跑一遍」而不需要人贴 JSON 来回搬。
//
// 实现上不重写一遍逻辑：每个工具都是转调 `studio.mjs`，所以命令行和 MCP
// 的行为永远一致（校验规则、构建产物、退出码都只有一份）。
//
// 注册（Claude Desktop / WorkBuddy 等）：
//   {
//     "mcpServers": {
//       "moshan-studio": {
//         "command": "node",
//         "args": ["/绝对路径/tools/studio-mcp.mjs"]
//       }
//     }
//   }

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, "studio.mjs");
const VERSION = "1.0.0";

const TOOLS = [
  {
    name: "studio_list",
    description: "列出工作室里的工程（id / 名字 / 节点数 / 校验错误数 / 文件路径）。",
    inputSchema: {
      type: "object",
      properties: { dir: { type: "string", description: "工程根目录，默认 ~/Documents/Moshan/_工作台/studio" } },
    },
  },
  {
    name: "studio_get",
    description:
      "取工程里的一块子树。select 用 node:<id> 只拿这个节点和它的端口、邻居；scene:main 拿目录级清单。返回的 tokens 是这块 JSON 的估算 token 数。",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "project.json 路径，默认自动找" },
        select: { type: "string", description: "node:<id> 或 scene:main" },
        depth: { type: "number", description: "1 只给直接邻居，2 连上游一起给" },
      },
    },
  },
  {
    name: "studio_patch",
    description:
      "批量改工程。ops 是数组，支持 add / remove / rename / move / set / connect / disconnect / entry。dry=true 只报告不落盘。改完会跑一遍校验并返回 errors。",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string" },
        ops: {
          type: "array",
          description: "操作数组",
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: ["add", "remove", "rename", "move", "set", "connect", "disconnect", "entry"] },
              id: { type: "string" },
              node: { type: "string" },
              type: { type: "string", description: "add 时的模块类型，如 moshan.ai.summary" },
              name: { type: "string" },
              at: { type: "array", items: { type: "number" }, description: "add 的位置 [x,y]" },
              x: { type: "number" },
              y: { type: "number" },
              params: { type: "object" },
              from: { type: "string", description: "connect / disconnect：节点.端口" },
              to: { type: "string" },
            },
            required: ["op"],
          },
        },
        dry: { type: "boolean" },
      },
      required: ["ops"],
    },
  },
  {
    name: "studio_validate",
    description: "校验工程：返回 error / warn 列表和执行顺序。有 error 时 ok=false。",
    inputSchema: { type: "object", properties: { file: { type: "string" } } },
  },
  {
    name: "studio_build",
    description: "把工程构建成可安装的插件包（plugin.json / graph.json / run.py / ui/），写到目录。",
    inputSchema: {
      type: "object",
      properties: { file: { type: "string" }, out: { type: "string" }, port: { type: "number" } },
    },
  },
  {
    name: "studio_run",
    description: "无头跑一遍这张图，返回每个节点的状态与日志；给 out 就把产物文件写到那里。",
    inputSchema: {
      type: "object",
      properties: { file: { type: "string" }, out: { type: "string", description: "产物目录" } },
    },
  },
  {
    name: "studio_modules",
    description: "查模块库：给关键词找 type（做 add 之前先用它确认类型名）。",
    inputSchema: {
      type: "object",
      properties: { q: { type: "string" }, full: { type: "boolean" } },
    },
  },
];

/** 工具名 → CLI 参数 */
function toArgs(name, a) {
  const out = [];
  const push = (k, v) => {
    if (v === undefined || v === null) return;
    out.push("--" + k, String(v));
  };
  if (a.file) push("file", a.file);
  switch (name) {
    case "studio_list":
      return ["list", ...(a.dir ? ["--dir", a.dir] : [])];
    case "studio_get":
      return ["get", ...out, "--select", a.select || "scene:main", "--depth", String(a.depth || 1)];
    case "studio_patch":
      return ["patch", ...out, "--json", JSON.stringify({ ops: a.ops || [] }), ...(a.dry ? ["--dry"] : [])];
    case "studio_validate":
      return ["validate", ...out];
    case "studio_build":
      return ["build", ...out, ...(a.out ? ["--out", a.out] : []), ...(a.port ? ["--port", String(a.port)] : [])];
    case "studio_run":
      return ["run", ...out, ...(a.out ? ["--out", a.out] : [])];
    case "studio_modules":
      return ["modules", ...(a.q ? ["--q", a.q] : []), ...(a.full ? ["--full"] : [])];
    default:
      throw new Error("不认识的工具：" + name);
  }
}

function callCli(name, a) {
  const args = toArgs(name, a);
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const text = (r.stdout || "").trim();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  const failed = r.status !== 0;
  return {
    content: [
      {
        type: "text",
        text: text || (r.stderr || "").trim() || "(没有输出)",
      },
    ],
    isError: failed,
    ...(data ? { structuredContent: data } : {}),
  };
}

/* ── JSON-RPC over stdio ──────────────────────────────── */

function send(msg) {
  const body = JSON.stringify(msg);
  // MCP 的 stdio 传输是「一行一条 JSON」。不写 Content-Length 头。
  process.stdout.write(body + "\n");
}

function handle(req) {
  const { id, method, params } = req;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: (params && params.protocolVersion) || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "moshan-studio", version: VERSION },
      },
    };
  }
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  if (method === "tools/call") {
    try {
      const out = callCli(params.name, params.arguments || {});
      return { jsonrpc: "2.0", id, result: out };
    } catch (e) {
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(e.message) }], isError: true } };
    }
  }
  if (method === "notifications/initialized" || method === "ping") {
    return method === "ping" ? { jsonrpc: "2.0", id, result: {} } : null;
  }
  if (method && method.startsWith("notifications/")) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "没有这个方法：" + method } };
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      continue;
    }
    const res = handle(req);
    if (res) send(res);
  }
});
process.stdin.on("end", () => process.exit(0));
