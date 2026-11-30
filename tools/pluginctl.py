#!/usr/bin/env python3
"""pluginctl —— 插件仓库的唯一工具。

只做五件事，一件不多：把插件列出来、体检、跑起来、打成包、生成索引。
中台、装配台、命令行都调这一份，所以「装配台能跑、中台跑不了」这种问题
不可能出现 —— 两边执行的是同一个 run.py。

    python3 tools/pluginctl.py list
    python3 tools/pluginctl.py check [id ...]
    python3 tools/pluginctl.py run  <id> [--port 8891] [--data DIR]
    python3 tools/pluginctl.py start <id>   /  stop <id>
    python3 tools/pluginctl.py pack [id ...]
    python3 tools/pluginctl.py index
    python3 tools/pluginctl.py inventory

规则本身写在 docs/PLUGIN-WORKFLOW.md，这里只是把它变成能跑的东西。
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLUGINS = ROOT / "plugins"
PACKS = PLUGINS / "_packs"
DEV = PLUGINS / ".dev"
UI_DATA = ROOT / "app" / "ui" / "data"

# 分类是固定的。加一类要改这里，因为仓库页按这个顺序排；随手建目录不会出现在任何地方。
# refined 是第四种来源（协议 §13）：从本机已装软件导数据，不是从 GitHub 拿代码。
# 真正跑着的炼化插件在 ~/MoshanRT/_插件/<id>-refined/，不进这个仓库；
# 放进 plugins/refined/ 的是要留档、要打包分发的那些（样例、适配器、共用面板）。
CATS = [
    ("workbench", "工作台"),
    ("collect", "收集"),
    ("read", "阅读"),
    ("media", "影音"),
    ("create", "创作"),
    ("dev", "开发"),
    ("life", "生活"),
    ("sys", "系统"),
    ("refined", "炼化"),
]
CAT_IDS = [c for c, _ in CATS]
CAT_NAME = dict(CATS)

ID_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
REQUIRED = ("schema", "id", "name", "version", "summary", "category", "entry", "port")
SKIP_DIRS = {"__pycache__", ".git", ".svn", "node_modules", ".dev", ".history"}

# 插件入口认两种写法：
#   run.py             Python 插件，用当前解释器起（约定见 docs/PLUGIN-WORKFLOW.md 第 4 节）
#   run.command 这一类  任何可执行入口，直接 exec。Swift / Go / Rust 编出来的二进制、
#                      以及包一层的 shell 壳脚本都走这条。
# 后一组名字是和中台的 find_launcher() 对齐的：中台也是找这几个文件直接执行，
# 所以同一个包在两边起法一致，插件里不用判自己在谁那儿。
LAUNCHERS = ("run.command", "start.command", "run.sh", "start.sh")

# 包地址不再指向任何线上站点（Pages 已下线）。写仓库内相对路径：
# 装配台装包时把本地文件临时端到 127.0.0.1 交给中台 —— 中台只收 http(s)，
# 但包本来就在本机，不需要绕网络，也不存在「线上那份和本地不一致」。
PACK_DIR = "plugins/_packs"
REPO_URL = "https://github.com/blackinkvc/moshan-assembly"

# 两个基座各有自己的数据根。目录结构一模一样（<根>/_插件/<id>），只是根不同 ——
# 插件代码里写的一律是相对路径，所以同一份包在两边都能跑，不用知道自己在谁那儿。
MOSHAN_HOME = Path(os.environ.get("MOSHAN_HOME") or (Path.home() / "Documents/Moshan"))
ASSEMBLY_HOME = Path(
    os.environ.get("MOSHAN_ASSEMBLY_HOME")
    or (Path.home() / "Library/Application Support/cn.moshan.assembly")
)
# 中台装好的插件（live 车道）与它记进程的地方。
INSTALLED = MOSHAN_HOME / "_插件"
RUN_DIR = MOSHAN_HOME / "_工作台" / ".run"

# ---------------------------------------------------------------- 两条车道
#
# 同一个插件在两边各装一份，各跑各的，谁也不接管谁：
#
#   lane   谁在用   从哪装                    装到哪                          端口              数据
#   live   中台     GitHub 仓库 main 分支     ~/Documents/Moshan/_插件/<id>    plugin.json:port  data_default
#   dev    装配台   GitHub 仓库 main 分支     Application Support/cn.moshan.assembly/_插件/<id>
#                                                                             dev.port / 8890+  <装好的目录>/.dev/data
#
# 两边都从 GitHub 装、都装成 _插件/<id>、都跑 run.py —— 插件的写法只有一种。
# 仓库 plugins/<分类>/<id> 退成「源码与打包的出处」，不再是被跑的那份：
# 装配台改源码 → pack → 推 GitHub → 两边各自装一份 → 各自跑。
#
# 这条规则是「一遍能点、一遍在真用」的前提：测试那份写脏数据、重启、崩掉，
# 都碰不到中台那份；中台那份也不能因为装配台起着就被当成「已经在跑」而跳过启动。
LANES = ("dev", "live")
DEV_RANGE = (8890, 8999)


def lane_home(lane: str) -> Path:
    return MOSHAN_HOME if lane == "live" else ASSEMBLY_HOME


def lane_plugins(lane: str) -> Path:
    """这个基座装插件的地方。结构相同、根不同。"""
    return lane_home(lane) / "_插件"


def lane_run(lane: str) -> Path:
    """这个基座记 pid / 日志的地方。分开放，stop 才停得准。"""
    return lane_home(lane) / "_工作台" / ".run"


def lane_paths(lane: str, pid: str) -> dict:
    """一次把这条车道要用的四个路径算齐，省得各处各拼一遍拼出四套。"""
    root = lane_plugins(lane)
    return {
        "home": lane_home(lane),
        "plugins": root,
        "dir": root / pid,
        "run": lane_run(lane),
        "pid": lane_run(lane) / (pid + ".json"),
        "log": lane_run(lane) / (pid + ".log"),
    }


def read_manifest(d: Path) -> dict:
    mf = d / "plugin.json"
    if not mf.is_file():
        return {}
    try:
        return json.loads(mf.read_text(encoding="utf-8"))
    except Exception:                                    # noqa: BLE001
        return {}


def find_installed(key: str, lane: str) -> dict:
    """在这个基座装好的那份里找。跑 / 停只认装好的，不认仓库源码 —— 跑的和装的不一样，
    界面上的状态就永远说不清。"""
    root = lane_plugins(lane)
    want = Path(key)
    d = want if want.is_absolute() else root / key
    if not (d / "plugin.json").is_file():
        have = ",".join(sorted(x.name for x in root.iterdir())) if root.is_dir() else ""
        raise SystemExit("「%s」车道没装 %s\n已装：%s" % (lane, key, have or "（空）"))
    m = read_manifest(d)
    return {"dir": d, "m": m, "path": str(d), "cat": m.get("category") or "", "lane": lane}


def lane_of(args) -> str:
    lane = getattr(args, "lane", None) or "dev"
    if lane not in LANES:
        raise SystemExit("lane 只能是 dev 或 live：%r" % lane)
    return lane


# ---------------------------------------------------------------- 基础

def now() -> str:
    return datetime.now().astimezone().replace(microsecond=0).isoformat()


def say(*a) -> None:
    print(*a, flush=True)


def rel(p: Path) -> str:
    try:
        return str(p.relative_to(ROOT))
    except ValueError:
        return str(p)


def all_plugins() -> list[dict]:
    """仓库里的全部插件。跳过 _template / _packs / .dev 这些下划线目录。"""
    out = []
    if not PLUGINS.is_dir():
        return out
    for cat_dir in sorted(PLUGINS.iterdir()):
        if not cat_dir.is_dir() or cat_dir.name.startswith(("_", ".")):
            continue
        for d in sorted(cat_dir.iterdir()):
            if not d.is_dir() or d.name.startswith(("_", ".")):
                continue
            mf = d / "plugin.json"
            if not mf.exists():
                continue
            try:
                m = json.loads(mf.read_text(encoding="utf-8"))
            except Exception as e:                       # noqa: BLE001
                m = {"__error__": str(e)}
            out.append({"dir": d, "cat": cat_dir.name, "path": rel(d), "m": m})
    return out


def find(key: str) -> dict:
    """按 id 或相对路径找一条。找不到就把现有的列出来，别只说「没找到」。"""
    ps = all_plugins()
    for p in ps:
        if p["m"].get("id") == key or p["path"] == key or p["dir"].name == key:
            return p
    raise SystemExit("没有这个插件：%s\n现有：%s" % (
        key, ", ".join(sorted(str(p["m"].get("id")) for p in ps)) or "（空）"))


def port_busy(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.25)
        return s.connect_ex(("127.0.0.1", port)) == 0


def reserved_ports(except_id: str = "") -> set[int]:
    """别的插件占着的端口：仓库清单、两边装好的清单，全都算。

    dev 车道挑端口时必须跳开这些 —— 不然「测试实例」可能正好落在另一个插件的
    正式端口上（或者落在这个插件中台那份的端口上），装配台一起它，
    中台那张卡片就变成「有个别人的进程在应答」。
    """
    out = set()
    seen: list[dict] = [p["m"] for p in all_plugins()]
    for lane in LANES:
        root = lane_plugins(lane)
        if not root.is_dir():
            continue
        for d in root.iterdir():
            if d.is_dir() and not d.name.startswith("."):
                m = read_manifest(d)
                if m:
                    seen.append(m)
    for m in seen:
        if str(m.get("id") or "") == except_id:
            continue
        if isinstance(m.get("port"), int):
            out.add(m["port"])
        dv = (m.get("dev") or {}).get("port")
        if isinstance(dv, int):
            out.add(dv)
    return out


def free_port(lo=DEV_RANGE[0], hi=DEV_RANGE[1], skip=()):  # noqa: D401
    for p in range(lo, hi + 1):
        if p in skip:
            continue
        if not port_busy(p):
            return p
    raise SystemExit("%d-%d 全被占了" % (lo, hi))


def lane_port(m: dict, lane: str, want: int | None = None) -> int:
    """这条车道这次该用哪个端口。

    want 是宿主显式给的（--port / MOSHAN_PORT），优先。
    live 必须用清单里的固定端口 —— 中台的卡片、侧栏、反代都按那个数写的。
    dev 优先 dev.port，被占了（比如 dev.port 和中台那份撞了）就往下顺一个空的。
    """
    if want:
        return int(want)
    if lane == "live":
        port = m.get("port")
        if not isinstance(port, int):
            raise SystemExit("%s 没有 port，中台起的插件必须有一个固定端口" % m.get("id"))
        return port
    dv = (m.get("dev") or {}).get("port")
    pid = str(m.get("id") or "")
    # 跳开：别的插件的端口 + 自己中台那份的端口。dev 绝不能落在 live 端口上。
    skip = reserved_ports(except_id=pid)
    if isinstance(m.get("port"), int):
        skip.add(m["port"])
    if isinstance(dv, int) and not port_busy(dv) and dv not in skip:
        return dv
    return free_port(skip=skip)


def http_ok(url: str, timeout=1.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return 200 <= r.status < 400
    except (urllib.error.URLError, OSError, ValueError):
        return False


# ---------------------------------------------------------------- list / check

def cmd_list(args) -> int:
    ps = all_plugins()
    if not ps:
        say("plugins/ 下还没有插件。新建一个：python3 tools/pluginctl.py new myplug --name 名字")
        return 0
    say("%-11s %-12s %-6s %-10s %s" % ("分类", "id", "版本", "端口", "一句话"))
    for cat, cn in CATS:
        rows = [p for p in ps if p["cat"] == cat]
        for p in rows:
            m = p["m"]
            say("%-11s %-12s %-6s %-10s %s" % (
                cn, m.get("id", "?"), m.get("version", "?"),
                str(m.get("port") or "-"), (m.get("summary") or m.get("note") or "")[:38]))
    return 0


REFINED_STATUS = ("ok", "warn", "error", "unknown", "stale")
REFINED_PORT = (8810, 8899)


def check_refined(m: dict, d: Path) -> list[str]:
    """炼化插件（<源 id>-refined）的专属体检。规则见 MOSHAN-PLUGIN-SPEC.md 第 13 节。

    这些条件都不是风格问题：id 后缀决定中台开不开原生窗口，entry 决定能不能 cd 到
    插件目录再 exec 共用面板，data/ 两个文件决定界面有没有东西可画，快照里的数值
    给了浮点，界面就会显示 5.4000000000000004。
    """
    bad = []
    pid = str(m.get("id") or "")
    if not pid.endswith("-refined"):
        bad.append("id 必须以 -refined 结尾（中台按这个后缀开原生面板）")
    if not str(m.get("name") or "").endswith("（炼化）"):
        bad.append("name 应以「（炼化）」结尾，如 Orca（炼化）")
    r = m.get("refined")
    if not isinstance(r, dict):
        bad.append("缺 refined 块（from / app / bundle / at / adapter）")
    else:
        for k in ("from", "app", "at", "adapter"):
            if not r.get(k):
                bad.append("refined 缺 %s" % k)
    if str(m.get("entry") or "") != "run.command":
        bad.append("entry 必须是 run.command（要先 cd 到插件目录，再 exec 共用面板）")
    p = m.get("port")
    lo, hi = REFINED_PORT
    if not isinstance(p, int) or not (lo <= p <= hi):
        bad.append("端口从 %d 起分配（%d-%d），现在是 %r" % (lo, lo, hi, p))

    for f in ("data/export.py", "data/snapshot.json"):
        if not (d / f).exists():
            bad.append("缺 %s（export.py 翻译数据，snapshot.json 是界面的唯一输入）" % f)

    snap_file = d / "data" / "snapshot.json"
    if snap_file.exists():
        try:
            snap = json.loads(snap_file.read_text())
        except Exception as e:  # noqa: BLE001
            bad.append("snapshot.json 读不出来：%s" % e)
            return bad
        bad += check_snapshot(snap)
    return bad


def check_snapshot(snap) -> list[str]:
    """快照的六条硬约束（协议 §13.5）。只查会画错的那几条，不查文案。"""
    bad = []
    if not isinstance(snap, dict):
        return ["snapshot.json 顶层必须是对象"]
    cards = snap.get("cards") or []
    if not isinstance(cards, list):
        bad.append("snapshot.cards 必须是数组")
        cards = []
    if len(cards) > 4:
        bad.append("snapshot.cards 最多 4 张，现在 %d 张" % len(cards))
    for i, c in enumerate(cards):
        w = "snapshot.cards[%d]" % i
        if not isinstance(c, dict):
            bad.append(w + " 必须是对象")
            continue
        if "value" in c and not isinstance(c["value"], str):
            bad.append(w + ".value 必须是字符串，现在是 %r" % (c["value"],))
        if c.get("status") and c["status"] not in REFINED_STATUS:
            bad.append(w + ".status 只能是 %s" % " | ".join(REFINED_STATUS))
        for k, n in (("title", 32), ("subtitle", 48), ("unit", 8)):
            if len(str(c.get(k, ""))) > n:
                bad.append("%s.%s 超过 %d 字" % (w, k, n))
    for i, s in enumerate(snap.get("sections") or []):
        rows = (s or {}).get("rows") or []
        if len(rows) > 12:
            bad.append("snapshot.sections[%d] 有 %d 行，界面只画前 12 行" % (i, len(rows)))
    return bad


def check_one(p: dict, ports: dict) -> list[str]:
    m, d, bad = p["m"], p["dir"], []
    if "__error__" in m:
        return ["plugin.json 读不出来：%s" % m["__error__"]]
    for k in REQUIRED:
        if m.get(k) in (None, "", []):
            bad.append("缺字段 %s" % k)
    if m.get("schema") != "moshan.plugin/1":
        bad.append("schema 应为 moshan.plugin/1，现在是 %r" % m.get("schema"))
    if m.get("id") != d.name:
        bad.append("id（%s）和目录名（%s）不一致" % (m.get("id"), d.name))
    if not ID_RE.match(str(m.get("id") or "")):
        bad.append("id 不合规：只能小写字母开头，含小写字母数字 _ -，最长 32")
    if m.get("category") != p["cat"]:
        bad.append("category（%s）和所在目录（%s）不一致" % (m.get("category"), p["cat"]))
    if m.get("category") not in CAT_IDS:
        bad.append("category 不在分类词表里（%d 类）：%s" % (len(CAT_IDS), ", ".join(CAT_IDS)))
    if m.get("category") == "refined":
        bad += check_refined(m, d)
    entry = str(m.get("entry") or "")
    ef = (d / entry) if entry else None
    if not entry:
        bad.append("缺 entry（run.py，或 run.command 这类可执行入口）")
    elif not ef.exists():
        bad.append("entry 指向的文件不存在：%s" % entry)
    elif entry.endswith(".py"):
        app = m.get("app") or []
        if not isinstance(app, list) or not app:
            bad.append("用 run.py 时必须写 app（真正要执行的命令）")
        elif not app[0].endswith(".py") and not (d / app[0]).exists():
            bad.append("app[0] 既不是 .py 也不在本目录：%s" % app[0])
    elif entry not in LAUNCHERS:
        # 允许 entry 直接指二进制，但要有可执行位 —— 不然起的时候只会得到「权限不足」。
        try:
            if not ef.stat().st_mode & 0o111:
                bad.append("entry（%s）既不是 %s，也没有可执行位"
                           % (entry, " / ".join(LAUNCHERS)))
        except OSError:
            bad.append("entry（%s）读不到" % entry)
    if not str(m.get("ping") or "").startswith("/"):
        bad.append("ping 应是以 / 开头的路径")
    port = m.get("port")
    if isinstance(port, int):
        if port in ports:
            bad.append("端口 %d 和 %s 撞了" % (port, ports[port]))
        else:
            ports[port] = str(m.get("id"))
    if not (m.get("summary") or "").strip():
        bad.append("summary 是空的，仓库页会显示一片空白")
    return bad


def cmd_check(args) -> int:
    ps = all_plugins() if not args.ids else [find(x) for x in args.ids]
    ports, bad_n = {}, 0
    for p in ps:
        bad = check_one(p, ports)
        if bad:
            bad_n += 1
            say("✗ %-12s %s" % (p["m"].get("id", p["dir"].name), p["path"]))
            for b in bad:
                say("    · %s" % b)
        else:
            say("✓ %-12s %s" % (p["m"]["id"], p["path"]))
    say("\n%d 个插件，%d 个有问题" % (len(ps), bad_n))
    return 1 if bad_n else 0


# ---------------------------------------------------------------- run / start / stop

def dev_env(p: dict, port: int | None, data: str | None, lane: str) -> dict:
    """交给 run.py 的四件事。两个基座给的是同一套变量，所以插件只写一次。"""
    env = os.environ.copy()
    env["MOSHAN_MODE"] = lane
    env["MOSHAN_LANE"] = lane
    if port:
        env["MOSHAN_PORT"] = str(port)
    if data:
        env["MOSHAN_DATA_DIR"] = str(Path(data).expanduser())
    return env


def pid_file(pid: str, lane: str = "dev") -> Path:
    """进程记录放各自基座的数据根下：<根>/_工作台/.run/<id>.json。

    两个根不同，所以「停测试实例」永远不会顺手把中台那份停掉 —— 反过来也一样。
    """
    return lane_paths(lane, pid)["pid"]


def launch_argv(p: dict) -> list[str]:
    """这个插件该用什么命令起。返回 argv，cwd 由调用方设成插件目录。

    run.py 用当前解释器跑；其余入口一律当可执行文件直接起。
    Swift 编出来的二进制、外面包一层的壳脚本都走这条 —— 和中台的 find_launcher()
    是同一套规则，所以同一个包在装配台和中台起法一致。

    壳脚本要自己把 MOSHAN_PORT / MOSHAN_DATA_DIR 这些转给真正的程序，规则见
    docs/PLUGIN-WORKFLOW.md 第 4 节；pluginctl 只负责把环境变量摆好。
    """
    d, m = p["dir"], p["m"]
    pid = m.get("id") or d.name
    entry = str(m.get("entry") or "").strip()
    if not entry:
        for name in LAUNCHERS:
            if (d / name).is_file():
                entry = name
                break
        else:
            raise SystemExit("%s 没写 entry，目录里也没有 %s" % (pid, " / ".join(LAUNCHERS)))
    f = d / entry
    if not f.is_file():
        raise SystemExit("%s 的 entry（%s）在目录里找不到" % (pid, entry))
    if entry.endswith(".py"):
        return [sys.executable, entry]
    # 可执行位在 git clone、手工复制、解包这几条路上都可能丢，起之前补一次。
    try:
        mode = f.stat().st_mode
        if not mode & 0o111:
            os.chmod(f, mode | 0o755)
    except OSError:
        pass
    return [str(f)]


def cmd_run(args) -> int:
    """前台跑。Ctrl-C 直接到插件进程（这里 exec 掉入口，中间不隔一层）。"""
    lane = lane_of(args)
    p = find_installed(args.id, lane)
    m = p["m"]
    port = lane_port(m, lane, args.port)
    env = dev_env(p, port, args.data, lane)
    argv = launch_argv(p)
    say("→ %s v%s  %s  %s  车道 %s" % (m.get("id"), m.get("version"), p["dir"],
                                  "http://127.0.0.1:%d/" % port, lane))
    if m.get("ping"):
        say("  ping %s   （Ctrl-C 停）" % m["ping"])
    os.chdir(p["dir"])
    os.execvpe(argv[0], argv, env)
    return 0


def cmd_start(args) -> int:
    """后台跑，写完 pid 文件再返回。装配台点「运行测试」走这条（默认 dev 车道）。"""
    lane = lane_of(args)
    p = find_installed(args.id, lane)
    m = p["m"]
    pid = str(m.get("id") or p["dir"].name)
    paths = lane_paths(lane, pid)
    running = paths["pid"]
    if running.exists():
        try:
            info = json.loads(running.read_text(encoding="utf-8"))
            if http_ok(info.get("url", "") + str(m.get("ping") or "").lstrip("/")):
                say("已经在跑：%s  lane %s  pid %s" % (info["url"], info.get("lane", lane), info["pid"]))
                say(json.dumps(info, ensure_ascii=False))
                return 0
        except Exception:                                # noqa: BLE001
            pass
        running.unlink(missing_ok=True)

    port = lane_port(m, lane, args.port)
    # 这条车道真不能和另一条同端口：同端口意味着两条车道会互相「看见」对方，
    # 到底是哪份在应答就说不清了。
    other = pid_file(pid, "live" if lane == "dev" else "dev")
    if other.exists():
        try:
            oinfo = json.loads(other.read_text(encoding="utf-8"))
            if int(oinfo.get("port") or 0) == port:
                raise SystemExit(
                    "端口 %d 已经被「%s」那条车道占着（%s）。用 --port 换一个，"
                    "或先停掉它：python3 tools/pluginctl.py stop %s --lane %s"
                    % (port, oinfo.get("lane", "?"), oinfo.get("url", ""), pid,
                       oinfo.get("lane", "?")))
        except ValueError:
            pass

    data = args.data
    if not data:
        # 测试不许碰真数据。数据写进「装好的那份」目录里的 .dev/data，
        # 和中台那份的 data_default 是两个完全不同的地方。
        data = str(p["dir"] / ".dev" / "data") if lane == "dev" else str(m.get("data_default") or "")
    env = dev_env(p, port, data, lane)
    argv = launch_argv(p)
    paths["run"].mkdir(parents=True, exist_ok=True)
    log = paths["log"]
    fh = open(log, "ab")
    fh.write(b"\n=== " + now().encode() + b" ===\n")
    fh.flush()
    proc = subprocess.Popen(
        argv, cwd=p["dir"], env=env,
        stdout=fh, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
        start_new_session=True,                            # 关掉终端 / 工具退出都不带走它
    )

    url = "http://127.0.0.1:%d/" % port
    ping = url.rstrip("/") + str(m.get("ping") or "")
    deadline = time.time() + (args.timeout or 20)
    ok = False
    while time.time() < deadline:
        if proc.poll() is not None:
            break
        if http_ok(ping):
            ok = True
            break
        time.sleep(0.3)
    if not ok:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except OSError:
            pass
        tail = ""
        try:
            tail = "\n".join(log.read_text(encoding="utf-8", errors="replace").splitlines()[-12:])
        except OSError:
            pass
        say("✗ 起不来（%.0fs）。日志 %s\n%s" % (time.time() - deadline + (args.timeout or 20), log, tail))
        return 1

    info = {"id": pid, "name": m.get("name"), "lane": lane, "pid": proc.pid, "port": port,
            "url": url, "path": str(p["dir"]), "data": data or "", "log": str(log), "at": now()}
    running.write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    say("✓ %s 已起（%s）  %s   pid %d" % (pid, lane, url, proc.pid))
    say(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_stop(args) -> int:
    lane = lane_of(args)
    p = find_installed(args.id, lane)
    pid = str(p["m"].get("id") or p["dir"].name)
    f = pid_file(pid, lane)
    if not f.exists():
        other = pid_file(pid, "live" if lane == "dev" else "dev")
        if other.exists():
            say("这条车道（%s）没在跑；另一条在跑：%s —— 要停它加 --lane %s"
                % (lane, other, "live" if lane == "dev" else "dev"))
        else:
            say("没有在跑的记录（%s）" % f)
        return 0
    info = json.loads(f.read_text(encoding="utf-8"))
    try:
        os.killpg(os.getpgid(int(info["pid"])), signal.SIGTERM)
    except (OSError, ProcessLookupError):
        pass
    for _ in range(30):
        if not port_busy(int(info.get("port") or 0)):
            break
        time.sleep(0.1)
    else:
        try:
            os.killpg(os.getpgid(int(info["pid"])), signal.SIGKILL)
        except OSError:
            pass
    f.unlink(missing_ok=True)
    say("✓ %s 已停（%s 车道，端口 %s）" % (pid, lane, info.get("port")))
    return 0


# ---------------------------------------------------------------- install
#
# 两个基座装插件走的是这一段，没有第二份实现：
#
#   中台   → python3 tools/pluginctl.py install <id> --lane live
#   装配台 → python3 tools/pluginctl.py install <id> --lane dev
#
# 默认来源是 GitHub 仓库 main 分支的 _packs/<id>-<ver>.moshanplug；--from dir
# 从本机仓库源码装（改完立刻看，不推也能试）；--from pack 直接给一个包的路径。
#
# 为什么拉 tar.gz 而不是 raw.githubusercontent.com：本机实测 raw 是 000（不通），
# codeload 200。所以「从 GitHub 拉」在这台机器上唯一稳的路是 codeload。

STORE_TARBALL = "https://codeload.github.com/blackinkvc/moshan-assembly/tar.gz/refs/heads/main"
CACHE = Path(os.environ.get("MOSHAN_STORE_CACHE")
             or (Path.home() / "Library/Caches/cn.moshan.store"))
CACHE_AGE = 300          # 5 分钟内重复装不重复下载；--refresh 强制重拉


def http_get(url: str, timeout=90) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "moshan-pluginctl/1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def store_tarball(refresh=False) -> tuple[bytes, str]:
    """仓库整包的 tar.gz。优先 5 分钟内的缓存，拉不到就退到旧缓存并说清楚。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / "main.tar.gz"
    fresh = f.exists() and (time.time() - f.stat().st_mtime) < CACHE_AGE
    if fresh and not refresh:
        return f.read_bytes(), "cache"
    try:
        raw = http_get(STORE_TARBALL)
    except (urllib.error.URLError, OSError) as e:        # noqa: BLE001
        if f.exists():
            say("  ! 拉不到 GitHub（%s），用本地缓存那份（%s）" % (e, f))
            return f.read_bytes(), "stale-cache"
        raise SystemExit("拉不到 GitHub 仓库：%s\n"
                         "网络不通时可以用 --from dir 从本机仓库源码装" % e)
    f.write_bytes(raw)
    return raw, "github"


def store_index_of(tar_bytes: bytes) -> tuple[dict, str]:
    """从 tar.gz 里读出 catalog.json 与包在 tar 里的前缀。不解整包，只读这一个成员。"""
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:gz") as tf:
        cat_name = next((n for n in tf.getnames() if n.endswith("/plugins/catalog.json")), "")
        if not cat_name:
            raise SystemExit("仓库里没有 plugins/catalog.json —— 先跑一次 pluginctl index 并推上去")
        f = tf.extractfile(cat_name)
        if f is None:
            raise SystemExit("读不出 %s" % cat_name)
        cat = json.loads(f.read().decode("utf-8"))
        return cat, cat_name[:-len("plugins/catalog.json")]


def store_pack(tar_bytes: bytes, pid: str) -> tuple[bytes, dict]:
    """在仓库整包里找这个插件的包。"""
    cat, prefix = store_index_of(tar_bytes)
    ent = next((e for e in (cat.get("plugins") or []) if e.get("id") == pid), None)
    if not ent:
        have = ", ".join(str(e.get("id")) for e in (cat.get("plugins") or [])) or "（空）"
        raise SystemExit("GitHub 仓库里没有 %s\n仓库里有：%s" % (pid, have))
    rel_pack = str(ent.get("pack") or "")
    if not rel_pack:
        raise SystemExit("%s 在索引里没有包地址 —— 先 pluginctl pack + index" % pid)
    name = prefix + rel_pack
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:gz") as tf:
        try:
            f = tf.extractfile(name)
        except KeyError:
            f = None
        if f is None:
            raise SystemExit("索引里写了 %s，但仓库里没有这个文件" % rel_pack)
        return f.read(), ent


def unpack_pack(pack_bytes: bytes, dest: Path) -> int:
    """把包解到 dest。先解到隔壁临时目录，成功了再换上去 —— 半个包铺进 _插件 比装失败更糟。"""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.parent / (".install-%s-%d" % (dest.name, int(time.time())))
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    n = 0
    try:
        with zipfile.ZipFile(io.BytesIO(pack_bytes)) as z:
            for info in z.infolist():
                if info.is_dir():
                    continue
                parts = Path(info.filename).parts
                if info.filename.startswith("/") or ".." in parts:
                    raise SystemExit("包里有越界路径：%s" % info.filename)
                t = tmp / info.filename
                t.parent.mkdir(parents=True, exist_ok=True)
                t.write_bytes(z.read(info))
                mode = (info.external_attr >> 16) & 0o777
                if mode:
                    os.chmod(t, mode | 0o600)
                n += 1
        if not (tmp / "plugin.json").is_file():
            raise SystemExit("包解开了但没有 plugin.json —— 这不是一个插件包")
        if dest.exists():
            hist = dest.parent / ".history"
            hist.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            dest.rename(hist / ("%s-%s" % (dest.name, stamp)))
        tmp.rename(dest)
    finally:
        if tmp.exists():
            shutil.rmtree(tmp, ignore_errors=True)
    return n


def stamp_manifest(dest: Path, source: str) -> dict:
    """装完在清单上留痕：什么时候装的、从哪装的。别的字段一个字都不动。"""
    mf = dest / "plugin.json"
    m = json.loads(mf.read_text(encoding="utf-8"))
    m["installed_at"] = now()
    m["source"] = source
    mf.write_text(json.dumps(m, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return m


def cmd_install(args) -> int:
    lane = lane_of(args)
    pid = args.id
    if not ID_RE.match(pid):
        raise SystemExit("id 不合规：%s" % pid)
    dest = lane_plugins(lane) / pid
    src = args.source

    if src == "dir":
        want = Path(args.path).expanduser() if args.path else None
        p = find(pid) if not want else None
        root = want or p["dir"]
        if not (root / "plugin.json").is_file():
            raise SystemExit("%s 里没有 plugin.json" % root)
        tmp = dest.parent / (".install-%s-%d" % (pid, int(time.time())))
        shutil.copytree(root, tmp, ignore=shutil.ignore_patterns(
            "__pycache__", "*.pyc", ".dev", ".git", ".DS_Store", ".history"))
        if dest.exists():
            hist = dest.parent / ".history"
            hist.mkdir(parents=True, exist_ok=True)
            dest.rename(hist / ("%s-%s" % (pid, datetime.now().strftime("%Y%m%d-%H%M%S"))))
        tmp.rename(dest)
        m = stamp_manifest(dest, "dir:" + str(root))
        n = sum(1 for x in dest.rglob("*") if x.is_file())
        origin = "本机仓库源码 %s" % root
    elif src == "pack":
        path = Path(args.path).expanduser()
        if not path.is_file():
            raise SystemExit("找不到包：%s" % path)
        n = unpack_pack(path.read_bytes(), dest)
        m = stamp_manifest(dest, "pack:" + str(path))
        origin = "本地包 %s" % path
    else:
        raw, where = store_tarball(refresh=args.refresh)
        pack_bytes, ent = store_pack(raw, pid)
        n = unpack_pack(pack_bytes, dest)
        m = stamp_manifest(dest, "github:%s" % (ent.get("version") or ""))
        origin = "GitHub（%s，v%s）" % (where, ent.get("version") or m.get("version") or "?")

    info = {
        "ok": True, "id": m.get("id") or pid, "lane": lane,
        "dir": str(dest), "version": m.get("version"), "port": lane_port(m, lane),
        "files": n, "origin": origin,
    }
    say("✓ %s 已装进「%s」车道  v%s  %d 个文件" % (info["id"], lane, info["version"], n))
    say("  %s" % dest)
    say("  %s" % origin)
    say(json.dumps(info, ensure_ascii=False))
    return 0


# ---------------------------------------------------------------- pack / index

def pack_one(p: dict, quiet=False) -> dict:
    m = p["m"]
    pid, ver = str(m["id"]), str(m.get("version") or "0.0.0")
    PACKS.mkdir(parents=True, exist_ok=True)
    out = PACKS / ("%s-%s.moshanplug" % (pid, ver))
    if out.exists():
        out.unlink()
    n = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(p["dir"].rglob("*")):
            if f.is_dir() or f.is_symlink():
                continue
            parts = set(f.relative_to(p["dir"]).parts)
            if parts & SKIP_DIRS or f.name in (".DS_Store", "Thumbs.db"):
                continue
            if f.suffix in (".pyc", ".pyo"):
                continue
            z.write(f, f.relative_to(p["dir"]).as_posix())
            n += 1
    raw = out.read_bytes()
    if not quiet:
        say("  %-12s %-6s %6.1f KB  %s" % (pid, ver, len(raw) / 1024, rel(out)))
    return {"id": pid, "version": ver, "file": out,
            "sha256": hashlib.sha256(raw).hexdigest(), "size": len(raw), "files": n}


def cmd_pack(args) -> int:
    ps = all_plugins() if not args.ids else [find(x) for x in args.ids]
    say("打包 → %s" % rel(PACKS))
    for p in ps:
        pack_one(p)
    return 0


def cmd_index(args) -> int:
    """重生成三份东西：catalog.json（机器读）、store.js（中台页面读）、
    app/ui/data/plugins.js（装配台读）。三份同源，不可能一边有、一边没有。"""
    ps = all_plugins()
    bad = []
    entries = []
    say("索引 %d 个插件；缺包顺手补上" % len(ps))
    for p in ps:
        m = p["m"]
        errs = check_one(p, {})
        if errs:
            bad.append((p, errs))
            continue
        pk = PACKS / ("%s-%s.moshanplug" % (m["id"], m.get("version")))
        if not pk.exists() or args.repack:
            pk_info = pack_one(p)
        else:
            raw = pk.read_bytes()
            pk_info = {"file": pk, "sha256": hashlib.sha256(raw).hexdigest(), "size": len(raw)}
        e = {
            "id": m["id"],
            "name": m.get("name"),
            "version": m.get("version"),
            "summary": m.get("summary") or m.get("note") or "",
            "category": m["category"],
            "category_name": CAT_NAME.get(m["category"], m["category"]),
            "kind": m.get("kind") or "service",
            "port": m.get("port"),
            "dev_port": (m.get("dev") or {}).get("port"),
            "installed": (INSTALLED / m["id"] / "plugin.json").exists(),
            "data_default": m.get("data_default") or "",
            "tags": (m.get("store") or {}).get("tags") or [],
            "shots": [rel(p["dir"] / s) for s in ((m.get("store") or {}).get("shots") or [])],
            "pack": "%s/%s" % (PACK_DIR, pk_info["file"].name),
            "path": p["path"],          # 仓库里的目录：中台可以直接从这份目录装
            "sha256": pk_info["sha256"],
            "size": pk_info["size"],
            "source": "%s/tree/main/%s" % (REPO_URL, p["path"]),
            "updated_at": now(),
        }
        entries.append(e)

    entries.sort(key=lambda e: (CAT_IDS.index(e["category"]), e["name"] or e["id"]))
    catalog = {
        "schema": "moshan.store/1",
        "name": "墨山插件仓库",
        "note": "由 tools/pluginctl.py index 生成，别手改",
        "updated_at": now(),
        "repo": str(ROOT),
        "repo_url": REPO_URL,
        "categories": [{"id": c, "name": n} for c, n in CATS],
        "plugins": entries,
    }
    (PLUGINS / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    # 中台页面跑在 127.0.0.1 上，fetch 这个索引会被 CORS 挡掉；<script> 不受限制，
    # 所以同一份数据再出一个 .js。这不是偷懒，是没有服务端时的唯一办法。
    store_js = ("/* 由 tools/pluginctl.py index 生成，别手改 */\n"
                "window.MOSHAN_STORE = " + json.dumps(catalog, ensure_ascii=False, indent=1) + ";\n")
    (PLUGINS / "store.js").write_text(store_js, encoding="utf-8")

    # 再抄一份到中台的数据根。中台的「插件 → 仓库」页读的就是这份：
    # 仓库在本机、索引在本地生成，所以不联网也能列出有什么、点一下就装。
    # 中台只读它（跟 _插件 一样是「装了什么」的镜子），装配台重生成索引时顺手刷。
    if MOSHAN_HOME.is_dir():
        wb = MOSHAN_HOME / "_工作台"
        try:
            wb.mkdir(parents=True, exist_ok=True)
            (wb / "store.json").write_text(
                json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        except OSError as e:                             # noqa: BLE001
            say("  ! 抄不进中台数据根（%s）：%s" % (wb, e))

    # pub 分支（publish/ 那个 worktree）已冻结成归档：线上站点下线后不再同步。
    # 里面那份 index.html 与 arch/app.html 逐字节相同，内容上没有第二份。

    if UI_DATA.is_dir():
        (UI_DATA / "plugins.js").write_text(
            "// 由 tools/pluginctl.py index 生成，别手改\nexport default "
            + json.dumps(catalog, ensure_ascii=False, indent=1) + ";\n",
            encoding="utf-8")

    say("✓ catalog.json / store.js / app/ui/data/plugins.js  %d 条" % len(entries))
    for p, errs in bad:
        say("  ✗ %s 被跳过：%s" % (p["path"], "; ".join(errs)))
    return 1 if bad else 0


# ---------------------------------------------------------------- new / inventory

def cmd_new(args) -> int:
    pid, cat = args.id, args.category
    if not ID_RE.match(pid):
        raise SystemExit("id 不合规（小写字母开头，含小写字母数字 _ -，最长 32）")
    if cat not in CAT_IDS:
        raise SystemExit("分类只能是：%s" % ", ".join(CAT_IDS))
    dst = PLUGINS / cat / pid
    if dst.exists():
        raise SystemExit("已经存在：%s" % rel(dst))
    shutil.copytree(PLUGINS / "_template", dst)
    mf = dst / "plugin.json"
    m = json.loads(mf.read_text(encoding="utf-8"))
    m.update({
        "id": pid,
        "name": args.name or pid,
        "version": "0.1.0",
        "summary": args.summary or (args.name or pid),
        "note": args.summary or (args.name or pid),
        "category": cat,
        "port": args.port or free_port(),
        "dev": {},
        "data_default": "~/Documents/Moshan/09-个人工作台/%s" % (args.name or pid),
        "data_env": "MOSHAN_%s_DIR" % pid.upper().replace("-", "_"),
        "url": "",
    })
    m["dev"]["port"] = m["port"]
    m["url"] = "http://127.0.0.1:%d/" % m["port"]
    mf.write_text(json.dumps(m, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    # 模板里「模板」两个字要换掉，否则新插件第一页还写着「插件模板」
    for f in ("app.py", "README.md"):
        q = dst / f
        if q.exists():
            q.write_text(q.read_text(encoding="utf-8")
                         .replace("插件模板", m["name"]).replace("模板插件", m["name"]),
                         encoding="utf-8")
    say("✓ %s" % rel(dst))
    say("  改 plugin.json 的 summary，再 `pluginctl run %s` 看它起来" % pid)
    return 0


def _cmd_script_info(cmd: Path) -> tuple[str, str]:
    """`.command` 里真正的程序在哪，返回 (猜出来的 id, 路径说明)。

    启动脚本都是 `CUNTU="/Users/…/cuntu"` + `"${PY}" "${GAL}" --serve` 这种写法，
    直接拿正则抓路径只能抓到 `/media.py` 这种半截。所以先把脚本里的 `X="…"`
    赋值读进来、展开 `${X}`，再从展开后的文本里捞 .py —— 这样得到的
    `/Users/pamphile/Documents/cuntu/gallery.py` 才是指得过去的路径，
    它的文件名也就是这个插件该有的 id（gallery，而不是「看图」）。
    """
    try:
        txt = cmd.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return "", ""
    env = dict(re.findall(r'^\s*([A-Za-z_][A-Za-z0-9_]*)="([^"]*)"', txt, re.M))
    for _ in range(3):                                   # 变量套变量，展开三轮足够
        txt = re.sub(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}", lambda m: env.get(m.group(1), m.group(0)), txt)
    hits = []
    for h in re.findall(r'(/[^"\s;|)]*?\.py)', txt):
        if h not in hits and "/.venv/" not in h:
            hits.append(h)
    if not hits:
        return "", ""
    first = Path(hits[0])
    guess = first.stem.lower().replace("_srv", "").replace("_server", "")
    # 有些目录名比文件名更像 id（gallery.py 在 04-存图 下也叫 gallery），先信文件名
    return guess, " → ".join(hits[:2])


def cmd_inventory(args) -> int:
    """把本机现有插件盘一遍，写 plugins/INVENTORY.md。

    这是「重新梳理」的账本：每个插件现在住在哪、代码是不是在它自己目录里、
    能不能直接收养进仓库。不是自动搬家 —— 搬家要先看清依赖。
    """
    rows = []
    repo_ids = {str(p["m"].get("id")) for p in all_plugins()}

    # ① 已装插件包（_插件/<id>）
    for d in sorted((MOSHAN_HOME / "_插件").glob("*")):
        if not d.is_dir() or d.name.startswith("."):
            continue
        mf = d / "plugin.json"
        m = {}
        if mf.exists():
            try:
                m = json.loads(mf.read_text(encoding="utf-8"))
            except Exception:                            # noqa: BLE001
                m = {}
        pid = str(m.get("id") or d.name)
        pys = [f.name for f in d.glob("*.py")]
        verdict = "在仓库" if pid in repo_ids else (
            "可直接收养" if len(pys) > 1 and not any(f.name == "launch.py" for f in d.glob("*.py"))
            else "要连带依赖一起搬")
        rows.append({
            "id": pid, "name": m.get("name") or pid, "where": "`_插件/%s`" % d.name,
            "files": "%d 个 py" % len(pys) if pys else "无 py",
            "verdict": verdict,
            "note": (m.get("note") or m.get("summary") or "")[:40],
        })

    # ② 数据目录里的 .command（自建插件的老形态：代码在 cuntu，目录里只有一个启动脚本）
    seen = {r["id"] for r in rows}
    for d in sorted(MOSHAN_HOME.glob("*/")):
        for cmd in sorted(d.glob("_*.command")):
            guess, target = _cmd_script_info(cmd)
            pid = guess or cmd.stem.lstrip("_")
            if pid in seen:
                continue                                 # 和上面某一条是同一个东西，别报两遍
            seen.add(pid)
            rows.append({
                "id": pid, "name": cmd.stem.lstrip("_"), "where": "`%s/%s`" % (d.name, cmd.name),
                "files": "只有启动脚本",
                "verdict": "在仓库" if pid in repo_ids else "代码在别处，要连带依赖搬",
                "note": (target or "脚本里写死了路径")[:64],
            })

    out = [
        "# 本机插件清单",
        "",
        "由 `python3 tools/pluginctl.py inventory` 生成（%s）。" % now(),
        "",
        "「可直接收养」= 代码就在插件目录里，复制进 `plugins/<分类>/` 补一份",
        "`plugin.json` 与 `run.py` 就能跑；「代码在别处」= 目录里只有一个指向别处的",
        "启动脚本，搬之前要先把依赖一起理出来。",
        "",
        "| id | 名字 | 现在住在哪 | 代码 | 判断 | 说明 |",
        "|---|---|---|---|---|---|",
    ]
    for r in rows:
        out.append("| `%s` | %s | %s | %s | %s | %s |" % (
            r["id"], r["name"], r["where"], r["files"], r["verdict"], r["note"]))
    out.append("")
    (PLUGINS / "INVENTORY.md").write_text("\n".join(out), encoding="utf-8")

    say("✓ %s  %d 条" % (rel(PLUGINS / "INVENTORY.md"), len(rows)))
    for r in rows:
        say("  %-14s %-12s %s" % (r["id"], r["verdict"], r["where"]))
    return 0


# ---------------------------------------------------------------- main

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="pluginctl", description="墨山插件仓库工具")
    sub = ap.add_subparsers(dest="cmd")

    p = sub.add_parser("list", help="列出仓库里的插件")
    p.set_defaults(fn=cmd_list)

    p = sub.add_parser("check", help="按规则体检")
    p.add_argument("ids", nargs="*")
    p.set_defaults(fn=cmd_check)

    for name, fn, hlp in (("run", cmd_run, "前台跑（Ctrl-C 停）"),
                          ("start", cmd_start, "后台跑，打印地址"),
                          ("stop", cmd_stop, "停掉后台那份")):
        p = sub.add_parser(name, help=hlp)
        p.add_argument("id")
        p.add_argument("--lane", choices=LANES, default="dev",
                       help="dev=装配台测试那份（默认）；live=中台正式那份")
        if name != "stop":
            p.add_argument("--port", type=int)
            p.add_argument("--data")
            p.add_argument("--timeout", type=int, default=20)
        p.set_defaults(fn=fn)

    p = sub.add_parser("install", help="装一份到某个基座（默认从 GitHub 拉）")
    p.add_argument("id")
    p.add_argument("--lane", choices=LANES, default="dev",
                   help="dev=装配台自己那份；live=中台那份")
    p.add_argument("--from", dest="source", choices=("github", "pack", "dir"), default="github",
                   help="github=从仓库 main 拉（默认）；pack=本地包；dir=本机仓库源码")
    p.add_argument("--path", help="--from pack 给包路径；--from dir 给源码目录")
    p.add_argument("--refresh", action="store_true", help="忽略 5 分钟缓存，重新拉 GitHub")
    p.set_defaults(fn=cmd_install)

    p = sub.add_parser("pack", help="打 .moshanplug")
    p.add_argument("ids", nargs="*")
    p.set_defaults(fn=cmd_pack)

    p = sub.add_parser("index", help="重生成 catalog.json / store.js / app 数据")
    p.add_argument("--repack", action="store_true", help="已有包也重打")
    p.set_defaults(fn=cmd_index)

    p = sub.add_parser("new", help="从模板新建")
    p.add_argument("id")
    p.add_argument("--name")
    p.add_argument("--category", default="workbench", choices=CAT_IDS)
    p.add_argument("--summary")
    p.add_argument("--port", type=int)
    p.set_defaults(fn=cmd_new)

    p = sub.add_parser("inventory", help="盘点本机现有插件，写 INVENTORY.md")
    p.set_defaults(fn=cmd_inventory)

    args = ap.parse_args(argv)
    if not getattr(args, "fn", None):
        ap.print_help()
        return 0
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
