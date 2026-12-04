# 卷宗 · Folder Atlas 2.0

> **已迁出（2026-12-04）**：本目录只作存档，独立应用仓库在
> `/Volumes/AI仓库/Apps/FolderAtlas`（开发 worktree：`/Volumes/AI仓库/worktrees/folder-atlas-dev`）。
> 后续改代码、构建、发版都去那边，这里的文件不再维护。

把一个文件夹变成**可查询的结构图谱**。不是文件管理器，是「先看结构，再决定进哪个文件」的那一层。

**2.0 已整体用 Swift 原生重写**：纯 AppKit + Combine，零第三方依赖，不需要 Xcode（Command Line Tools 即可构建），产物是一个 **1.0 MB** 的 `.app`。没有 Rust、没有 Electron、没有 WebView、没有任何 CDN。
**未注册进工作台**，不在 `registry/` 与 `catalog/` 里，只是一个独立目录。

---

## 一、先把「借了什么」说清楚

这个项目的能力来自 12 个开源项目和 4 篇论文。分两档如实标注。

### 第一档：算法公式（照论文写，不是抄代码）

| 算法 | 出处 | 代码位置 | 借到什么程度 |
|---|---|---|---|
| Squarified Treemap | Bruls, Huizing, van Wijk, *Squarified Treemaps*, 2000 | `Treemap.swift` · `squarify()` / `worst()` | `max(side²·max/sum², sum²/(side²·min))` 是论文原式，变量命名（area/row/short/scale）随论文。d3、WinDirStat、CodeCharta 都是这个写法 |
| Tarjan 强连通分量 | Tarjan, *Depth-First Search and Linear Graph Algorithms*, 1972 | `Analysis.swift` · `computeCycles()` | `index/low/onStack/stack` 四件套是经典形态，改成迭代版避免深递归爆栈 |
| 力导向布局 | Fruchterman & Reingold, *Graph Drawing by Force-directed Placement*, 1991 | `ForceGraph.swift` · `step()` | 斥力 `k/d²` + 弹簧 `(d−rest)·k` + 阻尼 + alpha 衰减骨架；参数与边界约束是本项目调的 |
| 标签传播社区检测 | Raghavan, Albert, Kumara, 2007 | `Analysis.swift` · `computeCommunities()` | 原始 LPA；「同目录 +0.5 权重」是本项目加的补丁，否则孤立文件各成一色 |
| 依赖抽取 | 通用工程做法（madge / dependency-cruiser 的轻量路线） | `Scanner.swift` | 正则匹配 `from` / `require()` / `import` / `href` / md 链接，不是 AST |

> 算法与数学公式不受版权保护，标注出处是学术诚实问题，不是法律问题。以上代码均为 Swift 重写，**没有一行是从这些项目拷来的**——它们大多是 JavaScript / C++ / Java，语言本身就不通用。

### 第二档：交互范式（inspired by，借形态不借代码）

| # | 项目 | 借的形态 | 本项目的对应 |
|---|---|---|---|
| 1 | **graphify** | 知识图谱、God Nodes、EXTRACTED/INFERRED 边、审计报告 | 结构图 + 枢纽排行 + 推断边开关 + 报告页 |
| 2 | **Nesso** | Maps：把一组对象钉成一个视图 | 项目卡：目录 / 状态 / 进度 / 备注，点击后全站视图收窄 |
| 3 | **CodeCharta** | 面积/颜色表达度量、Delta 对比 | 两级嵌套 treemap + 快照对比 |
| 4 | **Sourcetrail** | 图 ↔ 代码 ↔ 检视器三方联动 | 图/树/体量地图选中同一节点，检视器可跳上下游 |
| 5 | **Gource** | 时间轴上的生长叙事 | 时间线按月/按日分桶 + 最近修改列表 |
| 6 | **madge** | 循环依赖可视化 | Tarjan SCC，环内标红并列出成员 |
| 7 | **dependency-cruiser** | 分层规则与违规清单 | `views → data` 等三条默认规则 + 违规计数 |
| 8 | **WinDirStat** | 目录树 + 扩展名统计 + treemap | 树 / 构成卡 / 体量地图三件套 |
| 9 | **Repo Visualizer** | 仓库结构的力导向图 | 模块图：目录聚合 + 虚拟根 |
| 10 | **tree** | 层级缩进的信息密度 | 目录树 3 列布局 + 缩进 + 排序 |
| 11 | **pydeps** | 按包聚类着色 | 社区着色 + 24 色扩展名映射 |
| 12 | **Obsidian Graph View** | 全库图 + 局部 + 过滤 | 隐藏孤立点、推断边开关、拖拽与缩放 |

界面语言（米色纸感配色、信息密度、面板切分）是本项目自己定的，不来自上述任何项目的主题。

---

## 二、七个视图

| 视图 | 能看到什么 |
|---|---|
| **总览** | 8 个 KPI、类型构成、最大目录（父子目录自动去重）、最近改动、改动热点（git）、体检分与问题清单、枢纽 Top 8、最大文件 Top 8、社区卡 |
| **目录树** | 名称 + 体积（目录带项数）+ 修改时间三列，按体积·名称·时间排序，展开两层/收起，循环与枢纽内联标记 |
| **结构图** | 文件依赖图 / 模块图；按类型·社区·风险着色；标签、隐藏孤立、推断边开关；局部 2 跳子图；拖拽、滚轮缩放、一键适配 |
| **体量地图** | 三层嵌套 squarified treemap，面积 = 体积或文件数；双击目录下钻，面包屑与上级回退 |
| **时间线** | 按月/按日柱状分布 + 最近 160 个修改文件，点击定位 |
| **快照对比** | 同一项目的 A/B 快照选择（可对比「当前（实时）」），文件数·目录·体积·引用·循环五项差异，涨红跌绿（结构工具用红=变多，非行情语义） |
| **审计报告** | 生成 Markdown 并直接排版渲染：概览、环、违规、枢纽、孤立、体积 Top、类型构成；可复制原文、导出 `.md` |

另有：`⌘K` 命令面板（跳视图 / 聚焦项目 / 定位枢纽 / 打开目录 / 拍快照）、右侧检视器（体积、深度、出入度、社区、上下游跳转）、拖入文件夹即重算。

侧栏「最近打开」记着打开过的目录（最多 10 条，同名路径只留最新一条），点一下切回去，右键可移除或在访达中显示；**重启应用会自动回到上次的目录**，不会清成空状态。

## 三、构建与运行

```bash
cd plugins/folder-atlas
./build.sh                  # → dist/卷宗.app（约 1 MB）

open "dist/卷宗.app"        # 打开后选目录，或直接把文件夹拖进窗口

# 也可以用命令行直接扫一个目录
"./dist/卷宗.app/Contents/MacOS/FolderAtlas" --path ~/YourProject
```

要求 macOS 14+，装了 Command Line Tools 即可（`xcode-select --install`）。**不需要完整 Xcode**。
`build.sh` 用的是 `swift build -c release`，没有 `.xcodeproj`、没有 CocoaPods、没有 SwiftPM 外部依赖。

> 首次打开若被 Gatekeeper 拦下，右键 →「打开」；产物只做了 ad-hoc 签名，没有公证。

## 四、性能（实测）

| 指标 | 数值 |
|---|---|
| 扫描本工作区 | 242 文件 / 61 目录 / 282 条真实引用边，**0.16 秒** |
| 可执行文件 | 1.0 MB（静态链接系统框架，无内嵌运行时） |
| 峰值内存 | ~145 MB（含 AppKit 窗口服务，属于系统下限级别） |
| 网络请求 | 0（全本地，扫描器只用 `FileManager`） |

力导向是 O(n²)，节点数超过 1200 时自动隔点采样，布局一次性收敛（不靠定时器慢慢散开，切页即时可读）；treemap 只对当前视口内的节点做最多三层布局。

## 五、文件

```
plugins/folder-atlas/
├── Package.swift                  # 唯一工程描述，零依赖
├── Sources/FolderAtlas/
│   ├── main.swift                 # NSApplication 启动、菜单、拖放、截图/自检参数
│   ├── Core.swift                 # 模型、路径工具、格式化、配色
│   ├── Scanner.swift              # 目录遍历 + 正则引用抽取 + 路径解析
│   ├── Analysis.swift             # 建图、KPI、LPA 社区、Tarjan 环、分层规则
│   ├── Churn.swift                # git log --numstat 改动热度采集（可选，只读）
│   ├── RulesSheet.swift           # 分层规则编辑 sheet
│   ├── Treemap.swift              # squarify 布局（纯函数，无 UI）
│   ├── ForceGraph.swift           # 力导向模拟（纯逻辑，无 UI）
│   ├── Widgets.swift              # 卡片/比例条/按钮/滚动容器等原生控件
│   ├── MainWindow.swift           # 主窗口、侧栏、顶栏、检视器、扫描流程
│   ├── PageOverview.swift         # 总览 + 目录树
│   ├── PageCanvas.swift           # 结构图 + 体量地图
│   └── PageMisc.swift             # 时间线 + 快照对比 + 审计报告 + 命令面板
├── build.sh                       # release 构建 + 组装 .app
├── dist/卷宗.app                  # 构建产物
├── plugin.json                    # 身份卡（未注册）
├── legacy/preview.html            # 2.0 之前的网页版，仅作设计参考
└── README.md
```

## 六、边界

- **只读**：不删、不改、不移动任何文件；扫描器遇到 `.git` / `node_modules` / `build` 等目录直接跳过。
- **依赖是近似的**：靠正则，不是 AST。`import x from "y"` 能解析，动态 `require(variable)`、反射式装载会漏。Python 的点号包路径、TS 的 `@/` 别名已处理，其它语言的别名配置没有。
- **不读大文件**：超过 220 KB 的文本只计体积，不抽引用。
- **数据落在本机**：项目卡、快照、规则与「最近打开」都存 `UserDefaults`（固定 suite `local.folderatlas`，直接跑二进制和 `open .app` 看到的是同一份），换机器不会同步。
- **规则可编辑**：分层规则在总览「规则违规」卡点开即可编辑（名称 / 源目录段 / 目标目录段 / 开关），保存后立即重算并写进 `UserDefaults`。规则按路径段匹配，不做通配符与正则。
- **改动热度依赖 git**：只有目录在 git 工作区里才会跑一次 `git log --numstat`（上限 800 次提交、8 秒超时），失败就静默跳过，不影响其它视图。未提交的改动不计入，只看 `mtime` 还是「最近改动」卡。
- **不做增量**：每次打开目录全量重扫；0.16 秒的量级下没必要做缓存，超大仓库（>4 万文件）会触发截断并提示。
