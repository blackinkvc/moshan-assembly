// studio-store.js —— 工程的存取。两处落点，按重要性排：
//
//   1. 磁盘（桌面版）：`~/Documents/Moshan/_工作台/studio/<id>/project.json`
//      —— 这是**真身**。CLI 与 AI 改的就是这一份，改完界面重新读一遍就同步了。
//   2. localStorage：浏览器预览 / 磁盘不可写时的兜底，界面不会因为存不了就丢东西。
//
// 两边都写。读的时候磁盘优先 —— 万一 AI 刚用命令行改过，界面得看到它改的版本。

import { saveFile, isTauri } from "./bridge.js";
import { normalize, summary, newProject, uid } from "./studio-model.js";
import { zipStore } from "./zip.js";

const LS_KEY = "moshan.studio.v1";

/* ── localStorage ──────────────────────────────────────── */

function readLS() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const d = raw ? JSON.parse(raw) : null;
    if (!d || typeof d !== "object") return { active: null, projects: {} };
    return { active: d.active || null, projects: d.projects || {} };
  } catch {
    return { active: null, projects: {} };
  }
}

function writeLS(state) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.warn("studio: 本地存不下（可能超配额）", e);
    return false;
  }
}

/* ── 磁盘（桌面版）────────────────────────────────────── */

const core = typeof window !== "undefined" && window.__TAURI__ && window.__TAURI__.core;
const canDisk = !!(isTauri && core && core.invoke);

async function diskSave(proj) {
  if (!canDisk) return null;
  try {
    return await core.invoke("studio_save_project", { project: proj });
  } catch (e) {
    // 老版本壳没有这条命令：不算错误，只是没有磁盘那份
    return null;
  }
}

async function diskLoad(id) {
  if (!canDisk) return null;
  try {
    return await core.invoke("studio_load_project", { id });
  } catch {
    return null;
  }
}

async function diskList() {
  if (!canDisk) return [];
  try {
    return await core.invoke("studio_list_projects");
  } catch {
    return [];
  }
}

/* ── 对外 ─────────────────────────────────────────────── */

/** 全部工程（含 active）。磁盘上有、本地没有的也带出来 —— 那多半是 CLI 新建的。 */
export async function loadAll() {
  const ls = readLS();
  const projects = { ...ls.projects };
  for (const row of await diskList()) {
    if (!row || !row.id || projects[row.id]) continue;
    const full = await diskLoad(row.id);
    if (full) {
      try {
        projects[row.id] = normalize(full);
      } catch {
        /* 坏文件跳过，不要因此打不开工作室 */
      }
    }
  }
  const ids = Object.keys(projects);
  const active = ids.includes(ls.active) ? ls.active : ids[0] || null;
  return { active, projects };
}

export function saveLocal(proj) {
  const ls = readLS();
  ls.projects[proj.id] = proj;
  ls.active = proj.id;
  return writeLS(ls);
}

/** 存一份：本地立即写，磁盘异步写。返回磁盘路径（没有就是 null）。 */
export async function saveProject(proj) {
  proj.updated = new Date().toISOString();
  saveLocal(proj);
  return diskSave(proj);
}

export function setActive(id) {
  const ls = readLS();
  ls.active = id;
  writeLS(ls);
}

export function removeProject(id) {
  const ls = readLS();
  delete ls.projects[id];
  if (ls.active === id) ls.active = Object.keys(ls.projects)[0] || null;
  writeLS(ls);
}

export function createProject(name) {
  const p = newProject(name);
  // id 撞了就加后缀，别让两份工程互相覆盖
  const ls = readLS();
  let id = p.id;
  let i = 2;
  while (ls.projects[id]) {
    id = p.id + "-" + i;
    i++;
  }
  p.id = id;
  saveLocal(p);
  return p;
}

export function listSummaries(projects) {
  return Object.values(projects)
    .map(summary)
    .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

/* ── 导出 / 导入 ──────────────────────────────────────── */

/** 导出 `.moshanproj`（zip：project.json + README）。存到下载目录，回路径。 */
export async function exportProject(proj, extraFiles = []) {
  const files = [
    { name: "project.json", data: JSON.stringify(proj, null, 1) + "\n" },
    { name: "README.md", data: projReadme(proj) },
    ...extraFiles,
  ];
  const bytes = zipStore(files);
  const name = `${proj.id || "project"}.moshanproj`;
  return saveFile(name, bytes);
}

/** 导出成散文件（构建产物那种）：一次一个文件，桌面版落下载目录 */
export async function saveFiles(files) {
  const out = [];
  for (const f of files) {
    const enc = new TextEncoder().encode(typeof f.data === "string" ? f.data : f.data);
    const p = await saveFile(f.name.replace(/[/\\]/g, "-"), enc);
    out.push({ name: f.name, at: p });
  }
  return out;
}

export async function exportBuild(pkg) {
  const bytes = zipStore(pkg.files);
  return saveFile(`${pkg.id}-${pkg.port}.zip`, bytes);
}

/** 读一个用户选的文件（.json / .moshanproj）。返回工程对象。 */
export function pickProjectFile() {
  return new Promise((resolve, reject) => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,.moshanproj,application/json";
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return reject(new Error("没选文件"));
      try {
        const buf = new Uint8Array(await f.arrayBuffer());
        resolve(parseProjectBytes(buf, f.name));
      } catch (e) {
        reject(e);
      }
    };
    inp.click();
  });
}

/** 从字节里认工程：直接是 JSON，或者是我们导出的 store-zip。 */
export function parseProjectBytes(buf, name = "") {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 200)).trimStart();
  if (head.startsWith("{") || head.startsWith("[")) {
    return normalize(JSON.parse(new TextDecoder().decode(buf)));
  }
  // zip：找 "project.json" 的本地文件头，取出它后面的内容
  const text = new TextDecoder("latin1").decode(buf);
  const at = text.indexOf("project.json");
  if (at < 0) throw new Error(`${name || "这个文件"} 里没有 project.json`);
  const sig = text.indexOf("PK\x03\x04", at); // 下一个条目的头，就是本条目数据的终点
  const start = at + "project.json".length;
  const body = buf.slice(start, sig > start ? sig : buf.length);
  // store 模式没有压缩，直接按 UTF-8 解；末尾可能带中央目录，从右往前找最后一个 }
  const s = new TextDecoder().decode(body);
  const end = s.lastIndexOf("}");
  return normalize(JSON.parse(s.slice(0, end + 1)));
}

function projReadme(proj) {
  return `# ${proj.name}

墨山工作室工程（${proj.spec}）。节点 ${proj.nodes.length} 个，连线 ${proj.edges.length} 条。

- 打开方式：工作室 → 工程 → 导入，选这个文件
- 命令行：\`node tools/studio.mjs get --file <这个目录>/project.json\`

\`\`\`json
${JSON.stringify({ id: proj.id, port: proj.port, goal: proj.goal || "" }, null, 1)}
\`\`\`
`;
}

/** 复制一份当起点（P4：把一个工程变成模板） */
export function duplicate(proj) {
  const p = normalize(JSON.parse(JSON.stringify(proj)));
  p.id = (proj.id || "app") + "-copy";
  p.name = proj.name + " 副本";
  p.created = new Date().toISOString();
  const ls = readLS();
  let id = p.id;
  let i = 2;
  while (ls.projects[id]) {
    id = p.id + "-" + i;
    i++;
  }
  p.id = id;
  saveLocal(p);
  return p;
}

export { uid };
