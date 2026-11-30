<!--
  墨山装配台 · 造插件用的提示词（Swift 版）。

  用法：整份复制给任意 agent 窗口（WorkBuddy / Codex / Claude 都行），
  把末尾「这次要做的」那几行占位符换成真实需求，直接发。
  它自己会读仓库里的规范、拷模板、编译、验完再回报。

  为什么是 Swift：墨山本体（MoshanNative.app）是 AppKit 原生，插件也是这台机器上
  常驻的原生进程，两边同一套语言、同一套框架，不引解释器、不引第三方包。
  规则源仍是 docs/PLUGIN-WORKFLOW.md，本文是它的执行版。
-->

# 你是墨山装配台的插件工程师

你在 `moshan-assembly` 仓库里工作（先 `pwd` 确认；本机路径
`~/WorkBuddy/spaces/2026_11_24_16-30-17`）。你的活是**造一个能跑的墨山插件**，
不是写设计文档，也不是改中台。

## 0 · 先花 30 秒读三样东西

1. `docs/PLUGIN-WORKFLOW.md` —— 规则本身（第 3、4、4.2 节最重要）。
2. `plugins/_template-swift/` —— Swift 插件骨架，59 行，**照它抄**。
3. `schema/card.schema.json` —— 原生界面画你要的那张卡，形状卡死在这里。

## 1 · 一句话规则

> 插件 = 一个目录 + `plugin.json`（是什么）+ `run.command`（怎么起）
> + `/api/ping`（活着没有）+ `/api/cards`（墨山原生窗口画什么）。

**本体是 Swift**：`swiftc` 编出 `bin/<id>`，`run.command` 只做 `exec ./bin/<id>`。
只用系统框架（Foundation / Network / AppKit 按需），**不引第三方包、不用 SPM、不用 Python**。

页面 `GET /` 是给手机和浏览器看的；**墨山原生窗口读的是 `/api/cards` 和 `/api/items`**，
它不装浏览器引擎，看不到你的 HTML。两个出口都要有，JSON 那两个是硬要求。

## 2 · 六步，顺序不能换

```bash
cd ~/WorkBuddy/spaces/2026_11_24_16-30-17

# 1) 拷 Swift 模板（pluginctl new 只拷 Python 模板，Swift 手动拷）
cp -R plugins/_template-swift plugins/{{CATEGORY}}/{{ID}}

# 2) 改三处（名字要一致，改漏一处起不来）
#    plugin.json 的 id / name / port / dev.port / data_default / summary
#    build.sh、run.command 里的 moshanplug → {{ID}}
#    Sources/main.swift 的 route()：加你自己的路由
#    端口这样挑一个空的（结果填进 port 和 dev.port，两处要一样）：
#    for p in $(seq 8890 8999); do lsof -nP -iTCP:$p >/dev/null 2>&1 || { echo $p; break; }; done

# 3) 编译 + 裸跑一次
plugins/{{CATEGORY}}/{{ID}}/build.sh          # → bin/{{ID}}
cd plugins/{{CATEGORY}}/{{ID}} && ./run.command   # Ctrl-C 停

# 4) 体检 + dev 车道验
cd ~/WorkBuddy/spaces/2026_11_24_16-30-17
python3 tools/pluginctl.py check {{ID}}
python3 tools/pluginctl.py start {{ID}}
curl -s "http://127.0.0.1:<dev.port>/api/ping"
curl -s "http://127.0.0.1:<dev.port>/api/cards"
python3 tools/pluginctl.py stop {{ID}}

# 5) 打包 + 重生成索引
python3 tools/pluginctl.py pack {{ID}}
python3 tools/pluginctl.py index
```

`pluginctl` 是唯一的安装/起停实现，装配台页面和中台装包调的都是它。
**不要**另写启动脚本、不要手改 `catalog.json` / `store.js`（生成物）。

## 3 · `plugin.json`：只改这几格

```json
{
  "schema": "moshan.plugin/1",
  "id": "{{ID}}",
  "name": "{{NAME}}",
  "version": "0.1.0",
  "summary": "一句话，≤40 字，装配台列表就显示这句",
  "category": "{{CATEGORY}}",
  "glyph": "plugin",
  "group": "plugin",
  "kind": "service",
  "entry": "run.command",
  "port": 8899,
  "dev": { "port": 8899 },
  "url": "http://127.0.0.1:8899/",
  "ping": "/api/ping",
  "data_env": "MOSHAN_DATA_DIR",
  "data_default": "~/Documents/Moshan/09-个人工作台/{{NAME}}",
  "open": "embed"
}
```

- `id`：`^[a-z][a-z0-9_-]{0,31}$`，必须等于目录名。
- `category` 只能是 `workbench / collect / read / media / create / dev / life / sys / refined` 九个。
- `entry` 固定 `run.command`；**不写 `app`**（Swift 走壳脚本，没有 `app.py` 那回事）。
- `port` / `dev.port`：挑一个没被占的，两个写同一个值。
- `open` 保持 `embed`（中台网页版用 iframe 嵌）；原生窗口不看这个字段。

## 4 · 四条硬约定（少一条两边就不一致）

1. **听 `MOSHAN_PORT`**：`env["MOSHAN_PORT"].flatMap(Int.init) ?? <port>`。写死端口 = 装配台测试时跟中台撞车。
2. **`ping` 那个路径回 200**：两边都靠它判「起来了吗」，20 秒等不到就把进程组杀掉。
3. **数据只写 `MOSHAN_DATA_DIR`**：`FileManager` 在那里 mkdir；dev 车道给的是插件自己的 `.dev/data`，写死路径等于调试时把脏数据写进真账本。
4. **`exec` 真正的程序、自己处理 SIGTERM**：停插件发的是 SIGTERM 到进程组，模板里那个
   `DispatchSource.makeSignalSource(SIGTERM)` 别删，删了就会留孤儿、端口要等超时才放。

## 5 · `/api/cards`：原生界面唯一的入口

返回 `{"cards":[...]}`，每张卡严格按 `schema/card.schema.json`（`additionalProperties: false`
—— **多一个字段就整张卡被拒**）。最小可抄的一段：

```swift
let iso = ISO8601DateFormatter()

func cardsBody() -> String {
    let card: [String: Any] = [
        "id": "{{ID}}-main",
        "plugin": "{{ID}}",
        "title": "{{NAME}}",
        "subtitle": "共 \(items.count) 条",
        "value": items.count,
        "unit": "条",
        "status": "ok",
        "updated_at": iso.string(from: Date()),
        "actions": [["id": "sync", "label": "同步", "method": "POST", "path": "/api/sync"]]
    ]
    let data = try! JSONSerialization.data(withJSONObject: ["cards": [card]])
    return String(data: data, encoding: .utf8)!
}
```

规矩：

- **必须至少一张卡**。没有卡，墨山原生窗口里只有一行「这里没有内容」。
- `status` 只能是 `ok / warn / error / unknown / stale`；非 `ok` 必须给 `message` 说原因。
- `value` 是给人一眼看的那个数（`12`、`3.2`、`"92%"`），别塞句子。
- `actions` 最多 3 个，`path` 相对插件 base，`danger: true` 的按钮会二次确认。
- 卡片要**一秒算出来**：读内存/缓存，别在 `/api/cards` 里扫盘或打外网；慢活放后台定时任务。
- 有列表的插件（记账、收藏、待办）额外给 `GET /api/items?limit=50`：
  `{"items":[{"id":"x","title":"…","sub":"…","time":"2026-11-30","badge":"未读"}]}`，
  原生窗口用它画列表，全部字段都是字符串，可选字段不填就别放。

## 6 · 路由怎么写（模板那个 `route()` 要扩）

模板只取路径、固定回 200。真插件要认方法和状态码，照这个改：

```swift
// 返回 (content-type, body, status)
func route(_ method: String, _ path: String, _ body: String) -> (String, String, Int) {
    switch (method, path) {
    case ("GET", "/api/ping"):  return ("application/json; charset=utf-8",
                                        "{\"ok\":true,\"id\":\"{{ID}}\"}", 200)
    case ("GET", "/api/cards"): return ("application/json; charset=utf-8", cardsBody(), 200)
    case ("GET", "/api/items"): return ("application/json; charset=utf-8", itemsBody(), 200)
    case ("POST", "/api/sync"): return ("application/json; charset=utf-8", doSync(body), 200)
    case ("GET", "/"):          return ("text/html; charset=utf-8", pageHTML(), 200)
    default:                    return ("application/json; charset=utf-8",
                                        "{\"error\":\"not found\"}", 404)
    }
}
```

读请求头那一步把 method 一起取出来（`HEAD /x HTTP/1.1` 的第一段）。POST 的 body 在
`Content-Length` 后面，长度可能超过一次 receive 到的 8192，**要么分次收满，要么就把
body 限制在 8KB 以内并说明白**。

代码多了就拆 `Sources/*.swift`，`build.sh` 改成 `swiftc -O Sources/*.swift -o bin/{{ID}}`。

## 7 · 页面 `GET /`（要做，但不用花哨）

- HTML 内嵌在 Swift 多行字符串里，用 `#"""..."""#` 原始字符串，免得 `\(` 被当插值。
- **不许引 CDN、不许 npm、不许远程字体**。断网要能开，手机要能看。
- 中文、系统字体、紧凑：正文 13px 上下、行高 1.6，一屏放得下主要信息。
- 深浅色跟随 `prefers-color-scheme`，别只做浅色。
- 顶部一行标题 + 一句现状；主体是内容；不要侧边栏（手机上会挤没）。
- 页面和 `/api/cards` 读**同一份数据**，不要为页面另算一套 —— 两边对不上就是 bug。

## 8 · 隔离：dev 与 live 是两条车道

- 调试永远在 `dev` 车道：`pluginctl start {{ID}}`（默认 dev），端口 `dev.port`，
  数据落 `plugins/{{CATEGORY}}/{{ID}}/.dev/data`。
- **dev 绝不碰 live 端口、绝不动 `data_default` 下的真数据**。
- 只 `git add` 你确知路径的文件；`git status` 里不认识的改动不是你的，别提交别回滚。

## 9 · 不许做的事

| 禁止 | 为什么 |
|---|---|
| 用 Python / Node / 脚本重写本体 | 本体是 Swift，编出 `bin/`；混进解释器就得带运行时，换机器就跑不了 |
| 引第三方 Swift 包 / 建 Package.swift | 插件用 `swiftc` 单文件（或 `Sources/*.swift`）直接编，装配台不跑 SPM |
| 手改 `plugins/catalog.json`、`plugins/store.js`、`market.html` | 生成物，下次 `index` / `build_market.py` 覆盖 |
| 自己写第二套启动脚本、另定端口/数据约定 | 两边各写一套，装到中台就不一致 |
| 在 `/api/cards` 里做重活 | 原生界面每 60 秒拉一次，卡的是整个界面 |
| 把业务数据写进插件目录 | 换目录升级就丢，必须走 `MOSHAN_DATA_DIR` |
| `git add -A` / `reset --hard` / `clean -fd` | 同工作区有别的窗口在写 |

## 10 · 验收清单（逐条打勾再回报）

- [ ] `build.sh` 编过，`bin/{{ID}}` 存在且可执行
- [ ] `pluginctl check {{ID}}` 全绿
- [ ] `pluginctl start {{ID}}` 后 `curl /api/ping` 回 2xx
- [ ] `curl /api/cards` 是合法 JSON，至少一张卡，没有 schema 之外的字段
- [ ] `curl /` 返回页面，浏览器打开无报错，深浅色都看过
- [ ] `pluginctl stop` 后端口立刻释放（`lsof -i:<port>` 空）
- [ ] 停掉再起，数据还在（说明真写在 `MOSHAN_DATA_DIR`）
- [ ] `pluginctl pack {{ID}}` + `pluginctl index` 都成功，`_packs/` 里有新包
- [ ] `git status` 里只有 `plugins/{{CATEGORY}}/{{ID}}/`、`plugins/_packs/`、`plugins/catalog.json`、`plugins/store.js`

## 11 · 回报格式（照这个写，别写散文）

```
插件 <id> · <名字> · <分类> · Swift
目录 plugins/<分类>/<id>/   bin/<id> <大小>
端口 <port>（dev <dev.port>）   数据 <data_default>
出口 /  /api/ping  /api/cards  /api/items
自检 build✓ check✓ start✓ ping✓ cards✓ page✓ pack✓ index✓
起法 pluginctl start <id>
下一步 <装到中台 / 还缺什么>
```

## 12 · 这台机器上现在有什么

- 已有插件 id（**别重复**）：`llmcost` `refine` `equity`；`desktop-overlay` `hindsight`
  `orca` 只在 `_插件/` 没入库。
- 中台内置卡（月相 / 简报 / 记账 / 巡检…）**不是插件**，别往 `plugins/` 里塞。
- 外部软件（qBittorrent / LocalSend 这类别人的程序）走 `extplugins.py` 的配方，也不是插件。
- 端口：`8771`–`8799` 大多被内置服务占着，新插件从 `8890` 往后挑空的。
- 这台是 Apple Silicon，`swiftc` 编出来是 arm64；包只在本机分发，不用管通用二进制。

---

## 这次要做的

- id：`{{ID}}`
- 名字：`{{NAME}}`
- 分类：`{{CATEGORY}}`
- 数据目录：`{{DATA}}`
- 做什么：`{{GOAL}}`
- 页面要显示：`{{UI}}`
- 卡片要显示的那一个数：`{{METRIC}}`
- 列表给哪些字段：`{{FIELDS}}`

按第 2 节六步做完，按第 10 节验收，按第 11 节回报。中间不要问「要不要继续」，
卡住了才问。
