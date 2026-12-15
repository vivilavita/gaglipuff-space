"""Local preview server. Never caches (edits show on reload) and lets the tagging page save.

Usage: python3 tools/serve.py
  site:     http://127.0.0.1:8765
  tagging:  http://127.0.0.1:8765/tools/tag.html
Only listens on this computer (127.0.0.1).
"""
import http.server, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
SAVE = {"/api/works": "assets/works.json", "/api/series": "assets/series.json"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self):
        path = SAVE.get(self.path)
        if not path:
            self.send_error(404); return
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            data = json.loads(body)
            assert isinstance(data, list)
        except Exception:
            self.send_error(400, "not a JSON list"); return
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=1, ensure_ascii=False)
        self.send_response(200); self.end_headers(); self.wfile.write(b"saved")


try:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), Handler)
except OSError:
    raise SystemExit("Port 8765 is already in use: the preview server is probably already running.\n"
                     "Just open http://127.0.0.1:8765 (or stop the other one first).")
print("Serving on http://127.0.0.1:8765  (tagging: http://127.0.0.1:8765/tools/tag.html)  Ctrl+C to stop")
server.serve_forever()
