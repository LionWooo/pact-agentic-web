#!/usr/bin/env python3
"""Pact demo server.

Serves the caller site (Pact Desk) and the two peer agentic sites, either from
one origin (default) or from three separate origins (--cross-origin), so the
browser boundary in the demo is a real one.

    python3 serve.py                 # http://127.0.0.1:8080
    python3 serve.py --cross-origin  # desk :8080, pharmacy :8081, courier :8082

Every response carries Access-Control-Allow-Origin: *, because the published
agent files of an agentic site MUST be readable by other origins (spec 3.3).
No third-party packages: standard library only.
"""
import argparse
import http.server
import mimetypes
import os
import socketserver
import threading

ROOT = os.path.dirname(os.path.abspath(__file__))

mimetypes.add_type("application/json", ".json")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("image/svg+xml", ".svg")

CORS_FILES = (".json", ".js", ".mjs", ".html", ".svg", ".txt", ".md")


class Handler(http.server.SimpleHTTPRequestHandler):
    prefix = ""

    def translate_path(self, path):
        # The desk serves the repo root. A peer origin serves its own folder as
        # that origin's root, so http://127.0.0.1:8081/agent-manifest.json is
        # pact/peers/pharmacy/agent-manifest.json.
        clean = path.split("?", 1)[0].split("#", 1)[0]
        if self.prefix:
            clean = self.prefix.rstrip("/") + clean
        return super().translate_path(clean)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        if os.environ.get("PACT_QUIET") != "1":
            super().log_message(fmt, *args)


def make_handler(prefix=""):
    return type("BoundHandler", (Handler,), {"prefix": prefix, "directory": ROOT})


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def serve(port, prefix, label):
    handler = make_handler(prefix)
    httpd = Server(("127.0.0.1", port), handler)
    print(f"  {label:<10} http://127.0.0.1:{port}{prefix or '/'}")
    httpd.serve_forever()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--cross-origin", action="store_true")
    args = ap.parse_args()

    print("Pact demo server (stdlib, CORS on every file)")
    threads = [threading.Thread(target=serve, args=(args.port, "", "desk"), daemon=True)]
    if args.cross_origin:
        threads.append(threading.Thread(target=serve, args=(args.port + 1, "/peers/pharmacy", "pharmacy"), daemon=True))
        threads.append(threading.Thread(target=serve, args=(args.port + 2, "/peers/courier", "courier"), daemon=True))
        url = (f"http://127.0.0.1:{args.port}/?peerPharmacy=http://127.0.0.1:{args.port + 1}/"
               f"&peerCourier=http://127.0.0.1:{args.port + 2}/")
        print(f"\nOpen the desk with peers on their own origins:\n  {url}\n")
    else:
        print(f"\nOpen: http://127.0.0.1:{args.port}/\n")
    for t in threads:
        t.start()
    for t in threads:
        t.join()


if __name__ == "__main__":
    main()
