# plugins/ —— 插件仓库

这里的每一个目录就是一个插件，也是它唯一的源。中台装的是这里打出来的包，
装配台跑的是这里这份源码，两条路都走同一个 `run.py`。

规则在 [`../docs/PLUGIN-WORKFLOW.md`](../docs/PLUGIN-WORKFLOW.md)，别凭印象写。

```
plugins/<分类>/<id>/
├── plugin.json     必需
├── run.py          必需（从 _template 复制）
├── <程序文件>        plugin.json 的 app 指过来
└── README.md       给仓库页和中台看的一句话
```

```bash
python3 tools/pluginctl.py new myplug --name "我的插件" --category workbench
python3 tools/pluginctl.py run myplug
python3 tools/pluginctl.py pack && python3 tools/pluginctl.py index
```

`catalog.json` / `store.js` / `_packs/` 都是生成的，**要提交**，别手改。
本机现有插件还没搬完的账在 [`INVENTORY.md`](INVENTORY.md)。
