#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""股权项目台 · 运行时入口（墨山插件，kind=single）

它不调任何模型：资料抽取在对话里完成，抽好的 deal.json 从这里进去，
出来的是网页视图和一份能直接交给风控的 Word。所以它离线可跑、零网络权限。

  python3 rivet.py --serve --no-open            # 由中台拉起
  python3 rivet.py --render <deal-id> --out x.docx   # 命令行导出，用于自检
"""

import argparse
import base64
import datetime
import json
import os
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from core import check, ingest as ingest_mod, mapper, render, store  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.join(HERE, "ui", "index.html")
STARTED = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
LOCK = threading.Lock()


def cards_payload():
    deals = store.list_deals()
    pending = sum(d.get("pending", 0) for d in deals)
    status = "ok"
    message = ""
    if pending:
        status = "warn"
        message = "%d 项待确认或冲突" % pending
    newest = deals[0]["updated_at"] if deals else STARTED
    return {
        "cards": [{
            "id": "deal-desk",
            "plugin": "equity-desk",
            "title": "股权项目台",
            "subtitle": deals[0]["name"] if deals else "还没有项目",
            "value": len(deals),
            "unit": "个项目",
            "status": status,
            "message": message,
            "updated_at": newest,
            "link": "/",
            "actions": [{"id": "open", "label": "打开", "method": "GET", "path": "/"}],
        }]
    }


def deal_summary(deal):
    issues = check.run(deal)
    return {
        "id": deal.get("id"),
        "name": store.dig(deal, "company.name") or deal.get("id"),
        "updated_at": deal.get("updated_at", ""),
        "counts": {
            "error": sum(1 for i in issues if i["level"] == "error"),
            "warn": sum(1 for i in issues if i["level"] == "warn"),
            "pending": len(deal.get("pending") or []),
        },
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "rivet/0.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[rivet] %s\n" % (fmt % args))

    # ---------- 响应工具 ----------

    def send_json(self, obj, code=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def send_text(self, text, code=200, ctype="text/plain; charset=utf-8"):
        raw = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not n:
            return {}
        raw = self.rfile.read(n)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    # ---------- 路由 ----------

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ("/", "/index.html"):
            with open(UI, encoding="utf-8") as f:
                return self.send_text(f.read(), ctype="text/html; charset=utf-8")
        if path == "/api/ping":
            return self.send_text("ok")
        if path == "/api/cards":
            return self.send_json(cards_payload())
        if path == "/api/views":
            return self.send_json({"views": render.list_views()})
        if path.startswith("/api/views/"):
            vid = urllib.parse.unquote(path[len("/api/views/"):]).strip("/")
            try:
                return self.send_json({"view": render.load_view(vid)})
            except FileNotFoundError:
                return self.send_json({"error": "no view"}, 404)
        if path == "/api/deals":
            return self.send_json({"deals": store.list_deals()})
        if path == "/api/meta":
            return self.send_json({
                "plugin": "equity-desk",
                "data_dir": store.data_dir(),
                "started_at": STARTED,
                "views": render.list_views(),
                "python": sys.version.split()[0],
            })
        if path.startswith("/api/deals/"):
            rest = path[len("/api/deals/"):].strip("/").split("/")
            deal = store.get(urllib.parse.unquote(rest[0]))
            if not deal:
                return self.send_json({"error": "not found"}, 404)
            if len(rest) == 1:
                return self.send_json({"deal": deal, "issues": check.run(deal)})
            if rest[1] == "issues":
                return self.send_json({"issues": check.run(deal)})
        if path.startswith("/files/"):
            name = urllib.parse.unquote(path[len("/files/"):])
            target = os.path.join(store.exports_dir(), os.path.basename(name))
            if not os.path.exists(target):
                return self.send_json({"error": "not found"}, 404)
            with open(target, "rb") as f:
                raw = f.read()
            self.send_response(200)
            self.send_header("Content-Type",
                             "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                             if target.endswith(".docx") else "application/octet-stream")
            self.send_header("Content-Disposition",
                             "attachment; filename*=UTF-8''%s" % urllib.parse.quote(os.path.basename(target)))
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self.send_json({"error": "no route", "path": path}, 404)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        data = self.body()

        if path == "/api/deals":
            deal = data.get("deal") if isinstance(data, dict) and "deal" in data else data
            if not isinstance(deal, dict) or not deal:
                return self.send_json({"error": "空的 deal"}, 400)
            with LOCK:
                did, saved = store.save(deal, deal.get("id") or None)
            return self.send_json({"id": did, "path": saved})

        if path.startswith("/api/deals/"):
            rest = path[len("/api/deals/"):].strip("/").split("/")
            did = urllib.parse.unquote(rest[0])
            deal = store.get(did)
            if not deal:
                return self.send_json({"error": "not found"}, 404)
            if len(rest) == 2 and rest[1] == "export":
                return self.export(deal, data)
            if len(rest) == 2 and rest[1] == "patch":
                return self.patch(deal, data)

        if path == "/api/ingest":
            return self.ingest(data)

        if path == "/api/ingest/apply":
            return self.apply_fill(data)

        if path == "/api/sample":
            n = store.seed_from_samples()
            return self.send_json({"imported": n})

        if path == "/api/reveal":
            target = store.data_dir()
            if sys.platform == "darwin":
                os.system('open "%s"' % target)
            return self.send_json({"opened": target})

        self.send_json({"error": "no route", "path": path}, 404)

    def do_PATCH(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/deals/"):
            rest = path[len("/api/deals/"):].strip("/").split("/")
            deal = store.get(urllib.parse.unquote(rest[0]))
            if not deal:
                return self.send_json({"error": "not found"}, 404)
            return self.patch(deal, self.body())
        self.send_json({"error": "no route"}, 404)

    def do_DELETE(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/deals/"):
            did = urllib.parse.unquote(path[len("/api/deals/"):].strip("/"))
            return self.send_json({"deleted": store.delete(did)})
        self.send_json({"error": "no route"}, 404)

    # ---------- 动作 ----------

    def patch(self, deal, data):
        changes = data.get("changes")
        if not changes and data.get("path"):
            changes = {data["path"]: data.get("value")}
        if not changes:
            return self.send_json({"error": "没有要改的字段"}, 400)
        for p, v in changes.items():
            store.poke(deal, p, v)
            store.mark_manual(deal, p)
        with LOCK:
            store.save(deal, deal.get("id"))
        return self.send_json({"deal": deal, "issues": check.run(deal)})

    def ingest(self, data):
        name = (data or {}).get("filename") or "未命名"
        try:
            raw = base64.b64decode((data or {}).get("b64") or "")
        except Exception:
            return self.send_json({"error": "文件内容传输不完整"}, 400)
        if not raw:
            return self.send_json({"error": "没有收到文件内容"}, 400)
        try:
            doc = ingest_mod.parse(name, raw)
        except ingest_mod.IngestError as ex:
            return self.send_json({"error": str(ex)}, 400)
        view = render.load_view((data or {}).get("view") or "registration")
        deal = store.get((data or {}).get("deal_id")) if (data or {}).get("deal_id") else None
        try:
            p = mapper.plan(doc, view, deal)
        except Exception as ex:
            return self.send_json({"error": "%s: %s" % (type(ex).__name__, ex)}, 500)
        return self.send_json({"plan": p, "deal_id": deal.get("id") if deal else None})

    def apply_fill(self, data):
        data = data or {}
        src = data.get("file") or ""
        values = {}
        for f in data.get("fields") or []:
            values[f["path"]] = {"value": f.get("value"), "score": f.get("score"),
                                 "locator": f.get("locator", ""), "quote": f.get("quote", ""),
                                 "file": src}
        for t in data.get("tables") or []:
            for k, v in (t.get("sets") or {}).items():
                values[k] = {"value": v, "score": t.get("score"),
                             "locator": t.get("locator", ""),
                             "quote": t.get("title", ""), "file": src}
        if not values:
            return self.send_json({"error": "没有勾选任何内容"}, 400)

        did = data.get("deal_id")
        deal = store.get(did) if did else None
        created = deal is None
        if created:
            deal = store.blank()
        filled = store.fill(deal, values, {"file": src})

        view = render.load_view(data.get("view") or "registration")
        if created:
            name = store.dig(deal, "company.name") or ""
            did = store.safe_id(name, store.dig(deal, "company.founded"))
            base, n = did, 2
            while store.get(did):
                did = "%s-%d" % (base, n)
                n += 1
            deal["pending"] = mapper.empty_paths(view, deal)
            deal["gaps"] = [{"field": p, "reason": "资料里没有这一项"} for p in deal["pending"]]
        else:
            deal["pending"] = [p for p in (deal.get("pending") or [])
                               if store.dig(deal, p) in (None, "", [], {})]
        with LOCK:
            did, _ = store.save(deal, did)
        return self.send_json({"id": did, "created": created, "filled": len(filled),
                               "deal": deal, "issues": check.run(deal)})

    def export(self, deal, data):
        view_id = (data or {}).get("view") or "registration"
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
        company = str(store.dig(deal, "company.name") or deal.get("id") or "deal")
        name = "%s-%s-%s.docx" % (company, view_id, stamp)
        name = "".join(c for c in name if c not in '\\/:*?"<>|')
        target = os.path.join(store.exports_dir(), name)
        try:
            info = render.render(deal, view_id, target)
        except Exception as ex:
            return self.send_json({"error": "%s: %s" % (type(ex).__name__, ex)}, 500)
        return self.send_json({
            "file": name,
            "url": "/files/" + urllib.parse.quote(name),
            "pending_in_view": info["pending_in_view"],
        })


def main(argv):
    ap = argparse.ArgumentParser(description="股权项目台")
    ap.add_argument("--serve", action="store_true")
    ap.add_argument("--no-open", action="store_true")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--render")
    ap.add_argument("--out", default="")
    ap.add_argument("--view", default="registration")
    args = ap.parse_args(argv)

    if args.render:
        deal = store.get(args.render)
        if not deal:
            print("✗ 没有这个项目：%s" % args.render)
            print("  现有：" + "、".join(d["id"] for d in store.list_deals()) or "（空）")
            return 1
        out = args.out or os.path.join(store.exports_dir(),
                                       "%s-%s.docx" % (args.render, args.view))
        info = render.render(deal, args.view, out)
        print("✓ %s（%.1f KB）" % (out, os.path.getsize(out) / 1024.0))
        if info["pending_in_view"]:
            print("  视图内含待补字段：%s" % "、".join(info["pending_in_view"]))
        return 0

    store.seed_from_samples()
    port = args.port or int(os.environ.get("MOSHAN_PORT") or os.environ.get("PORT") or 8795)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print("股权项目台 → http://127.0.0.1:%d  数据目录 %s" % (port, store.data_dir()))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
