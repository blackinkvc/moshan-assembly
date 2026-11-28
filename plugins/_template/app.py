#!/usr/bin/env python3
"""模板插件的正文：一个能跑的最小服务。

它的用途不是「有用」，是**证明这套约定是对的**：
端口从环境变量来、数据目录从环境变量来、`/api/ping` 一定在。
新插件照这个骨架改，中台和装配台就都能跑起来。
"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("MOSHAN_PORT") or 8899)
MODE = os.environ.get("MOSHAN_MODE") or "installed"
DATA = Path(os.environ.get("MOSHAN_DATA_DIR") or Path.home() / "Documents/Moshan/09-个人工作台/插件模板")


class H(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, ctype="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):                                   # noqa: N802
        if self.path.startswith("/api/ping"):
            self._send(200, json.dumps({"ok": True, "mode": MODE}).encode())
            return
        if self.path.startswith("/api/info"):
            self._send(200, json.dumps({
                "mode": MODE, "port": PORT, "data_dir": str(DATA),
            }, ensure_ascii=False).encode())
            return
        html = """<!doctype html><meta charset="utf-8">
<title>插件模板</title>
<style>
 body{margin:0;height:100vh;display:grid;place-items:center;background:#faf9f6;
      font:14px/1.7 -apple-system,'PingFang SC',system-ui,sans-serif;color:#2b2b28}
 .c{width:min(520px,88vw)}
 h1{margin:0 0 6px;font-size:19px;font-weight:600}
 p{margin:0 0 14px;color:#6b6b64}
 code{background:#fff;border:1px solid #e6e3dc;border-radius:5px;padding:1px 5px;font-size:12.5px}
 dl{display:grid;grid-template-columns:72px 1fr;gap:6px 12px;font-size:13px;
    background:#fff;border:1px solid #e6e3dc;border-radius:10px;padding:14px 16px}
 dt{color:#8a8a82}
</style>
<div class=c>
 <h1>插件模板</h1>
 <p>这一页能打开，说明端口、数据目录、启动方式三件都对了。</p>
 <dl>
   <dt>模式</dt><dd>%s</dd>
   <dt>端口</dt><dd>%d</dd>
   <dt>数据</dt><dd><code>%s</code></dd>
 </dl>
</div>""" % (MODE, PORT, DATA)
        self._send(200, html.encode(), "text/html; charset=utf-8")

    def log_message(self, *a):                          # 别把每行请求都打到中台日志里
        pass


if __name__ == "__main__":
    DATA.mkdir(parents=True, exist_ok=True)
    print("插件模板 · %s · http://127.0.0.1:%d/" % (MODE, PORT), flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
