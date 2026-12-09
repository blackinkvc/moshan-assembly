#!/usr/bin/env node
// SPDX-License-Identifier: MIT OR Apache-2.0
// 职责：Kindle 副屏看板插件（端口 8786）。
//   GET  /            模板编辑器（iframe 里用，现代浏览器）
//   GET  /k           给 Kindle 体验版浏览器看的纯 HTML（服务端渲染，无 JS）
//   GET  /api/state   模板存档 + 可用卡片清单
//   POST /api/save    整份覆盖存模板
//   GET  /api/preview 编辑器里的实时预览（同一套渲染）
// 不做：不写中台数据、不落任何业务账，只读 /api/* 与自己那份 templates.json。
//
// 为什么 Kindle 页必须服务端渲染：那只 2015 年的老 WebKit 不支持 flex / CSS 变量 /
// 箭头函数 / emoji 字体，任何现代页面上去都是白屏。所以复杂度全留在 Node 这边，
// Kindle 只收一段「大字号、黑白、table 布局、无动画」的静态 HTML + meta refresh。
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.MOSHAN_KINDLE_PORT || 8786);
const HOME = process.env.HOME || os.homedir();
const DATA_DIR =
  process.env.MOSHAN_KINDLE_DIR ||
  path.join(HOME, 'Documents', 'Moshan', '09-个人工作台', 'Kindle看板');
const STATE_FILE = path.join(DATA_DIR, 'templates.json');

// ------------------------------------------------------------------ 中台入口

function midCfgPath() {
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
    return path.join(appdata, 'Moshan', 'config.json');
  }
  return path.join(HOME, 'Library', 'Application Support', 'Moshan', 'config.json');
}

let cfgCache = { at: 0, v: null };
function midCfg() {
  if (cfgCache.v && Date.now() - cfgCache.at < 10000) return cfgCache.v;
  try {
    const d = JSON.parse(fs.readFileSync(midCfgPath(), 'utf8'));
    const port = Number(d.local_port || d.plain_port || 8325);
    cfgCache = { at: Date.now(), v: { token: String(d.token || ''), port } };
  } catch (e) {
    cfgCache = { at: Date.now(), v: { token: '', port: 8325 } };
  }
  return cfgCache.v;
}

function midGet(p, ms) {
  const { token, port } = midCfg();
  const u = 'http://127.0.0.1:' + port + p + (p.indexOf('?') >= 0 ? '&' : '?') + 'k=' + encodeURIComponent(token);
  return new Promise((resolve, reject) => {
    const req = http.get(u, { timeout: ms || 8000 }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(buf));
        } catch (e) {
          reject(new Error('中台返回的不是 JSON'));
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('中台超时'));
    });
    req.on('error', reject);
  });
}

// 单飞 + 短缓存：Kindle 与编辑器预览同时刷新时只打一次中台。
const cache = { dash: { at: 0, v: null }, ov: { at: 0, v: null } };
const inflight = {};
function cached(key, ttl, fn) {
  const c = cache[key];
  if (c.v && Date.now() - c.at < ttl) return Promise.resolve(c.v);
  if (inflight[key]) return inflight[key];
  inflight[key] = fn()
    .then((v) => {
      cache[key] = { at: Date.now(), v };
      inflight[key] = null;
      return v;
    })
    .catch((e) => {
      inflight[key] = null;
      // 拉不到就退回上一份，实在没有就给空壳 —— 屏上宁可旧一点，也别一片「拉不到」
      if (c.v) return c.v;
      throw e;
    });
  return inflight[key];
}
const dashData = () => cached('dash', 20000, () => midGet('/api/dash'));
// overview 要扫进程和网络，实测 4~6 秒，缓存给足
const ovData = () => cached('ov', 180000, () => midGet('/api/overview?range=1d', 20000));

// ------------------------------------------------------------------ 卡片目录

const CARDS = {
  clock: { name: '大时钟', note: '时:分，最大字号', rows: 0 },
  date: { name: '日期星期', note: '12月8日 周二', rows: 0 },
  todo: { name: '今日待办', note: '未完成在前，逾期标红', rows: 6 },
  event: { name: '今日行程', note: '只显示今天', rows: 4 },
  work: { name: '中台在做', note: '最近几条工作流水', rows: 3 },
  machine: { name: '这台机器', note: 'CPU / 内存 / 磁盘', rows: 0 },
  svc: { name: '服务在线', note: 'N/M 在线，掉线列名字', rows: 0 },
  ledger: { name: '记账', note: '共几件 / 花掉多少', rows: 0 },
  cost: { name: '花费与用量', note: '今日 token 与花费', rows: 0 },
  read: { name: '阅读进度', note: '读完几篇 / 百分比', rows: 0 },
  memo: { name: '备忘速记', note: '最近几条', rows: 3 },
};
const CARD_ORDER = ['clock', 'date', 'todo', 'event', 'work', 'machine', 'svc', 'ledger', 'cost', 'read', 'memo'];

function defaultState() {
  return {
    schema: 'moshan.kindle/1',
    updated_at: new Date().toISOString(),
    rotate_minutes: 10,
    refresh: 300,
    width: 620,
    base: 32,
    flash: 1,
    templates: [
      {
        id: 'today',
        name: '今日',
        cards: [
          { k: 'date' },
          { k: 'todo', rows: 6 },
          { k: 'event', rows: 4 },
          { k: 'work', rows: 3 },
          { k: 'machine' },
        ],
      },
      {
        id: 'status',
        name: '状态',
        cards: [
          { k: 'clock' },
          { k: 'machine' },
          { k: 'svc' },
          { k: 'ledger' },
          { k: 'read' },
        ],
      },
    ],
  };
}

function loadState() {
  try {
    const d = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (!d || !Array.isArray(d.templates)) return defaultState();
    d.schema = d.schema || 'moshan.kindle/1';
    d.rotate_minutes = Number(d.rotate_minutes) || 10;
    d.refresh = Number(d.refresh) || 300;
    d.width = Number(d.width) || 620;
    d.base = Number(d.base) || 32;
    // 0 是有效值（关闭），不能写 `|| 1`
    d.flash = Number(d.flash) === 0 ? 0 : 1;
    d.templates = d.templates
      .filter((t) => t && Array.isArray(t.cards))
      .map((t, i) => ({
        id: String(t.id || 't' + (i + 1)),
        name: String(t.name || '模板' + (i + 1)),
        cards: t.cards.filter((c) => c && CARDS[c.k]).map((c) => ({
          k: c.k,
          rows: Number(c.rows) || CARDS[c.k].rows || 0,
        })),
      }));
    if (!d.templates.length) return defaultState();
    return d;
  } catch (e) {
    return defaultState();
  }
}

function saveState(d) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  d.updated_at = new Date().toISOString();
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d, null, 1), 'utf8');
  fs.renameSync(tmp, STATE_FILE);
}

// ------------------------------------------------------------------ 渲染工具

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function cut(s, n) {
  const t = String(s == null ? '' : s).trim();
  return t.length <= n ? t : t.slice(0, Math.max(1, n - 1)) + '…';
}
function pct(v) {
  const n = Number(v);
  return isFinite(n) && n > 0 ? Math.round(n) + '%' : '—';
}
function hhmm(v) {
  const t = String(v || '').trim();
  if (t.length >= 16) return t.slice(11, 16);
  if (t.length >= 5) return t.slice(0, 5);
  return t;
}
function mmdd(v) {
  const t = String(v || '').trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Number(m[2]) + '/' + Number(m[3]);
  return t;
}
function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
const WD = ['日', '一', '二', '三', '四', '五', '六'];

function nowInfo() {
  const d = new Date();
  return {
    at: String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'),
    date: d.getMonth() + 1 + '月' + d.getDate() + '日 周' + WD[d.getDay()],
    today: ymd(d),
  };
}

// 真数据优先；一条真数据都没有时才拿示例顶着（跟主页卡片同一套规矩）
function preferReal(rows) {
  const arr = Array.isArray(rows) ? rows : [];
  const real = arr.filter((r) => !(r && r.demo));
  return real.length ? real : arr;
}

// ------------------------------------------------------------------ 每张卡

function rowsHtml(list, opt) {
  const n = Number(opt.rows) > 0 ? Number(opt.rows) : list.length;
  return list.slice(0, n).join('');
}

function twoCol(left, right) {
  return (
    '<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
    '<td align="left" class="r">' + left + '</td>' +
    '<td align="right" class="d" width="22%">' + right + '</td>' +
    '</tr></table>'
  );
}

function cardBody(kind, opt, S) {
  const n = nowInfo();
  const dash = (S && S.dash) || {};
  const ov = (S && S.ov) || {};
  const notes = dash.notes || {};

  if (kind === 'clock') {
    return '<div class="big">' + esc(n.at) + '</div>';
  }
  if (kind === 'date') {
    return '<div class="mid">' + esc(n.date) + '</div>';
  }

  if (kind === 'todo') {
    const all = preferReal(notes.todos);
    const open = [];
    let done = 0;
    all.forEach((t) => {
      const text = String((t && t.text) || '').trim();
      if (!text) return;
      if (t.done) {
        done++;
        return;
      }
      const due = String(t.due || '');
      open.push({ text, due, overdue: !!due && due < n.today });
    });
    open.sort((a, b) => {
      const ka = (a.overdue ? 0 : 1) + (a.due || '9999');
      const kb = (b.overdue ? 0 : 1) + (b.due || '9999');
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    const head = '待办 <span class="n">' + open.length + ' 项待做' + (done ? ' · ' + done + ' 已完' : '') + '</span>';
    if (!open.length) return head + '<div class="empty">今天没有待办</div>';
    const rows = open.map((t) => {
      const mark = t.overdue ? '■' : '□';
      const right = t.overdue ? '逾期' : t.due ? mmdd(t.due) : '';
      return '<div class="line">' + twoCol('<span class="mk">' + mark + '</span> ' + esc(cut(t.text, 48)), esc(right)) + '</div>';
    });
    return '<div class="t">' + head + '</div>' + rowsHtml(rows, opt);
  }

  if (kind === 'event') {
    const all = preferReal(notes.events);
    const list = all
      .filter((e) => e && String(e.title || '').trim())
      .filter((e) => !e.date || String(e.date) === n.today)
      .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
    const head = '今天行程' + (list.length ? ' <span class="n">' + list.length + ' 项</span>' : '');
    if (!list.length) return '<div class="t">' + head + '</div><div class="empty">今天没有行程</div>';
    const rows = list.map((e) => {
      const t = hhmm(e.time);
      const left = (t ? '<span class="b">' + esc(t) + '</span> ' : '') + esc(cut(e.title, 26));
      return '<div class="line">' + twoCol(left, esc(cut(e.place || '', 16))) + '</div>';
    });
    return '<div class="t">' + head + '</div>' + rowsHtml(rows, opt);
  }

  if (kind === 'work') {
    const items = (dash.worklog && Array.isArray(dash.worklog.items) ? dash.worklog.items : [])
      .filter((w) => w && String(w.task || '').trim())
      .sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')));
    if (!items.length) return '<div class="t">中台在做</div><div class="empty">最近没有记录</div>';
    const rows = items.map((w) => {
      const left = '<span class="d">' + esc(hhmm(w.start)) + '</span> ' + esc(cut(w.task, 28));
      let det = String(w.detail || '').trim().replace(/^最近[：:]\s*/, '');
      if (/https?:\/\//i.test(det)) det = '链接';
      return '<div class="line">' + twoCol(left, esc(cut(det, 16))) + '</div>';
    });
    return '<div class="t">中台在做</div>' + rowsHtml(rows, opt);
  }

  if (kind === 'machine') {
    const m = ov.machine || {};
    const cpu = m.cpu_pct;
    const mem = (m.mem && m.mem.mem_pct) != null ? m.mem.mem_pct : null;
    const disk = (m.disk && m.disk.disk_pct) != null ? m.disk.disk_pct : (dash.disk || {}).used_pct;
    return (
      '<div class="strip">CPU ' + pct(cpu) + ' &nbsp;·&nbsp; 内存 ' + pct(mem) + ' &nbsp;·&nbsp; 磁盘 ' + pct(disk) + '</div>'
    );
  }

  if (kind === 'svc') {
    const svcs = (Array.isArray(dash.services) ? dash.services : []).filter((s) => s && s.installed !== false);
    // 懒加载的服务没起是正常的，不能算掉线 —— 只有「装了、该常驻、却没起」才报
    const down = svcs.filter((s) => s.up === false && s.lazy !== true);
    const upN = svcs.filter((s) => s.up === true).length;
    const names = down.slice(0, 3).map((s) => esc(String(s.name || s.id || '').slice(0, 10))).join('、');
    return (
      '<div class="strip">服务 ' + upN + '/' + svcs.length + ' 在线' +
      (down.length ? ' &nbsp;·&nbsp; 掉线：' + names + (down.length > 3 ? ' 等' : '') : '') + '</div>'
    );
  }

  if (kind === 'ledger') {
    const su = (dash.ledger && dash.ledger.summary) || {};
    const money = (v) => {
      const x = Number(v || 0);
      return '¥' + (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString('zh-CN') : (Math.abs(x) % 1 ? x.toFixed(2) : Math.round(x)));
    };
    return (
      '<div class="t">记账 <span class="n">共 ' + (su.total || 0) + ' 件 · 在用 ' + (su.owned || 0) + '</span></div>' +
      '<div class="strip">花掉 ' + money(su.spent) + ' &nbsp;·&nbsp; 卖回 ' + money(su.recovered) + ' &nbsp;·&nbsp; 净 ' + money(su.net) + '</div>'
    );
  }

  if (kind === 'cost') {
    const tk = ov.tokens || {};
    const tot = tk.totals || {};
    const byday = Array.isArray(tk.by_day) ? tk.by_day : [];
    const today = byday[byday.length - 1] || {};
    const fmt = (v) => {
      const x = Number(v || 0);
      if (x >= 1e8) return (x / 1e8).toFixed(2) + '亿';
      if (x >= 1e4) return (x / 1e4).toFixed(1) + '万';
      return String(x);
    };
    return (
      '<div class="t">花费与用量</div>' +
      '<div class="strip">今日调用 ' + (today.calls || 0) + ' 次 &nbsp;·&nbsp; in ' + fmt(today.in) + ' / out ' + fmt(today.out) + '</div>' +
      '<div class="strip d">累计 ' + fmt(tot.total) + ' token · ' + (tot.calls || 0) + ' 次</div>'
    );
  }

  if (kind === 'read') {
    const r = dash.reader || {};
    return (
      '<div class="t">阅读进度</div>' +
      '<div class="strip">' + (r.total || 0) + ' 篇 · 读完 ' + (r.read || 0) + ' · 未读 ' + (r.unread || 0) + ' &nbsp;·&nbsp; ' + pct(r.pct) + '</div>'
    );
  }

  if (kind === 'memo') {
    const all = preferReal(notes.memo).filter((m) => m && String(m.text || '').trim());
    if (!all.length) return '<div class="t">备忘速记</div><div class="empty">没有速记</div>';
    const rows = all.slice(-Math.max(1, Number(opt.rows) || 3)).reverse().map((m) => (
      '<div class="line"><span class="d">' + esc(mmdd(m.at)) + '</span> ' + esc(cut(m.text, 40)) + '</div>'
    ));
    return '<div class="t">备忘速记</div>' + rows.join('');
  }

  return '<div class="empty">这张卡还没做</div>';
}

// ------------------------------------------------------------------ Kindle 页

function pickTemplate(state, q) {
  const list = (state.templates || []).filter((t) => t.cards && t.cards.length);
  if (!list.length) return null;
  if (q && q.t) {
    const hit = list.find((t) => t.id === q.t || t.name === q.t);
    if (hit) return hit;
  }
  const mins = Number(state.rotate_minutes) || 0;
  if (list.length === 1 || mins <= 0) return list[0];
  const slot = Math.floor(Date.now() / (mins * 60000));
  return list[slot % list.length];
}

// 墨水屏全幅刷新（e-ink full refresh）
// 思路借鉴：KindleNoodle / ZH-Labs 的 forceEinkRefresh —— 用铺满全屏的纯黑→纯白
// 各闪一次，逼墨水屏控制器把每个像素都翻转一遍，从而清掉上一屏残留的灰影。
// 该仓库未附任何 LICENSE（默认保留所有权利），因此这里不复制其代码，
// 只按上述思路独立实现；如需引用请保留本段署名。
// 注：本函数产出的是 ES5 内联脚本 —— Kindle 的 WebKit 不认识 const/let/箭头函数。
function einkFlash(ms) {
  const MS = Math.max(60, Math.min(400, Number(ms) || 150));
  return '<script>(function(){try{' +
    'var MS=' + MS + ',de=document.documentElement,bd=document.body;' +
    'var h=Math.max(de.scrollHeight||0,bd.scrollHeight||0,de.clientHeight||0,800);' +
    'var st="position:absolute;left:0;top:0;width:100%;z-index:2147483647;height:"+h+"px;";' +
    'var k=document.createElement("div"),w=document.createElement("div");' +
    'k.style.cssText=st+"background:#000;";' +
    'w.style.cssText=st+"background:#fff;";' +
    'var rm=function(e){if(e.parentNode){e.parentNode.removeChild(e);}};' +
    'bd.appendChild(k);' +
    'setTimeout(function(){rm(k);bd.appendChild(w);' +
    'setTimeout(function(){rm(w);},MS);},MS);' +
    '}catch(e){}})();</script>';
}

function renderKindle(state, tpl, S) {
  const base = Math.min(60, Math.max(16, Number(state.base) || 32));
  const small = Math.max(14, base - 6);
  const tiny = Math.max(12, base - 10);
  const g = Math.round(base / 3);

  const cards = (tpl && tpl.cards) || [];
  let body = '';
  cards.forEach((c, i) => {
    const isStrip = c.k === 'machine' || c.k === 'svc' || c.k === 'ledger' || c.k === 'cost' || c.k === 'read';
    const cls = isStrip ? 'blk stripblk' : 'blk';
    const first = i === 0 ? ' first' : '';
    body += '<div class="' + cls + first + '">' + cardBody(c.k, c, S) + '</div>';
  });
  if (!body) {
    body = '<div class="blk first"><div class="empty">这个模板还没放卡片<br>在编辑器里把卡片拖进来</div></div>';
  }

  const n = nowInfo();
  const rotate = Number(state.rotate_minutes) || 0;
  const listN = (state.templates || []).filter((t) => t.cards && t.cards.length).length;
  let refresh = Math.max(30, Math.min(3600, Number(state.refresh) || 300));
  if (rotate > 0 && listN > 1) refresh = Math.min(refresh, rotate * 60);
  const foot = '每 ' + Math.round(refresh / 60) + ' 分钟刷新' +
    (rotate > 0 && listN > 1 ? ' · 每 ' + rotate + ' 分钟换一屏（' + (tpl ? esc(tpl.name) : '-') + '）' : '') +
    ' · ' + esc(n.at);

  return '<!DOCTYPE html>\n<html><head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=' + (Number(state.width) || 620) + '">\n' +
    '<meta http-equiv="refresh" content="' + refresh + '">\n' +
    '<title>看板' + (tpl ? ' · ' + esc(tpl.name) : '') + '</title>\n<style>\n' +
    'html,body{margin:0;padding:0;background:#fff;color:#000;}\n' +
    'body{font-size:' + base + 'px;line-height:1.35;padding:20px 22px 30px 22px;-webkit-text-size-adjust:100%;}\n' +
    '.blk{margin-top:' + (g + 6) + 'px;padding-top:' + g + 'px;border-top:3px solid #000;}\n' +
    '.blk.first{margin-top:0;padding-top:0;border-top:0;}\n' +
    '.stripblk{border-top-width:2px;margin-top:' + g + 'px;padding-top:' + g + 'px;}\n' +
    '.t{font-size:' + small + 'px;font-weight:bold;margin-bottom:' + Math.round(g * 0.7) + 'px;}\n' +
    '.t .n{font-weight:normal;color:#444;font-size:' + tiny + 'px;}\n' +
    '.r{font-size:' + base + 'px;line-height:1.32;}\n' +
    '.d{font-size:' + tiny + 'px;color:#555;}\n' +
    '.b{font-weight:bold;}\n' +
    '.mk{font-size:' + (base - 2) + 'px;}\n' +
    '.line{margin-top:' + Math.round(g * 0.8) + 'px;}\n' +
    '.empty{font-size:' + base + 'px;color:#444;margin-top:' + g + 'px;}\n' +
    '.strip{font-size:' + tiny + 'px;color:#111;}\n' +
    '.mid{font-size:' + (base + 4) + 'px;font-weight:bold;text-align:center;}\n' +
    '.big{font-size:' + Math.min(120, base * 3.6) + 'px;font-weight:bold;text-align:center;line-height:1.05;letter-spacing:1px;}\n' +
    'td{vertical-align:top;}\n' +
    '</style>\n</head><body>\n' + body + '\n' +
    '<div class="foot" style="margin-top:' + base + 'px;font-size:' + Math.max(11, tiny - 4) + 'px;color:#888;">' + foot + '</div>\n' +
    (Number(state.flash) === 0 ? '' : einkFlash(state.flash_ms)) +
    '</body></html>';
}

async function loadAll() {
  let dash = null;
  try { dash = await dashData(); } catch (e) {}
  // overview 要扫进程与网络，冷起来实测 6 秒；Kindle 那只浏览器等不起，
  // 所以这里只吃缓存，没有就让它在后台去拉 —— 这一屏先按「—」显示，
  // 下一轮刷新（或服务刚起来那 7 秒预热完）自然就有了。
  let ov = cache.ov.v;
  if (!ov) ovData().catch(() => {});
  return { dash, ov: ov || {} };
}

// ------------------------------------------------------------------ HTTP

// Kindle 的体验版浏览器是 2015 年的 WebKit：chunked 编码和长连接它都能吃，
// 但显式给 Content-Length + Connection: close 最不容易白屏卡住。
function send(res, code, body, type) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body), 'utf8');
  res.writeHead(code, {
    'Content-Type': type || 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store, max-age=0',
    Connection: 'close',
  });
  res.end(buf);
}

// 访问日志：Kindle 打不开时，先看这里有没有它的请求进来。
// 有请求 = 链路通、问题在页面；没请求 = 网络隔离/输错地址，跟插件无关。
const LOG_FILE = path.join(process.env.HOME || '.', 'Library/Logs/cuntu-kindle.log');
function alog(line) {
  try {
    fs.appendFileSync(LOG_FILE, new Date().toISOString().replace('T', ' ').slice(0, 19) + ' ' + line + '\n');
  } catch (e) {}
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = '';
    req.on('data', (c) => (buf += c));
    req.on('end', () => {
      try { resolve(JSON.parse(buf || '{}')); } catch (e) { resolve({}); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname.replace(/\/+$/, '') || '/';
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const ua = String(req.headers['user-agent'] || '-');
  const t0 = Date.now();
  res.on('finish', () => {
    // 编辑器自己会频繁拉 preview，那几条不刷屏
    if (p === '/api/state' || p === '/api/ping') return;
    alog(ip + ' ' + req.method + ' ' + req.url.slice(0, 60) + ' ' + res.statusCode +
         ' ' + (Date.now() - t0) + 'ms ua=' + ua.slice(0, 70).replace(/\s+/g, ' '));
  });

  // 裸测试页：纯 ASCII、无中文、无刷新、无样式表，只验证「能不能连上」。
  // Kindle 上打开 http://<IP>:8786/t 能出 OK，就说明网络通，问题在页面渲染。
  if (p === '/t') {
    return send(res, 200,
      '<html><head><meta charset="utf-8"><title>ok</title></head><body>' +
      '<div style="font-size:34px;font-family:sans-serif;padding:24px">OK<br>ip=' + ip + '<br>' + new Date().toISOString().slice(0, 19).replace('T', ' ') + '</div>' +
      '</body></html>');
  }

  if (p === '/api/ping' || p === '/api/tunnel') {
    let lan = '';
    try {
      for (const [name, list] of Object.entries(require('os').networkInterfaces())) {
        for (const a of list || []) {
          if (a.family === 'IPv4' && !a.internal) { lan = a.address; break; }
        }
        if (lan) break;
      }
    } catch (e) {}
    // Kindle 的浏览器拒内网 IP，但放行域名。macOS 的 Bonjour 名（xxx.local）
    // 由 mDNS 在局域网内组播解析，不查公网 DNS —— 内容和域名都出不了家门。
    let host = '';
    try { host = String(require('os').hostname() || '').replace(/\.local$/i, '').toLowerCase(); } catch (e) {}
    const mdnsUrl = host ? 'http://' + host + '.local:' + PORT : '';
    return send(res, 200, JSON.stringify({
      ok: true, service: 'kindle', port: PORT, data: DATA_DIR,
      lan: lan, lanUrl: lan ? 'http://' + lan + ':' + PORT : '',
      mdnsUrl: mdnsUrl, tunnel: TUNNEL_URL,
    }), 'application/json; charset=utf-8');
  }

  if (p === '/api/state') {
    const st = loadState();
    return send(res, 200, JSON.stringify({
      ok: true,
      state: st,
      cards: CARD_ORDER.map((k) => ({ k, name: CARDS[k].name, note: CARDS[k].note, rows: CARDS[k].rows })),
      dataDir: DATA_DIR,
    }), 'application/json; charset=utf-8');
  }

  if (p === '/api/save' && req.method === 'POST') {
    const body = await readBody(req);
    if (!body || !Array.isArray(body.templates)) {
      return send(res, 400, JSON.stringify({ ok: false, err: 'templates 不是数组' }), 'application/json; charset=utf-8');
    }
    const st = loadState();
    st.rotate_minutes = Number(body.rotate_minutes) || st.rotate_minutes;
    st.refresh = Number(body.refresh) || st.refresh;
    st.base = Number(body.base) || st.base;
    st.width = Number(body.width) || st.width;
    st.templates = body.templates.map((t, i) => ({
      id: String(t.id || 't' + (i + 1)),
      name: String(t.name || '模板' + (i + 1)),
      cards: (Array.isArray(t.cards) ? t.cards : [])
        .filter((c) => c && CARDS[c.k])
        .map((c) => ({ k: c.k, rows: Number(c.rows) || CARDS[c.k].rows || 0 })),
    })).filter((t) => t.cards.length);
    if (!st.templates.length) {
      return send(res, 400, JSON.stringify({ ok: false, err: '至少要有一个模板、且里面有一张卡' }), 'application/json; charset=utf-8');
    }
    saveState(st);
    return send(res, 200, JSON.stringify({ ok: true, state: st }), 'application/json; charset=utf-8');
  }

  // 编辑器：/edit（原来在 /，但 Kindle 上少输一个 /k 更重要，所以根路径让给看板）
  if (p === '/edit' || p === '/ui' || p === '/index.html') {
    try {
      const html = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf8');
      return send(res, 200, html);
    } catch (e) {
      return send(res, 500, 'ui.html 丢了（打包时没带上）');
    }
  }

  // 看板：Kindle 只要输 http://<IP>:8786 就到这（根路径 + /k 都是）
  if (p === '/' || p === '/k' || p === '/k.html' || p === '/api/preview') {
    const st = loadState();
    // 编辑器里的小预览不需要闪，闪了反而影响看排版
    if (p === '/api/preview') st.flash = 0;
    const q = { t: u.searchParams.get('t') || '' };
    const tpl = pickTemplate(st, q);
    const S = await loadAll();
    return send(res, 200, renderKindle(st, tpl, S));
  }

  send(res, 404, JSON.stringify({ ok: false, err: '没有这个路径：' + p }), 'application/json; charset=utf-8');
});

// 只要外部设备连上来就先记一条，哪怕它发的根本不是 HTTP。
// Kindle 打不开时这两种情况差别很大：
//   有 TCP 没有 HTTP  → 它发的东西被丢弃了（典型是走了 TLS/HTTPS）
//   连 TCP 都没有     → 包没到这台机器（网络隔离、或者根本没连对 WiFi）
const LOCAL_IPS = new Set(['127.0.0.1', '::1', '192.168.0.100', '100.117.132.25']);
server.on('connection', (sock) => {
  const ip = String(sock.remoteAddress || '').replace(/^::ffff:/, '');
  if (LOCAL_IPS.has(ip)) return; // 本机和编辑器自己的连接不刷屏
  alog('TCP from ' + ip + ':' + sock.remotePort);
});

server.on('clientError', (err, sock) => {
  const ip = String(sock && sock.remoteAddress || '').replace(/^::ffff:/, '');
  const head = sock && sock._kindleHead ? sock._kindleHead : '';
  alog('报到但无法解析 from ' + ip + ' code=' + (err && err.code) + ' first=' + head);
  try {
    sock.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  } catch (e) {}
});

// ---- 云端入口：自带 cloudflared 起一条临时隧道 ----
// 为什么需要它：Kindle 5.16.4 之后的浏览器拒绝「直接访问内网 IP」
// （连 192.168.0.1 这种路由器页都打不开，且不会发出任何请求），
// 但「普通域名 + HTTPS」是放行的。所以给 Kindle 一个域名，而不是一个 IP。
// 隧道地址每次重启都会变，写进 tunnel.txt，编辑器里直接显示，不用记。
let TUNNEL_URL = '';
let cfProc = null, cfRetry = 0;
const CF_BIN = path.join(__dirname, 'bin', 'cloudflared');

function tunnelFile() { return path.join(DATA_DIR, 'tunnel.txt'); }

function startTunnel() {
  if (process.env.MOSHAN_KINDLE_NO_TUNNEL === '1') return;
  if (cfProc) return;
  if (!fs.existsSync(CF_BIN)) return;
  const { spawn } = require('child_process');
  cfProc = spawn(CF_BIN, ['tunnel', '--url', 'http://127.0.0.1:' + PORT, '--no-autoupdate'],
    { cwd: path.dirname(CF_BIN), stdio: ['ignore', 'pipe', 'pipe'] });
  const scan = (buf) => {
    const m = buf.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && m[0] !== TUNNEL_URL) {
      TUNNEL_URL = m[0];
      try { fs.writeFileSync(tunnelFile(), TUNNEL_URL + '\n'); } catch (e) {}
      console.log('云端入口（Kindle 用这个）: ' + TUNNEL_URL);
    }
  };
  cfProc.stdout.on('data', scan);
  cfProc.stderr.on('data', scan);
  cfProc.on('error', (e) => { alog('tunnel 起不来 ' + e.message); cfProc = null; });
  cfProc.on('exit', (code) => {
    cfProc = null;
    const wait = Math.min(60, 4 * Math.pow(2, Math.min(cfRetry++, 4)));
    alog('tunnel 退出 code=' + code + '，' + wait + 's 后重开');
    setTimeout(startTunnel, wait * 1000);
  });
}

const BIND = process.env.MOSHAN_KINDLE_BIND || '0.0.0.0';
server.listen(PORT, BIND, () => {
  console.log('kindle 看板插件：编辑器 http://127.0.0.1:' + PORT + '/edit');
  console.log('Kindle 打开：http://' + String(require('os').hostname() || '').replace(/\.local$/i, '').toLowerCase() + '.local:' + PORT + '  （局域网 mDNS，不经过公网）');
  console.log('数据：' + STATE_FILE);
  // 隧道默认关闭（走公网 = 内容出境 + 无鉴权）。要临时开：MOSHAN_KINDLE_NO_TUNNEL=0
  if (process.env.MOSHAN_KINDLE_NO_TUNNEL !== '1') {
    try { TUNNEL_URL = fs.readFileSync(tunnelFile(), 'utf8').trim(); } catch (e) {}
  }
  startTunnel();
  const st = loadState();
  if (!fs.existsSync(STATE_FILE)) {
    try { saveState(st); } catch (e) {}
  }
  // 预热：overview 冷起来要 6 秒，先把它拉进缓存，Kindle 第一次打开才不会一片「—」
  ovData().catch(() => {});
});

// 记下每个新连接开头 24 字节，判断是不是 TLS 握手（16 03 01 …）
// 只是旁听：额外挂一个 data 监听器不会消费数据，HTTP 解析器照常收得到。
server.prependListener('connection', (sock) => {
  sock.once('data', (buf) => {
    try {
      const ip = String(sock.remoteAddress || '').replace(/^::ffff:/, '');
      if (LOCAL_IPS.has(ip)) return;
      sock._kindleHead = buf.slice(0, 24).toString('hex');
      const isTls = buf[0] === 0x16 && buf[1] === 0x03;
      alog('首包 ' + ip + ' ' + (isTls
        ? 'TLS 握手（它在试 HTTPS）'
        : JSON.stringify(buf.slice(0, 40).toString('utf8').replace(/[^\x20-\x7e]/g, '.'))));
    } catch (e) {}
  });
});
