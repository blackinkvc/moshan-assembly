# 阅读（reader）

本地看 `08-阅读` 里存下来的文章。Swift 单二进制，替代 `cuntu/reader.py`。

- 中台：`id` 与内置那条同名，装进 live 车道后会顶掉它（8772 的 Python 版仍可单独开）
- 两个出口：`GET /` 是网页版（中台 `/px/reader/` 反代嵌入、手机也能看）；
  `/api/cards` + `/api/items` 给墨山原生窗口，它不装浏览器引擎

## 数据（一个字没改契约）

```
<数据根>/<主题>/<文章>/article.json       元数据
<数据根>/<主题>/<文章>/正文.md            正文（极简五种块）
<数据根>/<主题>/<文章>/images/*           正文里的图
<数据根>/<主题>/<文章>/annotations.json   划线 + 笔记
<数据根>/_已读.json       {"rels":[...]}
<数据根>/_收藏.json       {"dirs":[...]}
<数据根>/_喜欢作者.json   {"authors":[...]}
<数据根>/_书签.json       {"items":{rel:{pct,at}}}
```

跟 Python 版**共用同一批文件**，谁写的另一边都认 —— 可以一边开着对照，随时回退。
`at` / `created_at` 一律 `yyyy-MM-dd HH:mm:ss`，跟 Python 的 `_NOW()` 一致。

> 图片文件名可能是 `01..png`（双点），那是 cuntu 存图生成的，不是 bug。

## 划线 offset 的口径（别自己发明）

Python 版**全在浏览器里算**，用的是 `Range.toString().length` 和 `String.slice()`，
也就是 **UTF-16 索引**，不是 Unicode 标量。所以：

- Swift 端只透传和清洗 `start` / `end`，**绝不用 `String.count` 或 `unicodeScalars` 去碰它**
- 页面渲染必须遵守同一个不变量：**正文 DOM 的文本 === 正文原文**
  - 按行切块，每块记 `start/end`（UTF-16）
  - markdown 标记（`## `、`- `、`> `、整行图片）塞进 `.mk`（`display:none`），但**照样计入文本长度**
  - `Range.toString()` 不看 CSS，所以隐藏标记不影响取偏移
- 实测：`document.getElementById('artbody').textContent === 正文原文` 在 24 篇上逐字相等
  （含 emoji 代理对与 11550 字长文），划线在两边位置一致

改渲染时这条不变量一破，划线就整体错位 —— 加隐藏元素可以，**增删可见文字不行**。

## 接口

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/api/ping` | 判活（基座 20 秒等不到就杀进程组） |
| GET | `/api/cards` | 原生窗口的卡片（未读篇数 / 总篇数 / 主题数 / 书签数） |
| GET | `/api/items?limit=50` | 原生窗口的列表（有书签的 badge 显示「读到 48%」） |
| GET | `/api/data` | 网页用的全量列表（含 `bookmarks`、`likes`） |
| GET | `/api/stamp` | 目录指纹（前端 6 秒轮询，变了才重拉） |
| GET | `/api/text?rel=` | 某篇正文 |
| GET | `/api/img?rel=&f=` | 正文里的图 |
| GET | `/api/annot?rel=` | 某篇的划线 / 手记 |
| POST | `/api/read` | `{rel, on}` 已读 |
| POST | `/api/fav` | `{rel, on}` 收藏 |
| POST | `/api/like` | `{author, on}` 喜欢作者（按作者名，不是按篇） |
| POST | `/api/bm` | `{rel, pct}` 记书签（滚动比例 0~1）；`pct:null` 取消 |
| POST | `/api/annot` | `{rel, notes, highlights}` 整体覆盖保存 |
| POST | `/api/rebuild` | 手动重扫 |

## 嵌进中台的坑

中台对 `url` 以 `/` 开头的入口会**整页跳转**，只有绝对地址才走内嵌舞台
（`openEmbed` → `embedUrl` 兜底拼 `/px/<id>/`）。所以 `~/_工作台/plugins.json`
里这条要写 `http://127.0.0.1:8775/`。

反代只改写 HTML 里的 `="/..."`，**不动 JS 里拼出来的地址**。页面里所有请求
（含 `<img src>`）都过 `PX` 前缀：

```js
const PX = location.pathname.startsWith('/px/')
  ? '/px/' + location.pathname.split('/')[2] : '';
```

不写就是「页面能开、列表一直空、图全裂」。

## 开发

```bash
./build.sh                                   # → bin/reader
python3 tools/pluginctl.py check reader
python3 tools/pluginctl.py install reader --lane dev --from dir
python3 tools/pluginctl.py start reader      # dev 车道，端口 8885
```

改完只想换二进制、保住调试数据时，别用 `install`（它整目录换掉，`.dev/` 不在包里）：

```bash
./build.sh && cp bin/reader ~/Library/Application\ Support/cn.moshan.assembly/_插件/reader/bin/reader
python3 tools/pluginctl.py stop reader --lane dev && python3 tools/pluginctl.py start reader --lane dev
```

重装后要再放一次样本：

```bash
ditto ~/Documents/Moshan/08-阅读 \
  ~/Library/Application\ Support/cn.moshan.assembly/_插件/reader/.dev/data
curl -s -X POST http://127.0.0.1:8885/api/rebuild
```

## 还没做

- 标签增删 / 改主题（移目录）/ 回收站还原
- 摘要（依赖 cuntu 的 Python 子进程，不迁）
- 手机端已经能开（同一份 HTML），但没有做离线 / 手势优化
