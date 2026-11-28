# 本机插件清单

由 `python3 tools/pluginctl.py inventory` 生成（2026-11-29T01:32:06+08:00）。

「可直接收养」= 代码就在插件目录里，复制进 `plugins/<分类>/` 补一份
`plugin.json` 与 `run.py` 就能跑；「代码在别处」= 目录里只有一个指向别处的
启动脚本，搬之前要先把依赖一起理出来。

| id | 名字 | 现在住在哪 | 代码 | 判断 | 说明 |
|---|---|---|---|---|---|
| `desktop-overlay` | Desktop-Overlay（炼化） | `_插件/desktop-overlay` | 1 个 py | 要连带依赖一起搬 | Native macOS menu-bar system-metrics ove |
| `equity` | 股权项目台 | `_插件/equity` | 2 个 py | 在仓库 | 企业资料（登记表 / 尽调底稿 / 财报 Excel）丢进窗口，按当前视图表头逐 |
| `hindsight` | Hindsight（炼化） | `_插件/hindsight` | 1 个 py | 要连带依赖一起搬 | Local-first desktop activity tracker — s |
| `llmcost` | Token 价格追踪 | `_插件/llmcost` | 6 个 py | 可直接收养 | 模型 API / 套餐 / 本地部署成本 |
| `orca` | orca（炼化） | `_插件/orca` | 1 个 py | 要连带依赖一起搬 | Orca lets you run a fleet of bots with y |
| `refine` | 顷刻炼化 | `_插件/refine` | 1 个 py | 在仓库 | 输入 GitHub 链接，拆解并炼化成中台模块 |
| `media` | 媒体墙 | `02-媒体/_媒体墙.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/media.py |
| `gallery` | 看图 | `04-存图/_看图.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/gallery.py |
| `reader` | 阅读 | `08-阅读/_阅读.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/reader.py |
| `appwatch` | App监工 | `10-系统记录/_App监工.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /appwatch.py → /Users/pamphile/Documents/cuntu/appwatch.py |
| `follow` | 关注追踪 | `11-关注追踪/_关注追踪.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/follow.py |
| `devices` | 智能设备 | `13-设备/_智能设备.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/devices_srv.py |
| `ghrepos` | GitHub | `15-GitHub/_GitHub.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/ghrepos.py |
| `nest` | 虫巢思维 | `16-虫巢思维/_虫巢思维.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /nest_srv.py |
| `game` | 游戏记录 | `17-游戏/_游戏记录.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/game_srv.py |
| `uireview` | 界面评审 | `18-界面评审/_界面评审.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/uireview.py |
| `内核` | 内核 | `_内核/_内核.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | 脚本里写死了路径 |
| `syscheck` | 系统巡检 | `_巡检/_系统巡检.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | /Users/pamphile/Documents/cuntu/syscheck.py |
| `本机工作` | 本机工作 | `_本机工作/_本机工作.command` | 只有启动脚本 | 代码在别处，要连带依赖搬 | 脚本里写死了路径 |
