# 顷刻炼化

给一个 GitHub 链接，判断它是什么形态（单页 / 桌面应用 / 服务 / 套件），把能拆的部分
拆成中台能认的模块，写一份胶水配方，然后装进来。装完能在中台侧栏点开，也能在这里
看着它跑。

## 它做什么

- **判断形态**：先看仓库的 README、release 资产和语言构成，决定是「整机搬」还是「拆件重做」。
- **拆件**：从上游项目里挑出真要用的模块，缺的部分用自己的方案补上，其余丢掉。
- **生成配方**：每一步写清楚做什么（取源码 / 装依赖 / 构建 / 起服务 / 探活），
  失败能回退。
- **装进中台**：落到 `_插件/<id>/`，登记进 `_工作台/plugins.json`，顶栏立刻多一行。

## 依赖

算法本体不在这个目录里，在墨山中台的 `_内核/glue/glue.py`：被炼化出来的插件
也用同一份（`run` 直接指过去），实现放两份一定分叉。所以这个插件单独拿出去跑不了，
得跟中台一起用。找不到那份文件时会直接退出并打印路径。

| 环境变量 | 作用 |
|---|---|
| `MOSHAN_PORT` | 起在哪个端口。中台给 8790，装配台给一个临时端口 |
| `MOSHAN_GLUE` | 算法文件的路径，默认 `~/Documents/Moshan/_内核/glue/glue.py` |
| `MOSHAN_GLUE_DIR` | 炼化产物的数据目录 |

## 跑

```bash
python3 tools/pluginctl.py run workbench/refine
python3 tools/pluginctl.py start workbench/refine    # 后台，打印地址
python3 tools/pluginctl.py stop refine
```
