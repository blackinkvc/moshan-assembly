#!/usr/bin/env python3
"""生成 folder-atlas 预览用的 demo 数据（读真实工作区，脱敏成结构快照）。"""
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INCLUDE_DIRS = ["plugins", "tools", "schema", "registry", "catalog", "docs", "arch", "app", "examples"]
SKIP_DIRS = {".git", "node_modules", "__pycache__", "dist", "build", ".workbuddy", "_packs", ".venv",
             "target", "vendor", "coverage", ".next", "out", "obj", "Pods", ".mypy_cache", ".pytest_cache",
             "_packs", "folder-atlas"}
SKIP_EXT = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".woff", ".woff2", ".ttf", ".ico", ".zip", ".moshanplug"}
TEXT_EXT = {".py", ".js", ".mjs", ".ts", ".tsx", ".jsx", ".html", ".htm", ".css", ".json", ".md", ".txt", ".toml", ".yaml", ".yml", ".sh", ".command"}
MAX_FILES = 300
MAX_DEPTH = 6
MAX_READ = 160_000

def is_text(ext):
    return ext in TEXT_EXT

def read_text(p):
    try:
        if os.path.getsize(p) > MAX_READ:
            with open(p, "rb") as f:
                return f.read(MAX_READ).decode("utf-8", "ignore")
        with open(p, "r", encoding="utf-8", errors="ignore") as f:
            return f.read()
    except Exception:
        return ""

PY_IMPORT = re.compile(r"^\s*(?:from\s+([\w\.]+)\s+import|import\s+([\w\.]+))", re.M)
JS_IMPORT = re.compile(r"""(?:from\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"])""")
HTML_REF = re.compile(r"""(?:src|href)\s*=\s*["']([^"'#?]+)["']""")
MD_LINK = re.compile(r"\]\(([^)\s]+\.(?:md|json|py|html))\)")

files = []
dirs = []

def walk(d, depth, rel):
    try:
        entries = sorted(os.scandir(d), key=lambda e: (not e.is_dir(), e.name.lower()))
    except Exception:
        return
    for e in entries:
        if len(files) >= MAX_FILES:
            return
        name = e.name
        r = os.path.join(rel, name) if rel else name
        if e.is_dir(follow_symlinks=False):
            if name in SKIP_DIRS or name.startswith("."):
                continue
            dirs.append({"path": r, "name": name, "type": "dir", "depth": depth + 1})
            if depth + 1 < MAX_DEPTH:
                walk(e.path, depth + 1, r)
        elif e.is_file(follow_symlinks=False):
            ext = os.path.splitext(name)[1].lower()
            try:
                st = e.stat()
            except Exception:
                continue
            item = {
                "path": r, "name": name, "type": "file", "depth": depth + 1,
                "size": st.st_size, "mtime": int(st.st_mtime), "ext": ext,
                "loc": 0, "imports": [],
            }
            if is_text(ext):
                txt = read_text(e.path)
                item["loc"] = txt.count("\n") + (1 if txt and not txt.endswith("\n") else 0)
                refs = []
                if ext == ".py":
                    for m in PY_IMPORT.finditer(txt):
                        mod = (m.group(1) or m.group(2) or "").strip()
                        if mod:
                            refs.append(mod.replace(".", "/"))
                elif ext in (".js", ".mjs", ".ts", ".tsx", ".jsx"):
                    for m in JS_IMPORT.finditer(txt):
                        ref = next((g for g in m.groups() if g), "")
                        if ref.startswith("."):
                            refs.append(ref)
                elif ext in (".html", ".htm"):
                    for m in HTML_REF.finditer(txt):
                        ref = m.group(1)
                        if not ref.startswith(("http", "//", "data:", "mailto:")):
                            refs.append(ref)
                elif ext == ".md":
                    for m in MD_LINK.finditer(txt):
                        refs.append(m.group(1))
                item["imports"] = refs[:24]
            files.append(item)

for d in INCLUDE_DIRS:
    p = os.path.join(ROOT, d)
    if os.path.isdir(p):
        dirs.append({"path": d, "name": d, "type": "dir", "depth": 1})
        walk(p, 1, d)

# 解析 import 到真实文件
paths = {f["path"] for f in files}
by_name = {}
for f in files:
    by_name.setdefault(f["name"], []).append(f["path"])

def resolve(src, ref):
    base = os.path.dirname(src)
    cands = []
    if ref.startswith("."):
        cands.append(os.path.normpath(os.path.join(base, ref)))
    else:
        cands.append(ref)
        cands.append(os.path.normpath(os.path.join(base, ref)))
    for c in list(cands):
        for suffix in ("", ".py", ".js", ".mjs", ".ts", ".html", ".md", ".json", "/index.js", "/index.ts", "/__init__.py", "/README.md"):
            p = c + suffix
            if p in paths:
                return p
    # 退化：只按后缀名唯一匹配（仅 ./x 形式，避免乱连）
    if ref.startswith("."):
        tail = ref.split("/")[-1]
        hits = [p for p in by_name.get(tail, []) if p not in (src,)]
        if len(hits) == 1:
            return hits[0]
    return None

edges = []
for f in files:
    out = []
    for ref in f["imports"]:
        t = resolve(f["path"], ref)
        if t and t != f["path"] and t not in out:
            out.append(t)
    f["imports"] = out
    for t in out:
        edges.append({"source": f["path"], "target": t, "kind": "EXTRACTED", "weight": 1})

data = {
    "root": os.path.basename(ROOT),
    "generatedAt": "2026-12-03",
    "nodes": dirs + files,
    "edges": edges,
    "meta": {"files": len(files), "dirs": len(dirs), "bytes": sum(f["size"] for f in files)},
}
out = os.path.join(os.path.dirname(__file__), "demo-data.json")
with open(out, "w", encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
print(json.dumps(data["meta"], ensure_ascii=False), "->", out, os.path.getsize(out), "bytes")
