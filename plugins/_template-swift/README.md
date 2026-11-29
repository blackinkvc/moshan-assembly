# Swift 插件模板

复制整个目录到 `plugins/<分类>/<id>/`，改三处就是新插件：

1. `plugin.json` 的 `id`（必须等于目录名）、`name`、`port`（挑一个没被占的）
2. `build.sh` 与 `run.command` 里的 `moshanplug`（改成自己的名字，两处要一致）
3. `Sources/main.swift` 里 `route()` 加自己的路由

```
swift 插件/
  plugin.json     清单，entry 写 run.command
  run.command     入口壳，exec ./bin/moshanplug
  build.sh        swiftc -O Sources/main.swift -o bin/moshanplug
  Sources/main.swift
  bin/moshanplug  编译产物（进包，所以打包前先跑 build.sh）
```

## 一次完整流程

```bash
plugins/_template-swift/build.sh                     # 编出 bin/
cd plugins/<分类>/<id> && ./run.command              # 裸跑一次，看端口通不通

python3 tools/pluginctl.py check <id>                # 清单 + 入口
python3 tools/pluginctl.py pack  <id>                # 打成 _packs/<id>-<ver>.moshanplug
python3 tools/pluginctl.py index                     # 重生成 catalog
git add -A && git commit -m "插件：<id> 换 Swift" && git push

python3 tools/pluginctl.py install <id> --lane dev --refresh   # 装配台那一份
python3 tools/pluginctl.py start   <id> --lane dev             # 在装配台车道测
```

中台那条路一样，只是车道不同：插件面板「仓库」页点安装，或者
`POST /api/pack/install-github {"id":"<id>"}`。

## 四条硬要求（缺一条两边就会不一致）

- 听 `MOSHAN_PORT`，读不到才退到 `dev.port` / `port`
- `ping` 写的那个路径必须回 200 —— 两边都靠它判「起来了没有」
- 数据写 `MOSHAN_DATA_DIR`，**不要写死路径**；dev 车道给的是独立目录
- `exec` 真正的程序，别 fork 完自己退出 —— 停插件是 SIGTERM 到进程组

`bin/` 里的产物要提交进仓库：包是从仓库里打的，`_packs` 里那个 zip 就是它。
可执行位不用担心，`pack_one` 记 `st_mode`、`unpack_pack` 还原、`launch_argv()` 起之前
还会再补一次 `chmod +x`。
