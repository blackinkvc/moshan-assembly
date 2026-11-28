# 股权项目台（equity-desk）

墨山插件 · `kind: single` · v0.1.0

把一份企业资料抽成统一的 `deal.json`，在网页上改，按视图配置导出 Word。第一期只做一件报告：
**投资部项目登记表**。

## 它不做什么

**它不调模型。** 资料抽取在对话里（或任何上游脚本里）完成，插件只吃 `deal-1.0` 契约。
这个分工带来三个好处：离线可跑、零 API Key、manifest 里没有 `net:` 权限。
代价是现在还不能批量无人值守抽取——那要做抽取服务端时再说。

## 跑起来

```bash
python3 rivet.py --serve --no-open            # 由中台拉起，端口从 8790–8799 池分配
python3 rivet.py --serve --no-open --port 8795 # 手跑
python3 rivet.py --render ruifen-2018 --out /tmp/x.docx   # 命令行导出，当自检用
```

零第三方依赖，只要 python3.9+。docx 由 `core/ooxml.py` 直接写 OOXML 生成。

数据目录由 `EQUITY_DIR` 决定，默认 `~/Documents/AI项目/20-股权项目`：

```
20-股权项目/
├── deals/      每个项目一份 JSON（唯一真源，可直接用编辑器改）
└── exports/    导出的 docx，按「公司-视图-时间」命名
```

首次启动会把 `samples/` 里的样例项目拷进 `deals/`，所以页面一打开就有东西看。

## 一份 deal.json 的规矩

- 值就是朴素的值（字符串 / 数字 / 数组），表格数据能直接读。
- **出处与状态放 `provenance`**，键是 dot path：`{"company.name": {"status":"extracted","confidence":0.99,"source":{"file":"…","locator":"表1","quote":"…"}}}`。
- 状态只有四种：`extracted` / `manual` / `pending` / `conflict`。界面上的灰点、黄边、红点分别对应后三种。
- 缺失的字段进 `pending`，导出时渲染成 **〔待补〕**，不拿 0 或空串充数。
- 原文自相矛盾进 `conflicts`，原文根本没给进 `gaps`。这两者是给人做决定用的，不是给机器猜的。

完整契约见 `schema/deal-1.0.json`。

## 校验做什么

`core/check.py` 纯算术，不调模型，四类：

| 类 | 例 |
|---|---|
| 结构 | 财务表的列数与年份数不一致 |
| 合计 | 出资额明细之和 ≠ 表内合计；前十大客户明细之和 ≠ 合计 |
| 比率 | 净利率 ≠ 净利润/收入；毛利率 ≠ 毛利/收入 |
| 口径 | 净资产变动与净利润差额过大；收入量级疑似「元」当成「万元」 |

样例项目跑出来会报三条真问题（出资额合计 678 万 vs 675 万、2025E 营业利润与利润总额差 2,268 万、
俄罗斯订单「4 kw元」无法解析）。**这套东西的价值主要在这一层**——数字自洽，比字段齐全靠得住。

## 加一份新报告

复制 `views/registration.json`，改 `blocks`，导出时传 `{"view":"新id"}`。
渲染代码 `core/render.py` 只认五种块：`meta` / `pair` / `kv` / `grid` / `matrix`，
新增报告不动代码。

## 目录

```
rivet.py               运行时（HTTP + 命令行自检）
core/store.py          deals 存取、dot path 读写、人工改动标记
core/check.py          规则校验
core/render.py         视图 → docx
core/ooxml.py           最小 OOXML 写出器（零依赖）
schema/deal-1.0.json   契约
views/registration.json 登记表视图
ui/index.html          单页界面
samples/               样例项目
```

## 下一步

1. 字段溯源跳转（点字段跳到原文档那段）。
2. 第二份视图：投委会备忘录（IC Memo）。
3. PDF 打印样式、PPT（PptxGenJS / 手写 OOXML）。
4. 批量：一份资料里滚出多家公司时自动建档。
