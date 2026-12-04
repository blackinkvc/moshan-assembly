// modules.js —— 画布的模块库：抽象节点（手写）+ 具体模块（生成）合成一张表。
//
// 合成规则：同名的组合并，抽象节点排在前面 —— 找「AI 摘要」时不该先翻过 20 个
// 具体的推理服务；但找「这个能力哪台软件能给」时，具体模块就排在后面等着。
// 组顺序也照 CORE 的来（数据源→采集→处理→AI→界面→动作→发布），
// 生成的那几组（知识库、网络与系统）按需插在后面。

import { CORE_GROUPS, TYPE_COLOR, TYPE_HINT } from "./modules.core.js";
import { GEN_GROUPS, GEN_META } from "./modules.gen.js";

const ORDER = ["数据源", "采集", "处理", "AI", "知识库", "界面", "动作", "发布", "网络与系统"];

function mergeGroups() {
  const map = new Map();
  for (const g of CORE_GROUPS) map.set(g.g, [...g.items]);
  for (const g of GEN_GROUPS) {
    if (!map.has(g.g)) map.set(g.g, []);
    map.get(g.g).push(...g.items);
  }
  const out = [...map.entries()].map(([g, items]) => ({ g, items }));
  out.sort((a, b) => {
    const ia = ORDER.indexOf(a.g);
    const ib = ORDER.indexOf(b.g);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return out;
}

export const GROUPS = mergeGroups();

/** ty → 节点定义。画布、校验、CLI 都只认这一张索引。 */
export const BY_TYPE = new Map();
for (const g of GROUPS) for (const it of g.items) if (!BY_TYPE.has(it.ty)) BY_TYPE.set(it.ty, it);

export const MODULE_COUNT = BY_TYPE.size;
export const META = GEN_META;

export function libOf(ty) {
  return BY_TYPE.get(ty) || null;
}

export function typeColor(t) {
  return TYPE_COLOR[t] || "var(--st-t-any)";
}

export function typeHint(t) {
  return TYPE_HINT[t] || t;
}

/** 这个类型是不是「具体模块」（来自 catalog）而不是抽象节点 */
export function isConcrete(ty) {
  return /^moshan\.[a-z0-9-]+\.[a-z0-9-]+$/.test(ty) && !ty.startsWith("moshan.moshan.");
}

/** 按关键字过滤；空格分开的多个词要全部命中（模块名 / 类型 / 能力标签） */
export function searchLib(q) {
  const kws = String(q || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!kws.length) return GROUPS;
  return GROUPS.map((g) => ({
    g: g.g,
    items: g.items.filter((it) => {
      const hay = (it.t + " " + it.ty + " " + (it.cap || "") + " " + (it.capLabel || "")).toLowerCase();
      return kws.every((k) => hay.includes(k));
    }),
  })).filter((g) => g.items.length);
}

export { TYPE_COLOR, TYPE_HINT };
