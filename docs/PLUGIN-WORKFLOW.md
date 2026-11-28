# 墨山插件工作流

> 一句话：**插件是一个目录**。目录里有 `plugin.json`（是什么）和 `run.py`（怎么起）。
> 源码放在本仓库 `plugins/<分类>/<id>/`，中台从这个仓库装包，装配台直接跑这份源码。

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
└── sys/                  ← 系统：巡检、备份、传输
```

分类是**固定的八个**，写在 `pluginctl.CATS` 里。加分类要改代码，因为中台的仓库页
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
| `category` | 是 | 八个分类之一（见上） |
| `app` | 用 run.py 时必填 | 真正要执行的命令，数组。`{port}` 会被替换成实际端口 |
| `dev` | 否 | `{"port": 8891}`，装配台测试时用的端口；不给就自动挑一个空的 |

`entry` 一律写 `"run.py"`。这样中台装包时自动生成的 `run.command` 就是
`exec python3 run.py`，端口、数据目录、环境变量全由 run.py 按下面的约定摆好。
**不要**让中台直接调 `launch.py` —— 那条路上没有端口和数据目录的约定，两边就会各写一套。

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

## 4. 统一启动：`run.py`

中台、装配台、命令行，三处都只做一件事：**执行这个目录里的 `run.py`**。
区别只在环境变量，不在命令。

| 环境变量 | 谁给 | 含义 |
|---|---|---|
| `MOSHAN_MODE` | 宿主 | `installed`（中台）/ `dev`（装配台） |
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

## 5. 安装：中台的三条路（前两条是这次定的）

**① 连插件仓库。** 中台「＋插件 → 仓库」页读 `plugins/store.js`，按分类列出所有插件
（名字、一句话、版本、体积），点「安装」直接下载对应的 `.moshanplug` 装上。
索引是静态文件，没有服务端；加一个插件 = 合并一个目录 + 重新生成索引 + 推上去。

**② WorkBuddy 里做好，直接放进中台。** 不经过仓库：把目录拖进中台窗口，
或「＋插件 → 选文件夹」，落到 `_插件/<id>/` 并登记。这条路认的就是同一份
`plugin.json`，所以从 WorkBuddy 里出来的插件和仓库里的插件没有格式差别；
哪天想收进仓库，把目录复制进 `plugins/<分类>/` 再跑一次 `index` 就行。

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
