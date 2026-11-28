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
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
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
CATS = [
    ("workbench", "工作台"),
    ("collect", "收集"),
    ("read", "阅读"),
    ("media", "影音"),
    ("create", "创作"),
    ("dev", "开发"),
    ("life", "生活"),
    ("sys", "系统"),
]
CAT_IDS = [c for c, _ in CATS]
CAT_NAME = dict(CATS)

ID_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
REQUIRED = ("schema", "id", "name", "version", "summary", "category", "entry", "port")
SKIP_DIRS = {"__pycache__", ".git", ".svn", "node_modules", ".dev", ".history"}

PAGES = "https://blackinkvc.github.io/moshan-assembly"
REPO_URL = "https://github.com/blackinkvc/moshan-assembly"

# 数据根：中台的东西都在这儿。装配台只是读，不写。
MOSHAN_HOME = Path(os.environ.get("MOSHAN_HOME") or (Path.home() / "Documents/Moshan"))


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


def free_port(lo=8890, hi=8999) -> int:
    for p in range(lo, hi + 1):
        if not port_busy(p):
            return p
    raise SystemExit("%d-%d 全被占了" % (lo, hi))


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
        bad.append("category 不在八个分类里：%s" % ", ".join(CAT_IDS))
    entry = str(m.get("entry") or "")
    if entry and not (d / entry).exists():
        bad.append("entry 指向的文件不存在：%s" % entry)
    app = m.get("app") or []
    if entry == "run.py":
        if not isinstance(app, list) or not app:
            bad.append("用 run.py 时必须写 app（真正要执行的命令）")
        elif not app[0].endswith(".py") and not (d / app[0]).exists():
            bad.append("app[0] 既不是 .py 也不在本目录：%s" % app[0])
    else:
        bad.append("entry 应写 run.py（见 docs/PLUGIN-WORKFLOW.md 第 3 节）")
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

def dev_env(p: dict, port: int | None, data: str | None, mode: str) -> dict:
    env = os.environ.copy()
    env["MOSHAN_MODE"] = mode
    if port:
        env["MOSHAN_PORT"] = str(port)
    if data:
        env["MOSHAN_DATA_DIR"] = str(Path(data).expanduser())
    return env


def pid_file(pid: str) -> Path:
    return DEV / (pid + ".json")


def cmd_run(args) -> int:
    """前台跑。Ctrl-C 直接到插件进程（这里 exec 掉 run.py，中间不隔一层）。"""
    p = find(args.id)
    port = args.port or free_port()
    env = dev_env(p, port, args.data, "dev")
    m = p["m"]
    say("→ %s v%s  %s  %s" % (m.get("id"), m.get("version"), p["path"], "http://127.0.0.1:%d/" % port))
    if m.get("ping"):
        say("  ping %s   （Ctrl-C 停）" % m["ping"])
    os.chdir(p["dir"])
    os.execvpe(sys.executable, [sys.executable, "run.py"], env)
    return 0


def cmd_start(args) -> int:
    """后台跑，写完 pid 文件再返回。装配台点「运行测试」走这条。"""
    p = find(args.id)
    m = p["m"]
    pid = str(m.get("id") or p["dir"].name)
    running = pid_file(pid)
    if running.exists():
        try:
            info = json.loads(running.read_text(encoding="utf-8"))
            if http_ok(info.get("url", "") + str(m.get("ping") or "").lstrip("/")):
                say("已经在跑：%s  pid %s" % (info["url"], info["pid"]))
                say(json.dumps(info, ensure_ascii=False))
                return 0
        except Exception:                                # noqa: BLE001
            pass
        running.unlink(missing_ok=True)

    port = args.port or free_port()
    env = dev_env(p, port, args.data, "dev")
    DEV.mkdir(parents=True, exist_ok=True)
    log = DEV / (pid + ".log")
    fh = open(log, "ab")
    fh.write(b"\n=== " + now().encode() + b" ===\n")
    fh.flush()
    proc = subprocess.Popen(
        [sys.executable, "run.py"], cwd=p["dir"], env=env,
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
        say("✗ 起不来（%.0fs）。日志 %s\n%s" % (time.time() - deadline + (args.timeout or 20), rel(log), tail))
        return 1

    info = {"id": pid, "name": m.get("name"), "pid": proc.pid, "port": port,
            "url": url, "path": p["path"], "log": rel(log), "at": now()}
    running.write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    say("✓ %s 已起   %s   pid %d" % (pid, url, proc.pid))
    say(json.dumps(info, ensure_ascii=False))
    return 0


def cmd_stop(args) -> int:
    p = find(args.id)
    pid = str(p["m"].get("id") or p["dir"].name)
    f = pid_file(pid)
    if not f.exists():
        say("没有在跑的记录（%s）" % rel(f))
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
    say("✓ %s 已停（端口 %s）" % (pid, info.get("port")))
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
            "data_default": m.get("data_default") or "",
            "tags": (m.get("store") or {}).get("tags") or [],
            "shots": [rel(p["dir"] / s) for s in ((m.get("store") or {}).get("shots") or [])],
            "pack": "%s/plugins/_packs/%s" % (PAGES, pk_info["file"].name),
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

    # Pages 服务的是 pub 分支（publish/ 那个 worktree），不是 main。索引和包得同时
    # 落到那边，否则中台点开「仓库」看到的是 404 —— 而 main 上明明有。
    pub = ROOT / "publish"
    if pub.is_dir():
        d = pub / "plugins"
        (d / "_packs").mkdir(parents=True, exist_ok=True)
        (d / "store.js").write_text(store_js, encoding="utf-8")
        (d / "catalog.json").write_text(
            json.dumps(catalog, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        for e in entries:
            src = PACKS / e["pack"].rsplit("/", 1)[-1]
            if src.exists():
                shutil.copy2(src, d / "_packs" / src.name)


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
        if name != "stop":
            p.add_argument("--port", type=int)
            p.add_argument("--data")
            p.add_argument("--timeout", type=int, default=20)
        p.set_defaults(fn=fn)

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
