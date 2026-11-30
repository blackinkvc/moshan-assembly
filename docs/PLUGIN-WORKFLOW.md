# 墨山插件工作流

> 一句话：**插件是一个目录**。目录里有 `plugin.json`（是什么）和 `run.py`（怎么起）。
> 源码放在本仓库 `plugins/<分类>/<id>/`，中台从这个仓库装包，装配台直接跑这份源码。
>
> 要让 agent 替你造一个插件，别让它读完整份规范再猜 —— 把
> [`docs/PLUGIN-PROMPT.md`](PLUGIN-PROMPT.md) 整份丢给它（那是本文的执行版，
> 已经按 Swift 模板 / `/api/cards` 契约写好了流程、硬约定和验收清单）。

这份文档是规则本身。代码在 `tools/pluginctl.py`，模板在 `plugins/_template/`。
两者不一致时以本文档为准，然后改代码。

---

## 1. 为什么这么定

以前插件散在三处：`_插件/<id>/`（装好的）、`_工作台/plugins.json`（登记的一行）、
`~/Documents/cuntu/*.py`（真正的代码）。同一个插件，三个地方各有一半，谁也说不清
「它到底在哪、怎么起、怎么改」。

现在只有一个源：**仓库里的那个目录**。中台装的是它的包（`.moshanplug`），装配台跑的是
它的源码（同一个 `run.py`）。包和源码不可能漂，因为包就是从那份目录打出来的。

```
              plugins/workbench/refine/          ← 唯一的源
                    │                │
              pack  │                │  run（源码，热改）
                    ▼                ▼
        _插件/refine/（中台，装好的）   装配台（测试，临时端口）
```

---

## 2. 目录与分类

```
plugins/
├── catalog.json          ← 索引（仓库生成，别手改）
├── store.js              ← 同一份索引，给中台页面 <script> 用（CORS 绕不过，只能这样）
├── _packs/               ← 打出来的 .moshanplug（仓库生成，要提交）
├── _template/            ← 新建插件从这里复制
├── workbench/            ← 工作台 / 看板 / 日程 / 记账
├── collect/              ← 收集：存图、剪藏、摘录、收件箱
├── read/                 ← 阅读、稍后读、RSS
├── media/                ← 影音、图库、播放
├── create/               ← 写作、排版、出图
├── dev/                  ← 开发：仓库、发布、调试
├── life/                 ← 生活：设备、健康、游戏
├── sys/                  ← 系统：巡检、备份、传输
└── refined/              ← 炼化：从本机已装软件导数据（协议 §13，多数情况不进本仓库）
```

分类是**固定的九个**，写在 `pluginctl.CATS` 里。加分类要改代码，因为中台的仓库页
按这个顺序排；随手新建一个目录不会出现在任何地方。

`plugins/<分类>/<id>/` 的 `<id>` 必须等于 `plugin.json` 的 `id`，而且符合
`^[a-z][a-z0-9_-]{0,31}$`（中台装包时按这个校验，不合法直接拒）。

一个插件的目录长这样：

```
plugins/workbench/refine/
├── plugin.json      必需。见第 3 节
├── run.py           必需。统一启动器，从 _template 复制，一般不用改
├── launch.py        插件自己的程序（名字随意，plugin.json 的 app 指过来）
├── README.md        给人和给中台仓库页看的简介
└── shots/           可选。截图，仓库页和装配台拿来当预览
```

---

## 3. `plugin.json`

中台原有字段一个不动（`id/name/version/note/glyph/group/port/url/entry/args/ping/
data_env/data_default/kind/nav/open/modules/repo/requires/update/platforms/icon`），
只加四个：

| 字段 | 必填 | 说明 |
|---|---|---|
| `schema` | 是 | 固定 `"moshan.plugin/1"`。用来区分「新目录」和「老的单文件清单」 |
| `summary` | 是 | 一句话，仓库页和装配台列表就显示这一句。不超过 40 字 |
| `category` | 是 | 九个分类之一（见上） |
| `app` | 用 run.py 时必填 | 真正要执行的命令，数组。`{port}` 会被替换成实际端口 |
| `dev` | 否 | `{"port": 8891}`，装配台测试时用的端口；不给就自动挑一个空的 |

`entry` 认两种写法，按插件的语言选一个：

| `entry` | 谁用 | 起法 |
|---|---|---|
| `run.py` | Python 插件 | `python3 run.py`，端口/数据目录/`app` 那套约定全由它摆好（第 4 节） |
| `run.command`（或 `start.command` / `run.sh` / `start.sh`） | Swift / Go / Rust 等编译产物 | 直接执行这个文件。它自己读环境变量、自己起真正的二进制 |

**推荐 `run.command` 包一层**：Swift 编出来的东西放 `bin/`，`run.command` 只做一件事 ——
把 `MOSHAN_PORT` / `MOSHAN_DATA_DIR` 转给 `bin/` 里那个程序，然后 `exec`。

```sh
#!/bin/sh
cd "$(dirname "$0")" || exit 1
exec ./bin/myplug
```

为什么是这个名字：中台装包时 `find_launcher()` 就是按 `run.command → start.command →
run.sh → run.bat → start.bat` 的顺序找文件、`chmod +x` 后直接执行，所以写了
`run.command` 的包**中台不用改一行代码就能起**；装配台 `pluginctl` 也认同一组名字，
两份产物起法完全一致。

**不要**让中台直接调 `launch.py` 这类内部文件 —— 那条路上没有端口和数据目录的约定，
两边就会各写一套。入口必须是 `run.command` 这一层壳。

用 `run.py` 的老插件照旧，不用动。

例子（`plugins/workbench/refine/plugin.json`）：

```json
{
  "schema": "moshan.plugin/1",
  "id": "refine",
  "name": "顷刻炼化",
  "version": "0.3.0",
  "summary": "输入 GitHub 链接，拆解并炼化成中台模块",
  "note": "输入 GitHub 链接，拆解并炼化成中台模块",
  "category": "workbench",
  "glyph": "ext",
  "group": "plugin",
  "kind": "service",
  "entry": "run.py",
  "app": ["launch.py"],
  "port": 8790,
  "url": "http://127.0.0.1:8790/",
  "ping": "/api/ping",
  "data_env": "MOSHAN_GLUE_DIR",
  "data_default": "~/Documents/Moshan/09-个人工作台/顷刻炼化",
  "open": "embed"
}
```

---

## 4. 统一启动：`run.py` 或 `run.command`

中台、装配台、命令行，三处都只做一件事：**执行这个目录里的入口**（`entry` 指谁就是谁）。
区别只在环境变量，不在命令。用 `run.py` 的，环境变量由它摆好再 `exec` 掉 `app`；
用 `run.command` 的，壳脚本自己读同一批变量 —— 两边拿到的环境完全一样。

| 环境变量 | 谁给 | 含义 |
|---|---|---|
| `MOSHAN_MODE` | 宿主 | `installed`（中台）/ `dev`（装配台） |
| `MOSHAN_LANE` | 宿主 | 跟 `MOSHAN_MODE` 同值，给「两条车道」起个不会混的名字 |
| `MOSHAN_PORT` | 宿主 | 这次要用哪个端口。不给就用 `dev.port`，再不给用 `port` |
| `MOSHAN_DATA_DIR` | 宿主 | 数据目录。不给就用 `data_default` 展开 |
| `MOSHAN_PLUGIN_DIR` | run.py | 插件自己的目录，绝对路径 |
| `MOSHAN_REPO` | run.py | 仓库根（`plugins/` 的上一级），调试用 |
| `data_env` 指定的名字 | run.py | 等于 `MOSHAN_DATA_DIR`（老插件的写法，保留） |

run.py 做的四件事：

1. 读 `plugin.json`，定出端口（`MOSHAN_PORT` → `dev.port` → `port`）；
2. 定出数据目录（`MOSHAN_DATA_DIR` → `data_default`），`dev` 模式下默认放到
   `plugins/.dev/<id>/data`，不碰用户真正的数据；
3. 把上面几个变量塞进环境，`cwd` 切到插件目录；
4. `exec` 掉 `app` 那条命令。**用 exec 不用 subprocess**：中台停插件时发的是
   SIGTERM，多一层父子进程就会留下来变僵尸。

`python3 run.py --resolve` 只打印解析结果（JSON），不启动。装配台用它拿端口和地址。

### 4.1 `app` 不限于 Python

`run.py` 是**启动器**，不是插件本体的语言。本体用什么写，只看 `plugin.json` 的 `app`：

```json
"app": ["app.py"]           // Python：run.py 自动补上解释器
"app": ["./rustplug"]       // 编译产物
"app": ["start.sh"]         // 脚本（会自动 chmod +x）
"app": ["node", "main.js"]  // 别的运行时
```

判定很简单：`app[0]` 以 `.py` 结尾就补 `sys.executable`，否则原样 `exec`。相对路径按插件
目录解析，裸名先看插件目录里有没有同名文件，再落到 `PATH`。本体只认 `MOSHAN_PORT` /
`MOSHAN_MODE` / `MOSHAN_DATA_DIR` 三个变量，跟启动器是什么语言无关。

### 4.2 不用 `run.py` 的插件（Swift / 原生产物）

`entry: "run.command"` 的包没有 `run.py`，壳脚本要自己满足下面四条 —— 这四条就是
`run.py` 替 Python 插件做的事，少一条两边就会不一致：

1. **监听 `MOSHAN_PORT`**。读不到就退到 `dev.port`，再退到 `port`，别写死。
2. **`ping` 路径必须回 200**（`plugin.json` 的 `ping`，一般是 `/api/ping`）。两边基座
   都靠它判「起来了没有」，装配台 `start` 会等它最多 20 秒，等不到就把进程组杀掉。
3. **数据写 `MOSHAN_DATA_DIR`**，别写死路径。`dev` 车道会给一份独立目录，那就是
   「测试不许碰真数据」的保证。
4. **`exec` 真正的程序，不要多套一层 shell**，也别 fork 完自己退出 —— 中台停插件发的是
   SIGTERM 到进程组，父进程先走会留下孤儿。

打包与安装这条链上，可执行位是被保留的：`pack_one` 用 `zipfile.write` 记下
`st_mode`，`unpack_pack` 解包时按 `external_attr` 还原，`launch_argv()` 起之前还会再补
一次 `chmod +x`（`git clone`、手工复制都会丢位）。所以 `bin/xxx` 不用在两次提交之间
反复 `chmod`。

写完之后自检：

```bash
python3 tools/pluginctl.py check swifttest              # 清单与入口
python3 tools/pluginctl.py install swifttest --lane dev --from dir
python3 tools/pluginctl.py start swifttest --lane dev    # 起在 dev 车道，端口自动避开
python3 tools/pluginctl.py stop swifttest --lane dev
```

实测过一份 446 KB 的 Rust 二进制，`run.py` 一行没改就跑起来了：拿到端口、`dev` 模式下
数据落在插件的 `.dev/`、`/api/ping` 200。**协议本身是语言无关的，混用合法。**

**用编译型语言前要想清楚分发。** 插件仓库是源码打 zip（`.moshanplug`），Python/Node 换台
机器都能跑；二进制绑 CPU 架构，arm64 上打的包到 Intel 机器上直接 exec format error，
而且体积从 5 KB 涨到几百 KB。只有确实需要（长期常驻、CPU 密集、大文件解析）才值得。

配套的两处保障，别改坏：

- `pluginpack` 装包时会读**落盘的那份原始 `plugin.json`**给 `app[0]` 补执行位 —— zip 不存
  Unix 权限位，不补就是装完点开 Permission denied，而用户看不到终端。
- 同一个原因，装包写回清单时是**合并**（`{**原始, **归一化}`），不是覆盖。`norm_manifest`
  是白名单，直接拿它覆写会把 `app` / `category` / `dev` 全抹掉，`run.py` 就读不到 `app`。
- **中台底座是 Rust 重写的一份 `pluginpack`**（`rust/moshan-server/src/routes/w7a/pack.rs`），
  两条保障都得在两处各写一遍 —— 只改 Python 那份，中台装包照样抹字段。2026-11-29
  equity 装进去时就是踩的这条：`_插件/equity/plugin.json` 只剩白名单，`run.py` 一起来
  就报「没有 app」。源码已按同样的「读回原件再合并」补上，**要重编底座并重启中台才生效**。

---

### 4.2 两条车道：两边各装一份，都从 GitHub 拉

装配台是调代码的地方，中台是这台电脑上真正在用的那份。同一个插件在两边都开着时，
**必须是两个进程**，谁也不能接管谁 —— 不然「在装配台重启一下」就等于把正在用的那份
停了，或者调试写进去的脏数据跑进了真数据。

两边装的东西是同一个：仓库 main 分支上的同一个包。装的动作也只有一份实现
（`tools/pluginctl.py install`），只是 `--lane` 不同、落点不同。

| | 装配台 · `dev` | 中台 · `live` |
|---|---|---|
| 装到哪 | `~/Library/Application Support/cn.moshan.assembly/_插件/<id>` | `~/Documents/Moshan/_插件/<id>` |
| 从哪装 | 仓库 main 的 `_packs/<id>-<ver>.moshanplug` | 同一个包 |
| 端口 | `plugin.json` 的 `dev.port`，没有/被占就 8890–8999 挑一个空的 | `plugin.json` 的 `port`，固定不变 |
| 数据 | `<装好的目录>/.dev/data` | `data_default` |
| 进程记录 | `<装配台根>/_工作台/.run/<id>.json` | `~/Documents/Moshan/_工作台/.run/<id>.json` |
| 环境 | `MOSHAN_MODE=dev` | `MOSHAN_MODE=installed` |

仓库 `plugins/<分类>/<id>` 退成**源码与打包的出处**，不再是被跑的那份：

```
plugins/workbench/refine/  ──pack──▶  plugins/_packs/refine-0.3.0.moshanplug  ──push──▶ GitHub main
      （改源码）                                    │
                                    ┌──────────────┴──────────────┐
                            install --lane dev            install --lane live
                                    ▼                              ▼
                 Application Support/…/_插件/refine      ~/Documents/Moshan/_插件/refine
```

`tools/pluginctl.py` 是这套规则的唯一实现，两边都调它：

```bash
python3 tools/pluginctl.py install equity --lane dev     # 装装配台那份（默认从 GitHub）
python3 tools/pluginctl.py install equity --lane live    # 装中台那份（中台接口就调这条）
python3 tools/pluginctl.py install equity --lane dev --from dir   # 从本机源码装，改完立刻试
python3 tools/pluginctl.py start equity                  # 起测试实例（dev 车道，默认）
python3 tools/pluginctl.py stop equity                   # 只停 dev 那份，中台那份不动
```

拉包走 `codeload.github.com` 的 tar.gz，不走 `raw.githubusercontent.com` ——
本机实测 raw 是 000（不通），codeload 200。下载的整包缓存在
`~/Library/Caches/cn.moshan.store/main.tar.gz`，5 分钟内不重复拉，`--refresh` 强制重拉；
拉不到时退到旧缓存并说清楚用了哪份。

硬规则，改代码时别破坏：

1. **两边的根分开**：`lane_paths()` 一条命令算齐 `plugins/dir/run/pid/log`，
   谁也别手拼路径 —— 手拼就会拼出第三套。
2. **dev 绝不落在 live 端口上**：`lane_port()` 会把仓库清单、两边装好的清单里的
   `port` / `dev.port` 全跳开；两条车道的进程记录分开写，`stop` 只读自己那份。
3. **dev 的数据目录写死**（`<装好的目录>/.dev/data`），不靠 `run.py` 的回退 ——
   回退改一次，两边就各写一半。
4. 装配台那一页只控 dev 的起停与安装；中台那份只显示「装着 / 在跑」，不给开关。

---

## 5. 安装：两边各一条路，都从仓库拉

**中台。** 「插件 → 仓库」页读 `_工作台/store.json`（装配台跑 `tools/pluginctl.py index`
时抄过来的那份），按分类列出仓库里所有插件，显示「没装 / 已装 vX / 有新版」，
点「安装」POST `/api/pack/install-github` → 底座调 `pluginctl install <id> --lane live`
→ 解到 `~/Documents/Moshan/_插件/<id>` → 自动登记 `plugins.json`，侧栏立刻有入口。

**装配台。** 插件页点「装到本机」→ 调 `pluginctl install <id> --lane dev` →
解到 `Application Support/cn.moshan.assembly/_插件/<id>`；「装进中台」调中台的
`/api/pack/install-github`，中台自己去装。装配台不再端包、不再解包。

**别的电脑。** 远端 `plugins/` 在 GitHub 上，clone 下来就能看到源码与包；
`_工作台/store.json` 里的 `repo` 指向本机仓库路径，换机器后重新跑一次
`pluginctl index` 即可。


> 这条以前是坏的：面板里根本没有「仓库」页签（`pluginui.txt` 只有装插件/已装/更新），
> Python 对照卷里那个版本指向 `blackinkvc.github.io/moshan-assembly/plugins/store.js`，
> Pages 下线后是 404。2026-11-29 补上服务端索引 + 面板页签。

**② 从装配台装。** 装配台「插件」页点「装进中台」：打完包临时端到 `127.0.0.1`，
调中台 `/api/pack/install-url`。跟 ① 装的是同一个 `.moshanplug`。

**③ 其它（保留）**：单包上传、从链接装、手动填名字和端口、内置应用、外部软件配方。
这些通道一个都没动，也不需要动 —— 它们最终都落到同一份 `plugins.json` 和
`_插件/<id>/`。

---

## 6. 开发一个插件

```bash
cd <装配台仓库>

python3 tools/pluginctl.py new myplug --name "我的插件" --category workbench
#   → plugins/workbench/myplug/（plugin.json / run.py / app.py / README.md）

python3 tools/pluginctl.py run myplug            # 前台跑，Ctrl-C 停
python3 tools/pluginctl.py start myplug          # 后台跑，打印地址
python3 tools/pluginctl.py stop myplug
python3 tools/pluginctl.py check                 # 全部体检
python3 tools/pluginctl.py pack myplug           # 出 .moshanplug
python3 tools/pluginctl.py index                 # 重生成 catalog.json / store.js
```

装配台 app 里「插件」页做的是同样的事（列表 / 运行测试 / 停止 / 装进中台），
它调的是同一个 `pluginctl`，不是另一套实现。

### 什么时候要重新生成索引

改了 `plugins/` 下任何 `plugin.json`、打了新包、或者删了插件。`index` 会顺手补拍
缺的包，所以「忘了 pack」不会导致仓库里出现一个装不上的条目 —— 它会把包打出来。

---

## 7. 边界：什么不算插件

| 东西 | 放哪 | 为什么不算 |
|---|---|---|
| 中台内置卡片（月相 / 简报 / 记账 …） | `moshan/dash.py` 的 `BUILTIN_APPS` | 它们跑在中台进程里，没有独立端口，也没有自己的目录 |
| 外部软件（qBittorrent / Jellyfin …） | `extplugins.py` 的配方 | 装的是别人的程序，中台只负责起停和登记 |
| 装配台的「模块」 | `catalog/` 的 130 格能力库 | 那是搭方案用的零件描述，不是能跑的程序 |

这三类各有各的账，不要往 `plugins/` 里塞。判断标准很简单：
**有没有自己的 `plugin.json` 和一个能 `exec` 的入口。** 没有就不是插件。

---

## 8. 这次留下的账

- 现有 20 个自建插件里，多数代码在 `~/Documents/cuntu/*.py`，插件目录里只有一个
  指过去的 `.command`。这些要搬进仓库得连带它们的依赖一起搬，不是复制一个文件的事。
  `python3 tools/pluginctl.py inventory` 会把每一个的位置和卡点列出来，写进
  `plugins/INVENTORY.md`，按那张表一个个搬。
- 已经能整包搬的（`_插件/<id>/` 下自带代码的），`inventory` 会标「可直接收养」。

### 8.1 迁移口径（2026-11-29 定）

| 插件 | 现状 | 处理 |
|---|---|---|
| `equity` / `refine` | 在仓库，中台从 GitHub 装 | 照旧 |
| `desktop-overlay` / `hindsight` / `orca` | 只在 `_插件`，没进 `plugins/` | **暂不搬**，等 Swift 重写完再入库 |
| `llmcost` | 只在 `_插件`，`inventory` 标「可直接收养」 | 目前也别直接搬，见下 |

`llmcost` 是个反例，值得记一笔：它的 `run.command` 认的是 `LLMCOST_PORT` 和
`CUNTU_NO_OPEN`，而不是 `MOSHAN_PORT` / `MOSHAN_DATA_DIR`；里面还有一段「端口上有东西
在听就直接 exit 0，当打开用」。直接搬进插件仓库，dev 车道起测试实例时会拿到 8776、
发现中台那份正在跑、然后安静地退出 —— `start` 的 ping 探测反而会命中中台那份，
**看起来起来了，其实跑的是别人**。搬之前必须把壳换成读 `MOSHAN_PORT` 的那版，
或者干脆按 `_template-swift` 重写。
