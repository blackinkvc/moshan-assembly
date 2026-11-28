#!/usr/bin/env python3
"""顷刻炼化的启动器：真正的算法在 `_内核/glue/glue.py`，这里只负责按插件约定起它。

为什么绕一层：胶水算法要能被它自己装出来的东西复用（静态形态的 run 也指向同一份
glue.py），实现放两份一定分叉，所以插件里只放启动器，算法只有一份。

旧版把 8790 写死在这个文件里，装配台想换个端口测试就得改代码。现在端口从
`MOSHAN_PORT` 来（run.py 摆好的），找不到才退回 8790 —— 中台装的还是那个端口，
装配台测试用的是临时端口，同一份代码两边都跑得起来。
"""
import os
import sys
from pathlib import Path

PORT = int(os.environ.get("MOSHAN_PORT") or 8790)

# 数据根：中台装在哪就是哪。装配台也用同一个（算法和数据本来就是一体的），
# 只是 dev 模式不会去改里面的东西。
HOME = Path(os.environ.get("MOSHAN_HOME") or (Path.home() / "Documents/Moshan"))
CANON = Path(os.environ.get("MOSHAN_GLUE") or (HOME / "_内核/glue/glue.py"))

if not CANON.exists():
    print("找不到胶水算法实现：%s" % CANON, file=sys.stderr)
    sys.exit(1)

# exec 掉自己：中台停插件时发的是 SIGTERM，中间多一层进程就收不干净。
os.execv(sys.executable, [sys.executable, str(CANON), "serve", "--port", str(PORT)])
