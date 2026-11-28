# 插件模板

复制这个目录改名，就是一个能跑的新插件：

```bash
python3 tools/pluginctl.py new myplug --name "我的插件" --category workbench
```

它会连带改好 `plugin.json`（id / 名字 / 端口 / 数据目录）和下面这几行说明。

```
plugin.json   清单。summary 和 category 必填，见 docs/PLUGIN-WORKFLOW.md
run.py        统一启动器。端口、数据目录、环境变量都在这里摆好，别改
app.py        程序正文。换成你自己的，保留 /api/ping 就行
```

`app.py` 里读的三个东西是约定，不是建议：

| 变量 | 从哪来 | 用途 |
|---|---|---|
| `MOSHAN_PORT` | run.py | 绑这个端口。**不要写死**，否则装配台测试会跟中台撞端口 |
| `MOSHAN_MODE` | run.py | `installed` 还是 `dev`，用来决定要不要打印调试信息 |
| `MOSHAN_DATA_DIR` | run.py | 用户数据放这里。dev 模式下是插件自己的 `.dev/data`，不碰真数据 |

`/api/ping` 是对外的承诺：中台探活、装配台等「起来了吗」都打这一个地址。
返回什么都行，2xx 就算活着。
