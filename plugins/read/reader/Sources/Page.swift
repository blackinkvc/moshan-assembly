import Foundation

// 页面：内嵌一份单页 HTML，给网页版 / 手机 / iframe 用。
//
// 规矩（docs/PLUGIN-WORKFLOW.md 第 7 节）：
//   · 不引 CDN、不用远程字体 —— 断网也要能开
//   · 紧凑、无侧边栏、深浅色跟随 prefers-color-scheme
//   · 跟 /api/cards 读同一份数据，不为页面另算一套
//
// 墨山的老坑：嵌进中台走的是 /px/<id>/ 同源反代，反代只改写 HTML 里的
// `="/..."`，**不动 JS 里拼出来的地址**。所以下面所有请求都过 PX 前缀，
// 不写就是「页面能开、列表一直空」。
//
// 划线 offset 的口径（照 Python 版，别自己发明）：
//   正文按行切块，每块记 start/end（UTF-16 索引）；markdown 标记（`## `、`- `、
//   `> `、整行图片）塞进 display:none 的 .mk 里，正文文字用原文 slice 拼回去。
//   于是「DOM 里的文本长度 === 正文原文长度」，Range.toString().length 天然
//   就等于字符偏移；图片行虽不可见但照样占长度。改渲染时这一点不能破。

func pageHTML() -> String {
    return #"""
<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>阅读</title>
<style>
:root{
  --bg:#faf9f6; --fg:#2b2b28; --dim:#8a8a82; --line:#e7e4dc;
  --card:#fff; --accent:#3b6ea5; --chip:#efede7;
  --y:#ffe27a; --g:#a8e6a1; --b:#a9d5f5; --p:#f7b8d0;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#10141a;--fg:#e9ecf3;--dim:#8b94a3;--line:#232a35;
        --card:#161c25;--accent:#6aa9e0;--chip:#1d2530;
        --y:#7a6320;--g:#2f6b3a;--b:#28567a;--p:#7a3452}
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--fg)}
body{font:13.5px/1.7 -apple-system,'PingFang SC','Hiragino Sans GB',system-ui,sans-serif;
     -webkit-text-size-adjust:100%}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
header{position:sticky;top:0;z-index:5;background:var(--bg);
       padding:10px 14px 6px;border-bottom:1px solid var(--line)}
.h1{display:flex;align-items:baseline;gap:8px;font-size:15px;font-weight:600}
.sum{font-size:12px;font-weight:400;color:var(--dim)}
.chips{display:flex;gap:6px;overflow-x:auto;margin-top:7px;padding-bottom:1px;
       scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;padding:3px 10px;border-radius:999px;background:var(--chip);
      font-size:12px;color:var(--dim);white-space:nowrap}
.chip.on{background:var(--accent);color:#fff}
.chip b{font-weight:500;opacity:.62;margin-left:3px}
main{padding:2px 0 44px}
.item{display:block;width:100%;text-align:left;padding:9px 14px;
      border-bottom:1px solid var(--line)}
.item:active{background:var(--chip)}
.tt{display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:500;
    line-height:1.45}
.tt i{flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:var(--accent);
      opacity:0}
.tt i.new{opacity:1}
.tt span{overflow:hidden;text-overflow:ellipsis;display:-webkit-box;
         -webkit-line-clamp:2;-webkit-box-orient:vertical}
.sub{margin-top:2px;font-size:11.5px;color:var(--dim);
     white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bmp{height:2px;background:var(--line);border-radius:1px;margin-top:6px;overflow:hidden}
.bmp i{display:block;height:100%;background:var(--accent)}
.empty{padding:40px 14px;text-align:center;color:var(--dim);line-height:2}
/* 读正文时把列表的标题栏收掉：两层 sticky 会白占掉 90px 高度 */
body.reading header{display:none}
#art{display:none}
#art.on{display:block}
.artbar{position:sticky;top:0;z-index:5;background:var(--bg);
        padding:8px 16px;border-bottom:1px solid var(--line)}
/* 内层跟正文同宽同左边界，不然「返回」贴着屏幕边、正文缩在中间，看着散 */
.artbar .in{display:flex;align-items:center;gap:10px;
            width:100%;max-width:680px;margin:0 auto}
.artbar button{font-size:12.5px;color:var(--accent);padding:2px 0}
.artbar em{font-style:normal;font-size:11.5px;color:var(--dim);margin-left:auto;
           white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.artbar b{font-weight:500}
.wrap{padding:14px 16px 96px;max-width:680px;margin:0 auto}
h2{font-size:19px;line-height:1.45;margin:0 0 6px;font-weight:600}
.meta{font-size:11.5px;color:var(--dim);margin-bottom:14px;
      padding-bottom:12px;border-bottom:1px solid var(--line)}
.meta a{color:var(--accent);text-decoration:none}

/* 正文：块与标记分离，.mk 不可见但占文本长度 —— 划线的命根子 */
.body .mk{display:none}
/* 段内换行照原样保留（pre-wrap）：抓回来的正文常常一句一行、通篇没有空行，
   改成合并空白会糊成一整坨，这个试过了。空行仍然分段，段落之间才有呼吸。 */
.body .mdp{margin:0 0 13px;text-align:justify;white-space:pre-wrap}
.body .mdh{font-size:15.5px;line-height:1.5;font-weight:600;margin:20px 0 9px;
           white-space:normal}
.body .mdli{margin:0 0 7px;padding-left:15px;position:relative;white-space:normal}
.body .mdli::before{content:'';position:absolute;left:3px;top:.78em;width:4px;height:4px;
                    border-radius:50%;background:var(--dim)}
.body .mdq{margin:0 0 13px;padding:1px 0 1px 11px;border-left:2px solid var(--line);
           color:var(--dim);white-space:normal}
.body figure{margin:0 0 14px}
.body figure img{display:block;width:100%;height:auto;border-radius:8px;background:var(--chip)}
.body mark{border-radius:2px;color:inherit;padding:0}
mark.hl-yellow{background:var(--y)}
mark.hl-green{background:var(--g)}
mark.hl-blue{background:var(--b)}
mark.hl-pink{background:var(--p)}

.tools{position:fixed;left:0;right:0;bottom:0;padding:8px 16px;
       background:color-mix(in srgb,var(--bg) 88%,transparent);
       backdrop-filter:saturate(180%) blur(12px);border-top:1px solid var(--line)}
.tools .in{display:flex;gap:8px;width:100%;max-width:680px;margin:0 auto;
           overflow-x:auto;scrollbar-width:none}
.tools .in::-webkit-scrollbar{display:none}
.tools button{flex:0 0 auto;padding:5px 12px;border-radius:999px;background:var(--chip);
              font-size:12px;color:var(--dim);white-space:nowrap}
.tools button.on{background:var(--accent);color:#fff}

/* 选色浮条 */
#selbar{position:fixed;z-index:30;display:none;align-items:center;gap:2px;
        padding:5px 7px;border-radius:10px;background:var(--card);
        box-shadow:0 6px 22px rgba(0,0,0,.18);border:1px solid var(--line)}
#selbar.on{display:flex}
#selbar .sw{width:20px;height:20px;border-radius:50%;border:1px solid rgba(0,0,0,.12)}
#selbar .txt{font-size:12px;color:var(--dim);padding:2px 6px}
.sw.yellow{background:var(--y)} .sw.green{background:var(--g)}
.sw.blue{background:var(--b)} .sw.pink{background:var(--p)}
.sw.on{outline:2px solid var(--accent);outline-offset:1px}

/* 划线抽屉 */
#anPanel{position:fixed;left:0;right:0;bottom:0;z-index:25;display:none;
         background:var(--card);border-top:1px solid var(--line);
         max-height:52vh;border-radius:12px 12px 0 0;
         box-shadow:0 -8px 28px rgba(0,0,0,.14)}
#anPanel.on{display:block}
/* 抽屉开着就把底部工具栏让出来，别叠在一起 */
body.panel .tools{display:none}
.anbar{display:flex;align-items:center;gap:8px;padding:9px 15px;
       border-bottom:1px solid var(--line);font-size:12.5px}
.anbar b{font-weight:600}
.anbar span{color:var(--dim);font-size:11.5px}
.anbar button{margin-left:auto;font-size:12px;color:var(--accent)}
.anbar button + button{margin-left:10px}
#anList{overflow-y:auto;max-height:calc(52vh - 42px);padding:4px 0 10px}
.anrow{display:block;width:100%;text-align:left;padding:8px 15px;
       border-bottom:1px solid var(--line)}
.anrow .dot{display:inline-block;width:6px;height:6px;border-radius:50%;
            margin-right:7px;vertical-align:1px}
.dot.yellow{background:var(--y)} .dot.green{background:var(--g)}
.dot.blue{background:var(--b)} .dot.pink{background:var(--p)}
.dot.gray{background:var(--dim)}
.anrow .anq{font-size:12.5px}
.anrow em{display:block;font-style:normal;font-size:11.5px;color:var(--dim);
          margin-top:2px;padding-left:13px}
.anempty{padding:24px 15px;text-align:center;color:var(--dim);font-size:12.5px}
.angrp{padding:8px 15px 4px;font-size:11px;color:var(--dim);letter-spacing:.04em}

/* 笔记弹窗 */
#noteModal{position:fixed;inset:0;z-index:40;display:none;
           background:rgba(0,0,0,.34);align-items:flex-end;justify-content:center}
#noteModal.on{display:flex}
.nm{width:100%;max-width:520px;background:var(--card);border-radius:14px 14px 0 0;
    padding:14px 15px 16px;margin-bottom:0}
.nmq{font-size:12px;color:var(--dim);border-left:2px solid var(--line);
     padding-left:9px;margin-bottom:11px;max-height:66px;overflow:hidden;line-height:1.6}
.nmc{display:flex;gap:10px;margin-bottom:11px}
.nmc .sw{width:22px;height:22px;border-radius:50%;border:1px solid rgba(0,0,0,.12)}
#nmText{width:100%;min-height:74px;resize:vertical;border:1px solid var(--line);
        border-radius:9px;background:var(--bg);color:var(--fg);font:inherit;
        font-size:13px;padding:8px 10px;line-height:1.6}
.nmb{display:flex;gap:8px;margin-top:11px}
.nmb button{padding:6px 13px;border-radius:9px;background:var(--chip);font-size:12.5px}
.nmb button.pri{background:var(--accent);color:#fff;margin-left:auto}
.nmb button.dan{color:#c0392b}

#toast{position:fixed;left:50%;bottom:74px;transform:translateX(-50%);z-index:60;
       padding:7px 14px;border-radius:999px;background:rgba(0,0,0,.78);color:#fff;
       font-size:12px;opacity:0;transition:opacity .18s;pointer-events:none;
       max-width:80vw;text-align:center}
#toast.on{opacity:1}
</style></head>
<body>

<header>
  <div class="h1">阅读 <span class="sum" id="sum">读取中…</span></div>
  <div class="chips" id="views"></div>
  <div class="chips" id="topics"></div>
</header>

<main id="list"><div class="empty">读取中…</div></main>

<section id="art">
  <div class="artbar"><div class="in">
    <button id="back">← 返回</button>
    <em id="artsrc"></em>
    <button id="branch">✎ <b id="anCount">0</b></button>
  </div></div>
  <div class="wrap">
    <h2 id="arttitle"></h2>
    <div class="meta" id="artmeta"></div>
    <div class="body" id="artbody"></div>
  </div>
  <div class="tools"><div class="in">
    <button id="bbm">书签</button>
    <button id="bsub">已读</button>
    <button id="bfav">收藏</button>
    <button id="blike">喜欢</button>
    <button id="borig">原文</button>
  </div></div>
</section>

<div id="selbar">
  <button class="sw yellow" data-hl="yellow" title="黄色划线"></button>
  <button class="sw green" data-hl="green" title="绿色划线"></button>
  <button class="sw blue" data-hl="blue" title="蓝色划线"></button>
  <button class="sw pink" data-hl="pink" title="粉色划线"></button>
  <button class="txt" data-hl="note">✎ 笔记</button>
</div>

<div id="anPanel">
  <div class="anbar"><b>标注</b><span id="anSum"></span>
    <button id="anNew">+ 手记</button><button id="anClose">收起</button></div>
  <div id="anList"></div>
</div>

<div id="noteModal">
  <div class="nm">
    <div class="nmq" id="nmQuote"></div>
    <div class="nmc" id="nmColors">
      <button class="sw yellow" data-hl="yellow"></button>
      <button class="sw green" data-hl="green"></button>
      <button class="sw blue" data-hl="blue"></button>
      <button class="sw pink" data-hl="pink"></button>
    </div>
    <textarea id="nmText" placeholder="写点什么…"></textarea>
    <div class="nmb">
      <button id="nmDel" class="dan">删除</button>
      <button id="nmCancel">取消</button>
      <button id="nmSave" class="pri">保存</button>
    </div>
  </div>
</div>

<div id="toast"></div>

<script>
// 嵌进中台是 /px/reader/ 同源反代；独立打开时是 /。所有接口都得带这个前缀。
const PX = location.pathname.startsWith('/px/')
  ? '/px/' + location.pathname.split('/')[2] : '';

let DATA = {articles:[], topics:[], bookmarks:{}, likes:[]};
let VIEW = 'all', TOPIC = '', CUR = null, TXT = '';
let ANN = {notes:[], highlights:[]};
let SEL = null, NM = null, nmColor = 'yellow';
let saveT = null, bmT = null, dirty = false;

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const COLORS = ['yellow','green','blue','pink'];
const cOK = c => COLORS.indexOf(c) >= 0 ? c : 'yellow';

async function api(p, body){
  const opt = body == null
    ? {cache:'no-store'}
    : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)};
  try{
    const r = await fetch(PX + p, opt);
    const t = await r.text();
    let j = null;
    try{ j = JSON.parse(t); }catch(e){ j = {ok:false, error:'返回不是 JSON'}; }
    if(!r.ok && j.ok !== false) j.ok = false;
    return j;
  }catch(e){ return {ok:false, error:String(e.message||e)}; }
}

let toastT = null;
function toast(msg){
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2200);
}

function kfmt(n){
  if(!n) return '';
  if(n < 1000) return n + ' 字';
  return (n/1000).toFixed(n < 10000 ? 1 : 0) + 'k 字';
}
function pad2(n){ return n < 10 ? '0' + n : '' + n; }
function stampNow(){
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth()+1) + '-' + pad2(d.getDate())
    + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function newId(){
  return 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function bmOf(rel){
  const v = DATA.bookmarks ? DATA.bookmarks[rel] : null;
  return (v == null) ? null : v;
}

// ---------- 列表 ----------

const VIEWS = [['all','全部'],['unread','未读'],['bm','书签'],['fav','收藏'],['mark','标记']];

function filtered(){
  return DATA.articles.filter(a => {
    if(TOPIC && a.topic !== TOPIC) return false;
    if(VIEW === 'unread') return !a.read;
    if(VIEW === 'bm') return bmOf(a.rel) != null;
    if(VIEW === 'fav') return !!a.fav;
    if(VIEW === 'mark') return (a.note_count||0) + (a.hl_count||0) > 0;
    return true;
  });
}

function paint(){
  const unread = DATA.articles.filter(a => !a.read).length;
  const bmN = Object.keys(DATA.bookmarks || {}).length;
  $('sum').textContent = DATA.articles.length + ' 篇 · 未读 ' + unread
    + (bmN ? ' · 书签 ' + bmN : '');

  const base = DATA.articles.filter(a => !TOPIC || a.topic === TOPIC);
  const vc = {};
  VIEWS.forEach(v => {
    vc[v[0]] = base.filter(a =>
      v[0] === 'all' ? true
      : v[0] === 'unread' ? !a.read
      : v[0] === 'bm' ? bmOf(a.rel) != null
      : v[0] === 'fav' ? !!a.fav
      : (a.note_count||0)+(a.hl_count||0) > 0).length;
  });

  $('views').innerHTML = VIEWS.map(v =>
    '<button class="chip' + (VIEW === v[0] ? ' on' : '') + '" data-v="' + v[0] + '">'
    + v[1] + '<b>' + vc[v[0]] + '</b></button>').join('');

  const tAll = DATA.articles.length;
  $('topics').innerHTML = ['', ...DATA.topics].map(t => {
    const n = t ? DATA.articles.filter(a => a.topic === t).length : tAll;
    return '<button class="chip' + ((TOPIC || '') === t ? ' on' : '') + '" data-t="'
      + esc(t) + '">' + esc(t || '全部主题') + '<b>' + n + '</b></button>';
  }).join('');

  const rows = filtered();
  if(!rows.length){
    $('list').innerHTML = '<div class="empty">' + (DATA.articles.length
      ? '这个筛选下没有文章'
      : '数据目录里还没有文章') + '</div>';
    return;
  }
  $('list').innerHTML = rows.map(a => {
    const bits = [a.author || a.platform || '未署名', a.topic, kfmt(a.chars)];
    const mk = (a.note_count||0) + (a.hl_count||0);
    if(mk) bits.push('标记 ' + mk);
    const bm = bmOf(a.rel);
    return '<button class="item" data-rel="' + esc(a.rel) + '">'
      + '<div class="tt"><i class="' + (a.read ? '' : 'new') + '"></i>'
      + '<span>' + esc(a.title) + '</span></div>'
      + '<div class="sub">' + esc(bits.filter(Boolean).join(' · ')) + '</div>'
      + (bm != null ? '<div class="bmp"><i style="width:'
          + Math.round(bm * 100) + '%"></i></div>' : '')
      + '</button>';
  }).join('');
}

function viewList(){
  flushAnn();
  hideSel();
  closePanel();
  CUR = null; TXT = ''; ANN = {notes:[], highlights:[]};
  document.body.classList.remove('reading');
  $('art').classList.remove('on');
  $('list').style.display = '';
  window.scrollTo(0, 0);
  paint();
}

// ---------- 正文：按偏移渲染 ----------
//
// 五种块：![图] / # 标题 / - 列表 / > 引用 / 段落。没有粗体斜体链接。
// 每块都带上原文的 start/end；标记本身放进 .mk（display:none）但计入文本长度，
// 所以 DOM 文本 === 正文原文，字符偏移才对得上。

const MD_IMG = /^!\[[^\]]*\]\(([^)]+)\)$/;

function imgURL(src){
  if(/^https?:/i.test(src)) return src;
  return PX + '/api/img?rel=' + encodeURIComponent(CUR || '') + '&f=' + encodeURIComponent(src);
}

function bodyBlocks(T){
  const out = [], lines = T.split('\n');
  let pos = 0, plain = null;
  const flush = () => { if(plain){ out.push(plain); plain = null; } };
  lines.forEach((ln, i) => {
    const len = ln.length + (i < lines.length - 1 ? 1 : 0);
    const st = pos, en = pos + len;
    pos = en;
    const t = ln.trim();
    let m;
    if(t.startsWith('![') && (m = MD_IMG.exec(t))){
      // mk 要把行尾换行也带上：它代表这一行在原文里的字符数，少一个 \n 后面全错位
      flush();
      out.push({t:'img', s:st, e:en, src:m[1], mk:ln + (i < lines.length - 1 ? '\n' : '')});
      return;
    }
    if((m = /^(#{1,6}) /.exec(ln))){ flush(); out.push({t:'h', s:st, e:en, mk:m[0]}); return; }
    if(/^[-*] /.test(ln)){ flush(); out.push({t:'li', s:st, e:en, mk:ln.slice(0,2)}); return; }
    if(/^> /.test(ln)){ flush(); out.push({t:'q', s:st, e:en, mk:'> '}); return; }
    // 空行 = 分段。它的换行必须留在 DOM 里（并进上一段尾部），
    // 少一个字符后面所有偏移全错，所以不能直接丢掉。
    if(!t){
      if(plain){ plain.e = en; flush(); }
      else { out.push({t:'raw', s:st, e:en}); }
      return;
    }
    if(!plain) plain = {t:'p', s:st, e:en};
    else plain.e = en;
  });
  flush();
  return out;
}

function emitText(el, a, b, hs){
  const T = TXT;
  let p = a;
  for(let k = 0; k < hs.length; k++){
    const h = hs[k];
    if((h.end||0) <= a) continue;
    if((h.start||0) >= b) break;
    // 两条划线重叠时，后面的从上一个结尾处续，别把文字重复渲染一遍
    const s = Math.max(a, h.start||0, p);
    const e = Math.min(b, h.end||0);
    if(e <= s) continue;
    if(s > p) el.appendChild(document.createTextNode(T.slice(p, s)));
    const m = document.createElement('mark');
    m.className = 'hl-' + cOK(h.color);
    m.textContent = T.slice(s, e);
    m.dataset.hid = h.id || '';
    if((h.note||'').trim()) m.title = '笔记：' + h.note;
    el.appendChild(m);
    p = e;
  }
  if(p < b) el.appendChild(document.createTextNode(T.slice(p, b)));
}

function renderBody(){
  const box = $('artbody');
  box.textContent = '';
  const hs = (ANN.highlights||[]).slice().sort((x,y) => (x.start||0) - (y.start||0));
  bodyBlocks(TXT).forEach(b => {
    if(b.t === 'img'){
      const fig = document.createElement('figure');
      const im = document.createElement('img');
      im.src = imgURL(b.src); im.loading = 'lazy'; im.alt = ''; im.decoding = 'async';
      fig.appendChild(im);
      const mk = document.createElement('span');
      mk.className = 'mk'; mk.textContent = b.mk;
      fig.appendChild(mk);
      box.appendChild(fig);
      return;
    }
    if(b.t === 'raw'){
      // 孤立的空行：文本得留着（偏移要连续），但一点高度都不该占
      const sp = document.createElement('span');
      sp.className = 'mk';
      sp.textContent = TXT.slice(b.s, b.e);
      box.appendChild(sp);
      return;
    }
    if(b.t === 'p'){
      const el = document.createElement('div');
      el.className = 'mdp';
      emitText(el, b.s, b.e, hs);
      box.appendChild(el);
      return;
    }
    const el = document.createElement(b.t === 'h' ? 'h3' : 'div');
    el.className = b.t === 'h' ? 'mdh' : (b.t === 'li' ? 'mdli' : 'mdq');
    const mk = document.createElement('span');
    mk.className = 'mk'; mk.textContent = b.mk;
    el.appendChild(mk);
    emitText(el, b.s + b.mk.length, b.e, hs);
    box.appendChild(el);
  });
}

// ---------- 打开文章 ----------

async function open(rel){
  const a = DATA.articles.find(x => x.rel === rel);
  if(!a) return;
  await flushAnn();

  CUR = rel;
  $('arttitle').textContent = a.title;
  $('artsrc').textContent = [a.author, a.platform].filter(Boolean).join(' · ');
  $('artmeta').innerHTML = [
    esc(a.topic), kfmt(a.chars),
    a.saved_at ? ('存于 ' + esc(a.saved_at.slice(0,10))) : '',
    a.url ? ('<a href="' + esc(a.url) + '" target="_blank" rel="noopener">原文</a>') : ''
  ].filter(Boolean).join(' · ');
  $('artbody').innerHTML = '<p style="color:var(--dim)">读取正文…</p>';
  $('list').style.display = 'none';
  document.body.classList.add('reading');
  $('art').classList.add('on');
  window.scrollTo(0, 0);

  const [tr, ar] = await Promise.all([
    fetch(PX + '/api/text?rel=' + encodeURIComponent(rel), {cache:'no-store'}),
    api('/api/annot?rel=' + encodeURIComponent(rel))
  ]);
  TXT = tr.ok ? await tr.text() : '';
  ANN = (ar && ar.ok)
    ? {notes: ar.notes || [], highlights: ar.highlights || []}
    : {notes: [], highlights: []};

  renderBody();
  renderAnn();
  syncTools();
  applyBm();
  if(!a.read) markRead(true, true);
}

function readPct(){
  const max = document.documentElement.scrollHeight - window.innerHeight;
  if(max <= 0) return 0;
  return Math.max(0, Math.min(1, window.scrollY / max));
}

function applyBm(){
  const pct = bmOf(CUR);
  if(pct == null){ window.scrollTo(0, 0); return; }
  const put = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if(max > 0) window.scrollTo(0, Math.max(0, Math.min(1, pct)) * max);
  };
  put();
  // 图是懒加载的，马上设会落在半空，等版面稳了再对两次
  setTimeout(put, 320);
  setTimeout(put, 900);
}

// ---------- 工具栏 ----------

function syncTools(){
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a) return;
  const bm = bmOf(CUR);
  $('bbm').className = bm != null ? 'on' : '';
  $('bbm').textContent = bm != null ? ('书签 ' + Math.round(bm*100) + '%') : '书签';
  $('bsub').className = a.read ? 'on' : '';
  $('bsub').textContent = a.read ? '已读' : '标为已读';
  $('bfav').className = a.fav ? 'on' : '';
  $('blike').className = a.liked ? 'on' : '';
  $('blike').textContent = a.liked ? '已喜欢作者' : '喜欢作者';
  $('blike').style.display = a.author ? '' : 'none';
  $('borig').style.display = a.url ? '' : 'none';
  $('anCount').textContent = (ANN.highlights || []).length;
}

async function markRead(on, quiet){
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a) return;
  const r = await api('/api/read', {rel: CUR, on});
  if(!r || !r.ok){ if(!quiet) toast('保存失败'); return; }
  a.read = on;
  syncTools();
  paint();
}

$('bsub').addEventListener('click', () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(a) markRead(!a.read, false);
});

$('bfav').addEventListener('click', async () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a) return;
  const on = !a.fav;
  const r = await api('/api/fav', {rel: CUR, on});
  if(!r || !r.ok){ toast('收藏保存失败'); return; }
  a.fav = on;
  syncTools(); paint();
  toast(on ? '已收藏' : '已取消收藏');
});

$('blike').addEventListener('click', async () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a || !a.author) return;
  const on = !a.liked;
  const r = await api('/api/like', {author: a.author, on});
  if(!r || !r.ok){ toast('保存失败'); return; }
  DATA.likes = r.likes || [];
  DATA.articles.forEach(x => {
    if(x.author === a.author) x.liked = on;
  });
  syncTools(); paint();
  toast(on ? ('已喜欢 ' + a.author) : ('取消喜欢 ' + a.author));
});

$('borig').addEventListener('click', () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(a && a.url) window.open(a.url, '_blank', 'noopener');
});

// 书签
$('bbm').addEventListener('click', async () => {
  if(!CUR) return;
  const on = bmOf(CUR) == null;
  const pct = readPct();
  const r = await api('/api/bm', {rel: CUR, pct: on ? pct : null});
  if(!r || !r.ok){ toast('书签保存失败'); return; }
  DATA.bookmarks = r.bookmarks || {};
  const a = DATA.articles.find(x => x.rel === CUR);
  if(a) a.bm = on ? pct : null;
  syncTools(); paint();
  toast(on ? ('已加书签 · 读到 ' + Math.round(pct*100) + '%') : '已取消书签');
});

// 有书签的文章滚动时静默更新位置（不弹提示）
window.addEventListener('scroll', () => {
  if(!CUR || bmOf(CUR) == null) return;
  clearTimeout(bmT);
  bmT = setTimeout(async () => {
    if(!CUR || bmOf(CUR) == null) return;
    const pct = readPct();
    // 翻回顶部看一眼不算「读到头了」：别把好端端的书签冲成 0%
    if(pct < 0.01 && (bmOf(CUR) || 0) > 0.05) return;
    const r = await api('/api/bm', {rel: CUR, pct});
    if(r && r.ok && r.bookmarks){
      DATA.bookmarks = r.bookmarks;
      const a = DATA.articles.find(x => x.rel === CUR);
      if(a) a.bm = pct;
      syncTools();
    }
  }, 700);
}, {passive:true});

// ---------- 划线 ----------

function selRange(){
  const box = $('artbody');
  const sel = window.getSelection();
  if(!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const rg = sel.getRangeAt(0);
  if(!box.contains(rg.startContainer) || !box.contains(rg.endContainer)) return null;
  const text = rg.toString();
  if(!text.trim()) return null;
  const pre = document.createRange();
  pre.selectNodeContents(box);
  pre.setEnd(rg.startContainer, rg.startOffset);
  const start = pre.toString().length;
  return {start: start, end: start + text.length, text: text};
}

function hideSel(){
  $('selbar').classList.remove('on');
  SEL = null;
}

function showSel(x, y){
  const s = selRange();
  if(!s){ hideSel(); return; }
  SEL = s;
  const b = $('selbar');
  const w = 236;
  b.style.left = Math.max(8, Math.min(x - 80, window.innerWidth - w)) + 'px';
  b.style.top = Math.max(8, y - 52) + 'px';
  b.classList.add('on');
}

document.addEventListener('mouseup', e => {
  if(!$('art').classList.contains('on')) return;
  if($('noteModal').classList.contains('on')) return;
  if(e.target.closest && e.target.closest('#selbar,#anPanel,#noteModal')) return;
  setTimeout(() => showSel(e.clientX, e.clientY), 10);
});

document.addEventListener('touchend', e => {
  if(!$('art').classList.contains('on')) return;
  if($('noteModal').classList.contains('on')) return;
  if(e.target.closest && e.target.closest('#selbar,#anPanel,#noteModal')) return;
  const t = e.changedTouches && e.changedTouches[0];
  if(!t) return;
  setTimeout(() => showSel(t.clientX, t.clientY), 60);
});

function pushAnn(delay){
  dirty = true;
  clearTimeout(saveT);
  saveT = setTimeout(flushAnn, delay == null ? 400 : delay);
}

async function flushAnn(){
  if(!dirty || !CUR) return;
  const rel = CUR;
  dirty = false;
  const r = await api('/api/annot', {rel: rel, notes: ANN.notes, highlights: ANN.highlights});
  if(!r || !r.ok){
    dirty = true;
    toast('划线没存上：' + ((r && r.error) || '未知错误'));
    return;
  }
  const a = DATA.articles.find(x => x.rel === rel);
  if(a){
    a.note_count = ANN.notes.length;
    a.hl_count = ANN.highlights.length;
  }
}

function addHighlight(color, note){
  const s = SEL;
  if(!s) return;
  ANN.highlights.push({
    id: newId(), start: s.start, end: s.end, text: s.text.slice(0, 2000),
    color: color, note: note || '', created_at: stampNow()
  });
  window.getSelection().removeAllRanges();
  hideSel();
  renderBody(); renderAnn(); syncTools();
  pushAnn(300);
  toast(note ? '已划线并记笔记' : '已划线');
}

$('selbar').addEventListener('click', e => {
  const b = e.target.closest('[data-hl]');
  if(!b) return;
  const c = b.dataset.hl;
  if(c === 'note'){
    const s = SEL;
    if(!s) return;
    window.getSelection().removeAllRanges();
    hideSel();
    openNote(null, s);
  } else {
    addHighlight(c, '');
  }
});

// 点已有划线 → 编辑
$('artbody').addEventListener('click', e => {
  const m = e.target.closest('mark[data-hid]');
  if(!m) return;
  const h = (ANN.highlights || []).find(x => x.id === m.dataset.hid);
  if(h) openNote(h, null);
});

// ---------- 笔记弹窗（划线详情 / 独立笔记共用） ----------

function openNote(h, seed){
  // 划线：h 是已有那条，seed 是刚选中的范围
  NM = h ? {kind:'hl', h:h} : {kind:'hl', seed:seed};
  nmColor = h ? cOK(h.color) : 'yellow';
  $('nmQuote').textContent = h ? (h.text || '') : (seed ? seed.text : '');
  $('nmQuote').style.display = '';
  $('nmColors').style.display = '';
  $('nmText').value = h ? (h.note || '') : '';
  $('nmDel').style.display = h ? '' : 'none';
  paintColors();
  $('noteModal').classList.add('on');
  setTimeout(() => $('nmText').focus(), 60);
}

function openNoteText(n){
  // 整篇手记：跟划线不是一回事，存在 notes 数组里
  NM = {kind:'note', n:n};
  $('nmQuote').textContent = '这篇的手记';
  $('nmQuote').style.display = '';
  $('nmColors').style.display = 'none';
  $('nmText').value = n ? (n.text || '') : '';
  $('nmDel').style.display = n ? '' : 'none';
  $('noteModal').classList.add('on');
  setTimeout(() => $('nmText').focus(), 60);
}

function paintColors(){
  [...$('nmColors').children].forEach(b => {
    b.classList.toggle('on', b.dataset.hl === nmColor);
  });
}

$('nmColors').addEventListener('click', e => {
  const b = e.target.closest('[data-hl]');
  if(!b) return;
  nmColor = b.dataset.hl;
  paintColors();
});

$('nmCancel').addEventListener('click', () => {
  $('noteModal').classList.remove('on');
  NM = null;
});

$('nmSave').addEventListener('click', () => {
  const note = $('nmText').value.trim();
  if(!NM) return;
  if(NM.kind === 'note'){
    if(NM.n){
      NM.n.text = note.slice(0, 8000);
      NM.n.updated_at = stampNow();
    } else if(note){
      ANN.notes.push({id:newId(), text:note.slice(0, 8000),
                      created_at:stampNow(), updated_at:stampNow()});
    }
  } else if(NM.h){
    const h = NM.h;
    h.note = note.slice(0, 4000);
    h.color = nmColor;
  } else if(NM.seed){
    const s = NM.seed;
    ANN.highlights.push({
      id: newId(), start: s.start, end: s.end, text: s.text.slice(0, 2000),
      color: nmColor, note: note.slice(0, 4000), created_at: stampNow()
    });
  }
  $('noteModal').classList.remove('on');
  NM = null;
  renderBody(); renderAnn(); syncTools();
  pushAnn(300);
  toast('已保存');
});

$('nmDel').addEventListener('click', () => {
  if(!NM) return;
  if(NM.kind === 'note' && NM.n){
    ANN.notes = (ANN.notes || []).filter(x => x.id !== NM.n.id);
  } else if(NM.h){
    ANN.highlights = (ANN.highlights || []).filter(x => x.id !== NM.h.id);
  } else { NM = null; $('noteModal').classList.remove('on'); return; }
  $('noteModal').classList.remove('on');
  NM = null;
  renderBody(); renderAnn(); syncTools();
  pushAnn(300);
  toast('已删除');
});

$('anNew').addEventListener('click', () => { closePanel(); openNoteText(null); });

// ---------- 划线抽屉 ----------

function renderAnn(){
  const hs = (ANN.highlights || []).slice().sort((x,y) => (x.start||0) - (y.start||0));
  const ns = ANN.notes || [];
  $('anCount').textContent = hs.length;
  const nh = hs.filter(h => (h.note||'').trim()).length;
  $('anSum').textContent = (hs.length || ns.length)
    ? (hs.length + ' 划线 · ' + (nh + ns.length) + ' 笔记') : '';

  let html = hs.map(h =>
    '<button class="anrow" data-hid="' + esc(h.id) + '">'
    + '<span class="dot ' + cOK(h.color) + '"></span>'
    + '<span class="anq">' + esc((h.text||'').slice(0, 70)) + '</span>'
    + ((h.note||'').trim() ? '<em>' + esc(h.note.slice(0, 70)) + '</em>' : '')
    + '</button>').join('');

  if(ns.length){
    html += '<div class="angrp">手记</div>' + ns.map(n =>
      '<button class="anrow" data-nid="' + esc(n.id) + '">'
      + '<span class="dot gray"></span>'
      + '<span class="anq">' + esc((n.text||'').slice(0, 70)) + '</span>'
      + '</button>').join('');
  }
  if(!html) html = '<div class="anempty">在正文里划一段文字，就能标色、记笔记</div>';
  $('anList').innerHTML = html;
}

$('anList').addEventListener('click', e => {
  const nb = e.target.closest('.anrow[data-nid]');
  if(nb){
    const n = (ANN.notes || []).find(x => x.id === nb.dataset.nid);
    if(n){ closePanel(); openNoteText(n); }
    return;
  }
  const b = e.target.closest('.anrow[data-hid]');
  if(!b) return;
  const h = (ANN.highlights || []).find(x => x.id === b.dataset.hid);
  if(!h) return;
  closePanel();
  const marks = [...document.querySelectorAll('#artbody mark[data-hid]')];
  const m = marks.find(x => x.dataset.hid === h.id);
  if(m) m.scrollIntoView({block:'center'});
  setTimeout(() => openNote(h, null), 120);
});

function closePanel(){
  $('anPanel').classList.remove('on');
  document.body.classList.remove('panel');
}

$('branch').addEventListener('click', () => {
  const on = !$('anPanel').classList.contains('on');
  $('anPanel').classList.toggle('on', on);
  document.body.classList.toggle('panel', on);
  renderAnn();
});
$('anClose').addEventListener('click', closePanel);

// ---------- 绑定 ----------

$('views').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if(!b) return;
  VIEW = b.dataset.v || 'all';
  paint();
});
$('topics').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if(!b) return;
  TOPIC = b.dataset.t || '';
  paint();
});
$('list').addEventListener('click', e => {
  const b = e.target.closest('.item');
  if(b) open(b.dataset.rel);
});
$('back').addEventListener('click', viewList);

window.addEventListener('beforeunload', () => {
  if(dirty && CUR) navigator.sendBeacon
    ? navigator.sendBeacon(PX + '/api/annot',
        new Blob([JSON.stringify({rel:CUR, notes:ANN.notes, highlights:ANN.highlights})],
                 {type:'application/json'}))
    : null;
});

// ---------- 载入 ----------

async function load(first){
  const r = await api('/api/data');
  if(!r || !r.articles){
    if(first) $('list').innerHTML = '<div class="empty">读不到数据目录</div>';
    return;
  }
  DATA = r;
  if(!DATA.bookmarks) DATA.bookmarks = {};
  if(!CUR) paint();
  else {
    // 正文开着时只刷新按钮状态，别把人正在读的那页顶掉
    syncTools();
  }
}

load(true);

// 指纹轮询：别的地方（口袋存图 / Python 版）新存了文章，这里自动出现。
let SIG = '';
setInterval(async () => {
  const s = await api('/api/stamp');
  if(!s || !s.sig) return;
  if(SIG && s.sig !== SIG && !CUR) load(false);
  SIG = s.sig;
}, 6000);
</script>
</body></html>
"""#
}
