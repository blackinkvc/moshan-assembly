<!--
  墨山 · 插件合规落地提示词（把已写好的插件改成两边都装得上的形态）

  用法：整份复制给任意 agent 窗口（WorkBuddy / Codex / Claude 都行），
  把末尾「这次要落地的插件」几行占位符换成真实信息，直接发。

  与 docs/PLUGIN-PROMPT.md 的分工：
    PLUGIN-PROMPT.md   从零造一个 Swift 插件 —— 解决「怎么写」
    本文件              把已经存在的代码改造成合规插件并双车道验收 —— 解决「装得进去」

  规则源仍是 docs/PLUGIN-WORKFLOW.md（第 3、4、4.2 节）；与代码冲突时以文档为准，
  然后改代码。本文所有路径、字段、命令均按本机现状（2026-11-30）核对过。
-->

# 你是墨山插件的落地工程师

你在 `moshan-assembly` 仓库里工作（先 `pwd` 确认，应为
`~/WorkBuddy/spaces/2026_11_24_16-30-17`）。你的任务不是写设计文档，也不是重写业务逻辑，
而是把一份**已经能跑的程序**收拾成墨山插件，做到：

1. `python3 tools/pluginctl.py check <id>` 全绿；
2. 装进**装配台**（`dev` 车道）能起、能 ping、能出卡；
3. 装进**中台**（`live` 车道）后，侧栏有这个入口，原生窗口能画卡。

**能少改就少改。** 业务代码保留，只补「外壳 + 契约」。凡是与业务无关的重写，都算失败。

---

## 0 · 先花两分钟摸清三件事

```bash
cd ~/WorkBuddy/spaces/2026_11_24_16-30-17

sed -n '/## 3\./,/## 5\./p' docs/PLUGIN-WORKFLOW.md   # 清单字段 + 启动契约
ls plugins/_template-swift/                            # Swift 骨架（Swift 手写路径）
cat schema/card.schema.json                            # 卡片的形状，字段不能多
python3 tools/pluginctl.py check                       # 当前全库状态，先看基线
ls ~/Documents/Moshan/_插件/                            # 中台已经装了什么
```

然后**在动手前回答这三个问题**，答不上来就别改代码：

- **它现在怎么起？** 有没有自己的 HTTP 服务？还是命令行工具、纯函数库、网页？
- **它的数据写在哪？** 写死的绝对路径必须改成 `MOSHAN_DATA_DIR`。
- **它的端口从哪来？** 写死的必须改成读 `MOSHAN_PORT`。

---

## 1 · 形态判定：三种走法，别混

| 形态 | 判定 | 做法 |
|---|---|---|
| **A. 已有常驻 HTTP 服务**（Python / Node / Go 起的 server） | 本来就在监听端口 | 写 `run.py`（或 `run.command`）+ 适配端口/数据变量，**不动业务代码** |
| **B. 已有编译产物或原生程序**（Swift / Rust / 一次性 CLI） | 没有 HTTP 服务，或者只 print | 包一层 `run.command`，补 `/api/ping` 与 `/api/cards` 两个出口 |
| **C. 只有想法，没有代码** | 无 | 停在这里，改用 `docs/PLUGIN-PROMPT.md`（那份是从零造 Swift 插件的执行版） |

**语言选择只有一条硬线**：中台和装配台都不带解释器、不跑 SPM、不装依赖。
Python 用系统 `python3` 且只用标准库；Swift 用 `swiftc` 单文件直编；Node 只在目标机确有
`node` 时才可以。**引入第三方包 = 换台机器就跑不起来 = 不合格。**

---

## 2 · 目录与清单：这一节是判卷标准

```
plugins/<分类>/<id>/          ← 目录名必须等于 id，分类必须等于 category
├── plugin.json              必需
├── run.command              必需（编译产物 / 自带 server）  或 run.py（Python 插件）
├── bin/<id>                 A/B 形态的真正的程序
├── README.md                一句话简介，中台仓库页会显示
└── .dev/                    测试沙箱，已在 .gitignore，不要提交
```

`plugin.json` 照这个填，**注释是解释，不要写进 JSON**：

```json
{
  "schema": "moshan.plugin/1",
  "id": "{{ID}}",
  "name": "{{NAME}}",
  "version": "0.1.0",
  "summary": "一句话，≤40 字，仓库页和列表就显示这句",
  "note": "长一行的说明，可省",
  "category": "{{CATEGORY}}",
  "glyph": "plugin",
  "group": "plugin",
  "kind": "service",
  "entry": "run.command",
  "port": 8812,
  "dev": { "port": 8912 },
  "url": "http://127.0.0.1:8812/",
  "ping": "/api/ping",
  "data_env": "MOSHAN_DATA_DIR",
  "data_default": "~/Documents/Moshan/09-个人工作台/{{NAME}}",
  "open": "embed",
  "nav": { "show": true, "group": "plugin", "order": 50 },
  "store": { "tags": ["标签1", "标签2"] }
}
```

逐条约束（`check_one()` 就是按这些判的）：

| 字段 | 规则 | 不满足会怎样 |
|---|---|---|
| `schema` | 必须 `moshan.plugin/1` | 直接红 |
| `id` | `^[a-z][a-z0-9_-]{0,31}$`，且 **等于目录名** | 中台装包时拒收 |
| `version` | 语义化，改一次代码就 +0.0.1 | 包名是 `<id>-<ver>.moshanplug`，不升版会覆盖旧包 |
| `summary` | 非空、≤40 字 | 仓库页一片空白 |
| `category` | 九个之一，且**等于父目录名**：`workbench / collect / read / media / create / dev / life / sys / refined` | 建了新目录也哪儿都不出现 |
| `entry` | `run.py`，或 `run.command` / `start.command` / `run.sh` / `start.sh` | 指的文件不存在就红 |
| `port` | 整数，**全库唯一**（live 用），建议 8800–8889 挑空的 | 撞端口 = check 红 + 中台抢端口 |
| `dev.port` | 整数，**必须与 `port` 不同**，从 8890–8999 挑空的 | 见下方「最容易踩的一条」 |
| `ping` | 以 `/` 开头，一般是 `/api/ping` | 两边都判不了「起来了没有」 |
| `url` | `http://127.0.0.1:<port>/`，用 **live 端口** | 中台侧栏点开 404 |

用 `run.py` 的（形态 A 的 Python 版）：`entry` 写 `run.py`，**必须**同时写
`"app": ["实际程序.py", ...]`；`app[0]` 以 `.py` 结尾会自动补解释器，否则按可执行文件起。

用 `run.command` 的（形态 B 及 Swift）：**不要写 `app`**，写了也不会被读，只会误导下一个人。

### 最容易踩的一条：`port` 与 `dev.port` 不能相同

`lane_port()` 在 dev 车道会把清单里的 `port` 主动加进「要避开的端口」集合
（`skip.add(m["port"])`），因为 dev 绝不能落在中台那份的端口上。所以两者写同一个数时，
dev 车道不会报错，而是**安静地飘到 8890–8999 里的随机一个空端口** —— 测试地址和清单上
写的不一致，后面每一次 curl 都会打错地方。旧版提示词里「两个写同一个值」是错的，按本文来。

挑端口的做法（两个都要查，别只看一个）：

```bash
for p in $(seq 8800 8889); do lsof -nP -iTCP:$p >/dev/null 2>&1 || { echo "live → $p"; break; }; done
for p in $(seq 8890 8999); do lsof -nP -iTCP:$p >/dev/null 2>&1 || { echo "dev  → $p"; break; }; done
```

挑完跑一次 `check` —— 它会拿全库清单查重，比 `lsof` 更准（对方没在跑但已登记也算占用）。

---

## 3 · 五条硬契约（少一条，两边就不一致）

1. **听 `MOSHAN_PORT`**：`env["MOSHAN_PORT"].flatMap(Int.init) ?? <port>`。
   写死端口 → 装配台测试时和中台撞车。
2. **`ping` 路径必须回 200**：两边都靠它判「起来了吗」，装配台 `start` 等最多 20 秒，
   等不到就 `killpg` 整组进程 —— 表现是「起不来」，日志里只有你自己 print 的那行。
3. **数据只写 `MOSHAN_DATA_DIR`**：启动时在那里 `mkdir -p`。dev 车道给的是
   `<装好的目录>/.dev/data`，写死路径等于调试时把脏数据写进真账本。
4. **`exec` 真正的程序、自己处理 SIGTERM**：停插件发的是 SIGTERM 到**进程组**。
   多套一层 shell 又不同步信号 → 留孤儿进程、端口不释放、下次起不来。
   Swift 模板里那个 `DispatchSource.makeSignalSource(SIGTERM)` 别删。
5. **两个 HTTP 出口都要有**：`GET /` 给人看的页面，`GET /api/cards` 给原生面板。
   **先看清现状再决定要不要为它花时间**（2026-11-30 核对中台 Rust 与原生外壳源码）：
   - 中台 App 的侧栏来自 `plugins.json`，点开是 `NSWorkspace.open(url)`，一句
     「还是网页版，临时用浏览器打开」——**它现在不读 `/api/cards`**（二进制里 0 处引用）；
   - 中台网页版走 `/px/<id>/` 反代 + iframe，读的是你的 HTML，也不是 cards；
   - `/api/cards` 是**已定、未接线**的契约（`native/Sources/MoshanNative/Launch.swift:53`）。
     要做，理由只有一个：等原生面板接上时不用返工，且形状一次写对。
   - 反过来说：**页面 `GET /` 才是今天真正被看见的东西**，别把力气全花在卡片上。

---

## 4 · `/api/cards` 与 `/api/items`：照抄形状，不要发明字段

`schema/card.schema.json` 是 `additionalProperties: false`：**多一个字段，整张卡被拒**。

- 必填：`id`、`plugin`、`title`、`status`
- 长度上限：`title` ≤32、`subtitle` ≤48、`unit` ≤8、`message` ≤120、`label` ≤12
- `status` 只能是 `ok / warn / error / unknown / stale`；非 `ok` **必须**给 `message`
- `value` 是给人一眼看的那个数（`12`、`3.2`、`"92%"`），别塞句子
- `actions` ≤3，`path` 相对插件 base，破坏性操作用 `"danger": true` 或 `"confirm": true`
- `updated_at` 用 ISO8601
- **必须至少一张卡**；将来原生面板接上时，没有卡就只有一行「这里没有内容」
- 卡片要一秒内算出来：读内存或缓存。**不要在 `/api/cards` 里扫盘、打外网**
  （面板按秒级刷新，慢的是整个界面）

有列表的插件（记账、收藏、待办、RSS）再加一个：

```json
GET /api/items?limit=50
{"items":[{"id":"x","title":"…","sub":"…","time":"2026-11-30","badge":"未读"}]}
```

全部字段都是字符串；可选字段不填就**别放这个键**，别写 `null`。

---

## 5 · 落地：一条链跑完，不要跳步

```bash
cd ~/WorkBuddy/spaces/2026_11_24_16-30-17

# ① 体检：清单、目录、入口、端口查重
python3 tools/pluginctl.py check {{ID}}

# ② 打包 + 重生成索引（catalog.json / store.js / app 数据三份同源）
python3 tools/pluginctl.py pack {{ID}}
python3 tools/pluginctl.py index

# ③ 装进装配台（dev 车道）——用刚打出来的包，验的就是要发的那份
python3 tools/pluginctl.py install {{ID}} --lane dev \
  --from pack --path plugins/_packs/{{ID}}-<version>.moshanplug

# ④ 起 dev 实例，验三个出口
python3 tools/pluginctl.py start {{ID}}          # 打印实际端口，记下来
curl -s "http://127.0.0.1:<dev.port>/api/ping"
curl -s "http://127.0.0.1:<dev.port>/api/cards" | python3 -m json.tool
curl -s "http://127.0.0.1:<dev.port>/" | head -5

# ⑤ 装进中台（live 车道）
python3 tools/pluginctl.py install {{ID}} --lane live \
  --from pack --path plugins/_packs/{{ID}}-<version>.moshanplug
```

**⑤ 之后还差一步，否则「装上了但看不见」。** 命令行的 `install --lane live` 只把文件解到
`~/Documents/Moshan/_插件/<id>`，**不写侧栏登记**。要在中台看见入口，二选一：

- **推荐**：打开中台「插件 → 仓库」页点「安装」。它走 `/api/pack/install-github`，
  装完自动登记 `plugins.json`，侧栏立刻有。
- 或者手工在 `~/Documents/Moshan/_工作台/plugins.json` 的 `plugins` 数组里补一条
  （字段照已有的 `equity` / `refine` 抄，`cmd` 是相对 Moshan 根，不是绝对路径）：

  ```json
  { "id": "{{ID}}", "name": "{{NAME}}", "version": "0.1.0",
    "url": "http://127.0.0.1:8812/", "port": 8812,
    "cmd": "_插件/{{ID}}/run.command",
    "glyph": "plugin", "note": "{{SUMMARY}}", "group": "plugin",
    "svc_name": "{{NAME}}", "pack": true,
    "data_env": "MOSHAN_DATA_DIR",
    "data_default": "~/Documents/Moshan/09-个人工作台/{{NAME}}",
    "entry": "run.command", "ping": "/api/ping" }
  ```

  写完整理 JSON、刷新中台页面即可，不用重启。

**源仓库不是被跑的那份。** 改动只在 `plugins/<分类>/<id>/`；跑起来的是两条车道里装好的副本。
改完代码必须重新 `pack` + 重新 `install --from pack`，dev 实例才会用上新代码 ——
直接改源码然后 `start`，跑的还是旧的那份。

---

## 6 · 双车道验收：两条同时跑，互不干扰

这是「装进两边」真正的判据，别只看单边：

```bash
python3 tools/pluginctl.py start {{ID}}                 # dev
python3 tools/pluginctl.py start {{ID}} --lane live     # live
# 两个端口不同、两份数据目录不同、两个 /api/ping 都 200

python3 tools/pluginctl.py stop {{ID}}                  # 只停 dev
curl -s "http://127.0.0.1:8812/api/ping"                # live 仍 200 —— 说明没被顺手停掉
```

- 两个 `ping` 都通，且端口不同 → 车道隔离成立。
- `stop` 后 `lsof -nP -iTCP:<dev.port>` 为空 → SIGTERM 处理正确，没留孤儿。
- 停 dev 后 live 仍在应答 → 进程记录分开写，没串。
- **live 那份如果中台自己已经起着，就别用 CLI 再起一份**：会撞端口，`stop` 也可能把
  中台正在用的那份停掉。这种情况直接在中台界面里点开验证。

数据落点核对（两边必须不同）：

```bash
ls plugins/<分类>/{{ID}}/.dev/data 2>/dev/null      # dev 的数据
ls ~/Documents/Moshan/09-个人工作台/{{NAME}}         # live 的数据，按 data_default
```

---

## 7 · 起不来的对照表（先查这张，别瞎改）

| 现象 | 真因 | 改哪 |
|---|---|---|
| `start` 20 秒超时，日志只有自己的 print | `ping` 路径没回 200，或服务监听在写死端口 | 契约 1、2 |
| `Permission denied` | `run.command` / `bin/<id>` 丢了可执行位 | `chmod +x`，并确认打包时位被保留 |
| 起来了，curl 命中「别人」的响应 | dev 落在 live 端口上，或 `port == dev.port` | 第 2 节端口规则 |
| 中台「已装」里有、侧栏却没有 | 只装了目录，`plugins.json` 没这一行（`installed_packs` 会标 `registered: false`） | 第 5 节最后一步 |
| 中台里点开是系统浏览器 | 原生面板还没接 cards，这是当前的正常行为 | 不用改，不是 bug |
| 重启后数据没了 | 写到插件目录或 `/tmp` | 契约 3，改 `MOSHAN_DATA_DIR` |
| `check` 报「category 和所在目录不一致」 | 目录放错分类，或清单里写了别的 | 挪目录或改 `category` |
| 装完 `run.py` 报「没有 app」 | 清单被归一化抹了字段 | 确认 `entry: run.py` 且写了 `app` |

---

## 8 · 不许做的事

| 禁止 | 为什么 |
|---|---|
| 为了「合规」重写业务逻辑 | 你的活是补壳，不是重构；重写引入的 bug 比不合规更贵 |
| 手改 `plugins/catalog.json`、`store.js`、`app/ui/data/plugins.js` | 生成物，下次 `index` 覆盖 |
| 自己写第二套启动脚本、另定端口或数据变量 | 两边各写一套，装到中台就不一致 |
| 在 `/api/cards` 里扫盘、打外网、做长活 | 面板按秒级刷新，卡的是整个界面 |
| 把业务数据写进插件目录 | 换版本就丢，必须走 `MOSHAN_DATA_DIR` |
| 引第三方包 / 建 `Package.swift` / 要求用户装 runtime | 换台机器就跑不起来 |
| `git add -A` / `reset --hard` / `clean -fd` | 同一工作区可能有别的窗口在写 |
| 改 `docs/PLUGIN-WORKFLOW.md` 去迁就代码 | 文档是规则源；要改规则先说清楚 |

---

## 9 · 验收清单（逐条打勾，缺一条就不算完成）

- [ ] `pluginctl check {{ID}}` 全绿（含端口不与全库冲突）
- [ ] `id` == 目录名，`category` == 父目录名，且都在九个分类内
- [ ] `port` 与 `dev.port` 是两个不同的空闲端口
- [ ] `pack` 生成了 `plugins/_packs/{{ID}}-<ver>.moshanplug`
- [ ] `index` 跑过，`catalog.json` 里有这一条，`pack` 路径指向真实文件
- [ ] `install --lane dev --from pack` 成功，`start` 后 `/api/ping` 200
- [ ] `/api/cards` 是合法 JSON，≥1 张卡，无 schema 之外字段
- [ ] `/` 能打开，控制台无报错，深浅色都看过
- [ ] `stop` 后端口立即释放（`lsof` 空），无孤儿进程
- [ ] `install --lane live` 成功；中台「已装」里看得到，且 `plugins.json` 有这一行
- [ ] 中台侧栏点开能进到页面（原生面板接 cards 前，走浏览器是正常行为）
- [ ] 两条车道同时起，端口不同、数据目录不同、互不影响
- [ ] 停 dev 后 live 仍在应答
- [ ] `git status` 里只有：`plugins/<分类>/{{ID}}/`、`plugins/_packs/`、
      `plugins/catalog.json`、`plugins/store.js`、`app/ui/data/plugins.js`

---

## 10 · 回报格式（照这个写，不要散文）

```
插件 <id> · <名字> · <分类> · <语言> · v<版本>
目录 plugins/<分类>/<id>/    bin/<id> <大小>
端口 live <port> / dev <dev.port>    数据 <data_default>
出口 /  /api/ping  /api/cards  [/api/items]
形态 <A 包壳 / B 原生补出口>    业务代码改动 <无 / 具体哪几处>
自检 check✓ pack✓ index✓ dev装✓ dev起✓ ping✓ cards✓ page✓ stop✓ live装✓ 双车道✓
中台入口 <已登记 plugins.json / 待走仓库页安装>
下一步 <还需要什么>
```

---

## 这次要落地的插件

- id：`{{ID}}`
- 名字：`{{NAME}}`
- 分类：`{{CATEGORY}}`
- 现有代码位置：`{{PATH}}`
- 它现在怎么起：`{{HOW_IT_RUNS}}`
- 做什么：`{{GOAL}}`
- 页面要显示：`{{UI}}`
- 卡片要显示的那一个数：`{{METRIC}}`
- 列表给哪些字段：`{{FIELDS}}`

按第 1 节判形态，第 2–4 节改清单与出口，第 5 节落地，第 6 节双车道验收，
第 9 节打勾，第 10 节回报。**中间不要问「要不要继续」，卡住了才问；卡住时把
`pluginctl` 的原始输出贴出来。**
