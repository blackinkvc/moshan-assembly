#!/usr/bin/env python3
"""墨山插件的统一启动器（协议 moshan.plugin/1）。

中台、装配台、命令行，三处都只执行这一个文件，差别只在环境变量：

    MOSHAN_MODE       installed（中台装好的） | dev（装配台测试）
    MOSHAN_PORT       这次用哪个端口；不给就 dev.port，再不给 plugin.json 的 port
    MOSHAN_DATA_DIR   数据目录；不给就 data_default 展开

为什么要有这一层，而不是让中台直接调 app
    中台装包时会按 entry 自动生成 run.command，它只知道「执行 entry」，不知道
    端口怎么给、数据目录在哪。以前每个插件各写一个 .command 去摆这些，二十个
    插件二十套写法，装配台想跑同一份源码就得再抄一遍。收在一个文件里之后，
    代码只有一份，两边不可能漂。

run.py 只做四件事：读清单 → 定端口和数据目录 → 摆环境变量 → exec 真正的程序。
**用 exec，不用 subprocess**：中台停插件发的是 SIGTERM，多一层父子进程就会
留下来变僵尸，端口也得等超时才放。
"""
from __future__ import annotations

import json
import os
import socket
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "plugin.json"


def pick_port(lo: int = 8890, hi: int = 8999) -> int:
    """挑一个当下没被占的端口。只在 dev 模式、且没指定端口时用。"""
    for p in range(lo, hi + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise SystemExit("8890-8999 全被占了，用 --port 指定一个")


def resolve() -> dict:
    """把「这次该怎么跑」算成一份 JSON 友好的字典。--resolve 打印的就是它。"""
    if not MANIFEST.exists():
        raise SystemExit("这个目录里没有 plugin.json：%s" % HERE)
    m = json.loads(MANIFEST.read_text(encoding="utf-8"))

    mode = os.environ.get("MOSHAN_MODE") or "installed"
    dev = m.get("dev") or {}

    # 端口：宿主给的 > dev 段 > 清单里的 port > 现挑
    raw = os.environ.get("MOSHAN_PORT") or ""
    if raw.isdigit():
        port = int(raw)
    elif mode == "dev" and str(dev.get("port") or "").isdigit():
        port = int(dev["port"])
    elif str(m.get("port") or "").isdigit():
        port = int(m["port"])
    elif mode == "dev":
        port = pick_port()
    else:
        raise SystemExit("plugin.json 没有 port，中台起的插件必须有一个固定端口")

    # 数据目录：宿主给的 > data_default > dev 下自己的沙箱
    data = os.environ.get("MOSHAN_DATA_DIR") or ""
    if not data:
        if mode == "dev":
            # 测试不碰真数据：装配台起的那一份写到插件自己的 .dev 下，
            # 想对真数据跑就显式给 MOSHAN_DATA_DIR。
            data = str(HERE / ".dev" / "data")
        else:
            data = os.path.expanduser(str(m.get("data_default") or ""))

    # app 里允许写 {port}，替换成这次真的端口。不写也行，程序自己读环境变量。
    app = [str(x).replace("{port}", str(port)) for x in (m.get("app") or [])]
    if not app:
        raise SystemExit("plugin.json 没有 app（真正要执行的命令）")

    return {
        "id": m.get("id") or HERE.name,
        "name": m.get("name") or HERE.name,
        "version": m.get("version") or "",
        "mode": mode,
        "port": port,
        "url": "http://127.0.0.1:%d/" % port,
        "ping": m.get("ping") or "",
        "data_dir": data,
        "plugin_dir": str(HERE),
        "repo": str(HERE.parent.parent.parent),
        "app": app,
        "data_env": m.get("data_env") or "",
    }


def ensure_exec(exe: str) -> None:
    """真程序是二进制或 .sh 时，补上执行位。

    zip 不存 Unix 权限位，中台解包也只写内容（见 pluginpack.unpack_zip），
    所以一个 Rust 插件装进中台后，二进制是 644 —— 一点开就是 Permission denied，
    而用户看不到终端，只会觉得「装上了但打不开」。在这里兜一次。
    """
    if os.access(exe, os.X_OK) or not os.path.isfile(exe):
        return
    try:
        os.chmod(exe, os.stat(exe).st_mode | 0o755)
    except OSError:
        pass


def main() -> None:
    r = resolve()
    if "--resolve" in sys.argv[1:]:
        json.dump(r, sys.stdout, ensure_ascii=False, indent=1)
        sys.stdout.write("\n")
        return

    env = os.environ.copy()
    env["MOSHAN_MODE"] = r["mode"]
    env["MOSHAN_PORT"] = str(r["port"])
    env["MOSHAN_PLUGIN_DIR"] = r["plugin_dir"]
    env["MOSHAN_REPO"] = r["repo"]
    if r["data_dir"]:
        try:
            Path(r["data_dir"]).mkdir(parents=True, exist_ok=True)
        except OSError as e:
            print("建不出数据目录 %s：%s" % (r["data_dir"], e), file=sys.stderr)
        env["MOSHAN_DATA_DIR"] = r["data_dir"]
        if r["data_env"]:
            env[r["data_env"]] = r["data_dir"]

    cmd = r["app"]
    if cmd[0].endswith(".py"):
        cmd = [sys.executable] + cmd

    # 有些程序是靠 exec 起的 shell 脚本，execvpe 认得；找不到就当成相对路径补全
    exe = cmd[0]
    if not os.path.isabs(exe) and os.sep not in exe:
        exe = str(HERE / exe) if (HERE / exe).exists() else exe

    try:
        os.chdir(HERE)
        ensure_exec(exe)
        os.execvpe(exe, [exe] + cmd[1:], env)
    except FileNotFoundError:
        raise SystemExit("找不到要执行的程序：%s" % exe)
    except PermissionError:
        raise SystemExit("没有执行权限：%s（chmod +x 一下）" % exe)


if __name__ == "__main__":
    main()
