# 墨山 · 装配台

一句话需求 → 一套能装起来的中台。不是一个「配置生成器」，而是一份**能看懂、能验收的装配方案**。

本地打开：`open arch/app.html`（单文件，不联网）。线上托管已下线，只留这一份。

## 它解决什么

想给自己搭一套东西（个人中台、店里的小系统、SaaS、带硬件的小设备），真正的难处不是写代码，
而是**不知道要哪几个模块、它们之间接不接得上、装的时候顺序对不对**。

这里把这件事拆成八步，每一步只让你做一个决定：

`场景 → 形态 → 包 → 方案 → 连线 → 确认 → 组装 → 交付`

- **连线**是最关键的一步：把所有模块摊成 130 格能力图，谁吃什么、谁吐什么一目了然；
  进页面就自动跑一遍连通性自检，**断点**（要的东西没人产出）标红、**死端**（做出来没人用）标黄。
- **组装**把方案演给你看：一块块模块插上主板，跑完自检才算装好。
- **交付**给出安装说明、最小可用包、内存占用模拟 —— 不是「去装吧」，是「装这个版本的这台机器，占了这么多」。

## 两个版本

| | `app/` 桌面版（新版） | `arch/` 网页版（旧版） |
|---|---|---|
| 形态 | Tauri 2 桌面应用，原生菜单与窗口 | 单个 HTML 文件，浏览器里开 |
| 界面 | 设计规范 1.0，组件化 | 内联样式，14px 基准 |
| 进度 | 外壳 / 首页 / 场景页已迁移 | 功能完整（八步全通） |

新版按批次迁移，未迁移的页面会明确说「还没迁移」。旧版在迁移完成前就是本地的
`arch/app.html`——线上那份已经停掉，不再有第二处入口要对账。

### 桌面版

```bash
cd app/src-tauri && cargo run        # 开发模式
cd app/src-tauri && cargo tauri build # 打包 .app / .dmg
cd app/ui && python3 -m http.server 8901   # 只看界面，不需要 Rust
```

设计规范：[`app/DESIGN.md`](app/DESIGN.md) 与活样例 `app/ui/design.html`。

### 网页版

```bash
python3 arch/app.py            # arch/app.template.html + 数据 → arch/app.html
open arch/app.html
```

## 仓库结构

| 路径 | 是什么 |
|---|---|
| `app/` | 桌面版：Tauri 2 壳 + 原生 ES module 前端 + 设计规范。见 [`app/README.md`](app/README.md) |
| `plugins/` | **插件仓库**：一个目录一个插件，中台从这儿装、装配台从这儿跑。规则见 [`docs/PLUGIN-WORKFLOW.md`](docs/PLUGIN-WORKFLOW.md) |
| `tools/pluginctl.py` | 插件工具：list / check / run / start / stop / pack / index / inventory。两边都只调这一份 |
| `arch/` | 网页版：模板 + 生成脚本 + 160 格能力库 + 18 场景定义。做法笔记见 [`arch/README.md`](arch/README.md) |
| 分支 `pub` | **已冻结的归档**，只有 `index.html` + `plugins/` + `.nojekyll`，检出在 `publish/`。其中的 `index.html` 与 `arch/app.html` 逐字节相同，别再往里发版 |
| `ARCHITECTURE.md` | 整体设计：数据模型、判定规则、为什么这么切 |
| `MOSHAN-PLUGIN-SPEC.md` | 装配方案与模块的规格（**不是**插件包格式，那个在 `docs/PLUGIN-WORKFLOW.md`） |
| `XHUB-VS-MOSHAN.md` / `arch/MATCH.md` | 与既有产品/方案的对照与取舍 |
| `canvas.*` / `market.*` | 能力地图与模块市场两个独立的单页工具 |
| `schema/` `registry/` `catalog/` | 数据结构、登记表、条目数据 |

## 线上托管（已下线）

原先 `pub` 分支由 GitHub Pages 直发（`https://blackinkvc.github.io/moshan-assembly/`），
现在 Pages 已关，这个地址不再解析。下线前逐项核对过：线上那份**没有一处是只此一份**的东西。

| 线上那份 | 主干里的对应物 | 结论 |
|---|---|---|
| `index.html`（677,233 字节） | `arch/app.html` | md5 相同（`fd12e27a…`），同一个文件 |
| `plugins/catalog.json`、`plugins/store.js` | `plugins/` 下同名文件 | 内容相同 |
| `plugins/_packs/refine-0.3.0.moshanplug` | `plugins/_packs/` 同名包（5,273 字节） | 相同 |
| `.nojekyll` | — | 只为让 Pages 跳过 Jekyll，本身没有内容 |

`pub` 分支与 `publish/` worktree 保留成归档，**不再发版、不再同步**；新东西只进主干。
万一要翻归档（`clone` 不会带 worktree）：

```bash
git worktree add publish pub
```

包地址也随之改了口径：`plugins/catalog.json` 里的 `pack` 是仓库内相对路径，
装配台装包时把本地文件临时端到 `127.0.0.1` 交给中台（中台只收 http(s) 地址），
不再从网上拉 —— 装的就是仓库里这一份，不存在版本对不对得上的问题。

## 已知的不足

- 130 格里只有一部分挂到了真实模块，其余是能力描述，不能直接当依赖用。
- 模块组合来自公开功能清单，可能漏掉产品内部的实现方式（比如自研了向量库）。
- 「组装」「试用」是模拟演示，**不会真的给你装东西**——它保证的是方案站得住，不是替你施工。

细节与踩过的坑都在 [`arch/README.md`](arch/README.md)。
