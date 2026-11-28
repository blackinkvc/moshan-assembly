# 股权项目台（equity-desk）

墨山插件 · `kind: single` · v0.2.0

把企业资料**丢进窗口**，按当前视图的表头自动填成一份项目档案，在网页上改，按视图配置导出 Word。
第一期只做一件报告：**投资部项目登记表**。

## 丢文件进来会发生什么

窗口任意位置拖入 `.docx / .xlsx / .csv / .txt / .md`，或者点左下「丢文件进来·按表头填」：

1. **解析**（`core/ingest.py`）——docx / xlsx 是 zip+xml，用标准库直读，含嵌套表格（登记表的
   管理团队、股权结构、财务、预测都是嵌在单元格里的子表，会被摊平成独立表格）。
2. **对位**（`core/mapper.py`）——不看关键词，看**当前视图的表头**：
   - 表单一列列认「栏目 → 值」，同义词典兜住「企业名称 / 标的公司」这类写法；
   - 数据表按列名相似度找最像的那张，整表搬过去（业务板块、团队、股权结构、在手订单）；
   - 财务与损益按**表头年份**区分（带 `E` / 预测的是损益表），行标签按相似度对齐；
   - 客户结构按「一年一张表」识别，纵向合并的续行会并回上一条客户；
   - 单元格里塞了多段（主营业务 + 关键技术）时，按已知栏目名切开。
3. **审阅**——弹出面板逐条列出「填哪个栏目 ← 来自哪一段」，新增/覆盖/相同各有标记，
   **覆盖的默认不勾**。确认后写入；新建项目会顺带生成待补清单。
4. 每个字段写入时留下 `provenance.source`（文件 / 表号行号 / 原文片段），点开能回查。

对位是**规则**做的：不调模型、不联网、不花钱。所以它对「同栏目结构」的料最准
（登记表、尽调底稿、财务 Excel），对自由格式的 BP 只抓得到「公司名称 / 成立时间」这类显式标签。
PDF 暂不解析——没有 PDF 引擎时强行取文会把表格取错，宁可让用户另存为 docx。

## 它不做什么

**它不调模型。** 对位靠规则，写入靠人勾确认。好处是离线可跑、零 API Key、
manifest 里没有 `net:` 权限；代价是自由格式长文理解不了，这部分交给人或上游脚本。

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
core/ingest.py         文件解析：docx / xlsx / csv / txt → 段落 + 表格
core/mapper.py         按视图表头对位，产出可审阅的填入方案
core/store.py          deals 存取、dot path 读写、人工改动标记
core/check.py          规则校验
core/render.py         视图 → docx
core/ooxml.py           最小 OOXML 写出器（零依赖）
schema/deal-1.0.json   契约
views/registration.json 登记表视图
ui/index.html          单页界面
samples/               样例项目
```

## 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | `/api/ingest` | `{filename, b64, view, deal_id?}` → 填入方案（不落盘） |
| POST | `/api/ingest/apply` | `{deal_id\|null, file, fields[], tables[]}` → 建档或改档，返回校验结果 |

## 下一步

1. 字段溯源跳转（点字段跳到原文档那段）。
2. 第二份视图：投委会备忘录（IC Memo）。
3. PDF 打印样式、PPT（PptxGenJS / 手写 OOXML）。
4. 批量：一份资料里滚出多家公司时自动建档。
