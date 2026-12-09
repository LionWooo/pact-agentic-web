#!/usr/bin/env python3
"""Headless runner for the browser suite in tests/tests.js.

    python3 tests/run.py                 # one origin, port 8080
    python3 tests/run.py --cross-origin  # three origins (desk 8080, peers 8081/8082)

The suite itself is the page a visitor can open (`/tests/index.html`); this
script only starts the real server, loads that page, waits for the summary and
fails on any console error, page error or failed request. That is what makes
"24/24, zero console errors" a command instead of a claim.

No third-party packages except Playwright, which the published checks already
use for the screenshots.
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cross-origin", action="store_true")
    ap.add_argument("--port", type=int, default=8080)
    args = ap.parse_args()

    env = dict(os.environ)
    # On this machine Chromium needs its shared libraries from /workspace/.libs.
    for libs in ("/workspace/.libs/usr/lib/x86_64-linux-gnu",
                 "/workspace/.libs/lib/x86_64-linux-gnu"):
        if os.path.isdir(libs):
            env["LD_LIBRARY_PATH"] = libs + ":" + env.get("LD_LIBRARY_PATH", "")
    os.environ.update(env)

    cmd = [sys.executable, "serve.py", "--port", str(args.port)]
    if args.cross_origin:
        cmd.append("--cross-origin")
    server = subprocess.Popen(cmd, cwd=ROOT, env=env,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{args.port}/tests/index.html"
    mode = "three origins" if args.cross_origin else "one origin"
    try:
        time.sleep(1.2)
        errors: list[str] = []
        with sync_playwright() as play:
            browser = play.chromium.launch()
            page = browser.new_page()
            page.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(f"page: {e}"))
            page.on("requestfailed", lambda r: errors.append(f"request: {r.url} {r.failure}"))
            page.goto(url, wait_until="load")
            page.wait_for_function("window.__pactChecks !== undefined", timeout=30000)
            result = page.evaluate("window.__pactChecks")
            if args.cross_origin:
                # The boundary is only real if the peers answer from other ports.
                for port in (args.port + 1, args.port + 2):
                    status = page.evaluate(
                        "async (u) => { const r = await fetch(u); return r.status; }",
                        f"http://127.0.0.1:{port}/agent-manifest.json")
                    print(("  ok  " if status == 200 else "  FAIL") + f" peer origin :{port} answers ({status})")
                    if status != 200:
                        errors.append(f"peer origin :{port} did not answer")
            browser.close()
    finally:
        server.terminate()
        server.wait(timeout=10)

    passed, total = result["passed"], result["total"]
    print(f"[{mode}] {passed}/{total} checks passed")
    for error in errors:
        print("  FAIL " + error)
    ok = passed == total and not errors
    print(("PASS " if ok else "FAIL ") + f"tests/run.py ({mode}) — {len(errors)} console/request errors")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
