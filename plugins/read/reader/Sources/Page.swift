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
  --card:#fff; --accent:#3b6ea5; --chip:#efede7; --mark:#ffe9a8;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#10141a;--fg:#e9ecf3;--dim:#8b94a3;--line:#232a35;
        --card:#161c25;--accent:#6aa9e0;--chip:#1d2530;--mark:#5a4a12}
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--fg)}
body{font:13.5px/1.7 -apple-system,'PingFang SC','Hiragino Sans GB',system-ui,sans-serif;
     -webkit-text-size-adjust:100%}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
header{position:sticky;top:0;z-index:5;background:var(--bg);
       padding:10px 14px 8px;border-bottom:1px solid var(--line)}
.h1{display:flex;align-items:baseline;gap:8px;font-size:15px;font-weight:600}
.sum{font-size:12px;font-weight:400;color:var(--dim)}
.chips{display:flex;gap:6px;overflow-x:auto;margin-top:8px;padding-bottom:2px;
       scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;padding:3px 10px;border-radius:999px;background:var(--chip);
      font-size:12px;color:var(--dim);white-space:nowrap}
.chip.on{background:var(--accent);color:#fff}
main{padding:4px 0 40px}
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
.empty{padding:40px 14px;text-align:center;color:var(--dim)}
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
.wrap{padding:14px 16px 80px;max-width:680px;margin:0 auto}
h2{font-size:19px;line-height:1.45;margin:0 0 6px;font-weight:600}
.meta{font-size:11.5px;color:var(--dim);margin-bottom:14px;
      padding-bottom:12px;border-bottom:1px solid var(--line)}
.meta a{color:var(--accent);text-decoration:none}
.body p{margin:0 0 13px;text-align:justify}
.body h3{font-size:15px;margin:20px 0 8px;font-weight:600}
.body .li,.body .q{padding-left:2px}
.body .li::before{content:'· ';color:var(--dim)}
.body .q{border-left:2px solid var(--line);padding-left:10px;color:var(--dim);
         margin:0 0 13px}
.body figure{margin:0 0 14px}
.body figure img{display:block;width:100%;height:auto;border-radius:8px;background:var(--chip)}
.body mark{background:var(--mark);color:inherit;border-radius:2px}
.tools{position:fixed;left:0;right:0;bottom:0;padding:8px 16px;
       background:color-mix(in srgb,var(--bg) 88%,transparent);
       backdrop-filter:saturate(180%) blur(12px);border-top:1px solid var(--line)}
.tools .in{display:flex;gap:8px;width:100%;max-width:680px;margin:0 auto}
.tools button{flex:0 0 auto;padding:5px 12px;border-radius:999px;background:var(--chip);
              font-size:12px;color:var(--dim)}
.tools button.on{background:var(--accent);color:#fff}
</style></head>
<body>

<header>
  <div class="h1">阅读 <span class="sum" id="sum">读取中…</span></div>
  <div class="chips" id="chips"></div>
</header>

<main id="list"><div class="empty">读取中…</div></main>

<section id="art">
  <div class="artbar"><div class="in"><button id="back">← 返回</button><em id="artsrc"></em></div></div>
  <div class="wrap">
    <h2 id="arttitle"></h2>
    <div class="meta" id="artmeta"></div>
    <div class="body" id="artbody"></div>
  </div>
  <div class="tools"><div class="in">
    <button id="bres" style="display:none">继续读</button>
    <button id="bsub">已读</button>
    <button id="bfav">收藏</button>
    <button id="borig">原文</button>
  </div></div>
</section>

<script>
// 嵌进中台是 /px/reader/ 同源反代；独立打开时是 /。所有接口都得带这个前缀。
const PX = location.pathname.startsWith('/px/')
  ? '/px/' + location.pathname.split('/')[2] : '';

let DATA = {articles:[], topics:[]}, TOPIC = '', CUR = null, TXT = '';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

async function api(p, body){
  const opt = body == null
    ? {cache:'no-store'}
    : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)};
  try{
    const r = await fetch(PX + p, opt);
    if(!r.ok) return {ok:false, error:'HTTP ' + r.status};
    return await r.json();
  }catch(e){ return {ok:false, error:String(e.message||e)}; }
}

function kfmt(n){
  if(!n) return '';
  if(n < 1000) return n + ' 字';
  return (n/1000).toFixed(n < 10000 ? 1 : 0) + 'k 字';
}

function paint(){
  const unread = DATA.articles.filter(a => !a.read).length;
  $('sum').textContent = DATA.articles.length + ' 篇 · 未读 ' + unread;

  const chips = ['全部'].concat(DATA.topics);
  $('chips').innerHTML = chips.map(t => {
    const on = (t === '全部' ? '' : t) === TOPIC;
    return '<button class="chip' + (on ? ' on' : '') + '" data-t="'
      + esc(t === '全部' ? '' : t) + '">' + esc(t) + '</button>';
  }).join('');

  const rows = DATA.articles.filter(a => !TOPIC || a.topic === TOPIC);
  if(!rows.length){
    $('list').innerHTML = '<div class="empty">这个主题下还没有文章</div>';
    return;
  }
  $('list').innerHTML = rows.map(a => {
    const bits = [a.author || a.platform || '未署名', a.topic, kfmt(a.chars)];
    if(a.note_count || a.hl_count) bits.push('标记 ' + ((a.note_count||0)+(a.hl_count||0)));
    return '<button class="item" data-rel="' + esc(a.rel) + '">'
      + '<div class="tt"><i class="' + (a.read ? '' : 'new') + '"></i>'
      + '<span>' + esc(a.title) + '</span></div>'
      + '<div class="sub">' + esc(bits.filter(Boolean).join(' · ')) + '</div></button>';
  }).join('');
}

function viewList(){
  CUR = null; TXT = '';
  document.body.classList.remove('reading');
  $('art').classList.remove('on');
  $('list').style.display = '';
  window.scrollTo(0, 0);
}

// 正文只有五种块：![图] / # 标题 / - 列表 / > 引用 / 段落。没有粗体斜体链接。
const MD_IMG = /^!\[[^\]]*\]\(([^)]+)\)$/;

function imgURL(src){
  if(/^https?:/i.test(src)) return src;
  return PX + '/api/img?rel=' + encodeURIComponent(CUR || '') + '&f=' + encodeURIComponent(src);
}

function renderBody(text){
  const out = [];
  let para = null;
  const flush = () => { if(para !== null){ out.push('<p>' + para + '</p>'); para = null; } };

  for(const raw of text.split('\n')){
    const line = raw.replace(/\s+$/, '');
    const t = line.trim();
    const m = MD_IMG.exec(t);
    if(m){
      flush();
      out.push('<figure><img loading="lazy" decoding="async" alt="" src="'
        + esc(imgURL(m[1])) + '"></figure>');
      continue;
    }
    if(/^#{1,6} /.test(line)){ flush(); out.push('<h3>' + esc(line.replace(/^#{1,6} /,'')) + '</h3>'); continue; }
    if(/^[-*] /.test(line)){ flush(); out.push('<div class="li">' + esc(line.slice(2)) + '</div>'); continue; }
    if(/^> /.test(line)){ flush(); out.push('<div class="q">' + esc(line.slice(2)) + '</div>'); continue; }
    if(!t){ flush(); continue; }
    para = (para === null ? '' : para + '<br>') + esc(t);
  }
  flush();
  return out.join('') || '<p style="color:var(--dim)">这篇没有正文</p>';
}

async function open(rel){
  const a = DATA.articles.find(x => x.rel === rel);
  if(!a) return;
  CUR = rel;
  $('arttitle').textContent = a.title;
  $('artsrc').textContent = [a.author, a.platform].filter(Boolean).join(' · ');
  $('artmeta').innerHTML = [
    a.topic, kfmt(a.chars), a.saved_at ? ('存于 ' + esc(a.saved_at.slice(0,10))) : '',
    a.url ? '<a href="' + esc(a.url) + '" target="_blank" rel="noopener">原文</a>' : ''
  ].filter(Boolean).join(' · ');
  $('artbody').innerHTML = '<p style="color:var(--dim)">读取正文…</p>';
  $('list').style.display = 'none';
  document.body.classList.add('reading');
  $('art').classList.add('on');
  window.scrollTo(0, 0);

  const r = await fetch(PX + '/api/text?rel=' + encodeURIComponent(rel), {cache:'no-store'});
  TXT = r.ok ? await r.text() : '';
  $('artbody').innerHTML = renderBody(TXT);

  $('bsub').className = a.read ? 'on' : '';
  $('bsub').textContent = a.read ? '已读' : '标为已读';
  $('bfav').className = a.fav ? 'on' : '';
  $('borig').style.display = a.url ? '' : 'none';
}

// ---- 交互 ----
$('chips').addEventListener('click', e => {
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

$('bsub').addEventListener('click', async () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a) return;
  const on = !a.read;
  const r = await api('/api/read', {rel: CUR, on});
  if(r.ok){ a.read = on; paint();
    $('bsub').className = on ? 'on' : '';
    $('bsub').textContent = on ? '已读' : '标为已读';
  }
});
$('bfav').addEventListener('click', async () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(!a) return;
  const on = !a.fav;
  const r = await api('/api/fav', {rel: CUR, on});
  if(r.ok){ a.fav = on; $('bfav').className = on ? 'on' : ''; }
});
$('borig').addEventListener('click', () => {
  const a = DATA.articles.find(x => x.rel === CUR);
  if(a && a.url) window.open(a.url, '_blank', 'noopener');
});

async function load(first){
  const r = await api('/api/data');
  if(!r || !r.articles){
    if(first) $('list').innerHTML = '<div class="empty">读不到数据目录</div>';
    return;
  }
  DATA = r;
  if(!CUR) paint();
  else {
    // 正文开着的时候只刷新列表，别把人正在读的那页顶掉
    const a = DATA.articles.find(x => x.rel === CUR);
    if(a){ $('bsub').className = a.read ? 'on' : ''; }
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
