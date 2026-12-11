#!/usr/bin/env python3
"""Measure Portly resource, bundle, SSE, and CPU reading metrics into JSON."""

import argparse
import gzip
import json
import os
import random
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import psutil
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))

from portly.backend import auth  # noqa: E402
from portly.backend.store import Store  # noqa: E402


def get_free_port() -> int:
    for _ in range(100):
        port = random.randint(18000, 35000)
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError("Could not find free port")


def measure_eager_bundle_gzip_kb() -> tuple[float, float]:
    dist_dir = REPO_ROOT / "portly" / "frontend" / "dist"
    index_html = (dist_dir / "index.html").read_text(encoding="utf-8")
    js_paths = sorted(set(re.findall(r'href="(/assets/[^"]+\.js)"|src="(/assets/[^"]+\.js)"', index_html)))
    flat_js = [a or b for a, b in js_paths]
    css_paths = sorted(set(re.findall(r'href="(/assets/[^"]+\.css)"', index_html)))

    def sum_gzip_kb(rels: list[str]) -> float:
        total = 0
        for rel in rels:
            fp = dist_dir / rel.lstrip("/")
            if fp.is_file():
                total += len(gzip.compress(fp.read_bytes(), compresslevel=9))
        return round(total / 1024.0, 2)

    return sum_gzip_kb(flat_js), sum_gzip_kb(css_paths)


def run_measurements(sample_sec: int = 60) -> dict:
    js_gzip_kb, css_gzip_kb = measure_eager_bundle_gzip_kb()
    port = get_free_port()
    token = "perf_baseline_admin_token_123456"

    with tempfile.TemporaryDirectory(prefix="portly_perf_") as tmpdir:
        db_path = os.path.join(tmpdir, "portly.db")
        s = Store(db_path=db_path)
        s.create_user("u_perf", "admin", auth.hash_password("Password1234!"), role="admin")
        s.save_session(token, "u_perf", "admin", "admin", time.time() + 86400)
        s.upsert_custom_app(app_id="perf_seed", name="Perf Seed App", host="127.0.0.1", port=59998)

        env = os.environ.copy()
        env["PORTLY_DATA_DIR"] = tmpdir
        env["PORTLY_PORT"] = str(port)
        env["PORTLY_HOST"] = "127.0.0.1"
        env["PORTLY_MODE"] = "desktop"
        env.pop("PORTLY_TESTING", None)

        cmd = [str(REPO_ROOT / ".venv" / "bin" / "python"), "-m", "portly", "run", "--port", str(port), "--host", "127.0.0.1"]
        proc = subprocess.Popen(cmd, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        try:
            ready = False
            t0 = time.time()
            while time.time() - t0 < 25:
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                        ready = True
                        break
                except OSError:
                    time.sleep(0.3)
            if not ready:
                raise RuntimeError(f"Portly failed to start on {port}")

            # Allow initial discovery/startup to settle before measuring idle
            time.sleep(5)
            p = psutil.Process(proc.pid)
            p.cpu_percent(interval=None)
            c1 = p.cpu_percent(interval=min(30, max(5, sample_sec // 2)))
            c2 = p.cpu_percent(interval=min(30, max(5, sample_sec // 2)))
            backend_idle_cpu_pct = round((c1 + c2) / 2.0, 2)
            backend_idle_rss_mb = round(p.memory_info().rss / (1024 * 1024), 2)

            # Sample 20 /api/stats CPU readings 1s apart
            cpu_samples: list[float] = []
            for _ in range(20):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/api/stats",
                    headers={"Cookie": f"portly_session={token}"},
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                    cpu_obj = data.get("cpu") or {}
                    val = cpu_obj.get("percent")
                    if val is not None:
                        cpu_samples.append(float(val))
                time.sleep(1.0)

            # Playwright SSE & hidden-tab telemetry audit
            init_js = """
            (() => {
              window.__sseStats = { snapshots: 0, stats: 0, other: 0, bytes: 0, openCalls: 0, closeCalls: 0 };
              const OrigES = window.EventSource;
              window.EventSource = function(url, cfg) {
                window.__sseStats.openCalls += 1;
                const es = new OrigES(url, cfg);
                const origClose = es.close.bind(es);
                es.close = () => { window.__sseStats.closeCalls += 1; return origClose(); };
                es.addEventListener('snapshot', (e) => {
                  window.__sseStats.snapshots += 1;
                  window.__sseStats.bytes += (e.data || '').length;
                });
                es.addEventListener('stats', (e) => {
                  window.__sseStats.stats += 1;
                  window.__sseStats.bytes += (e.data || '').length;
                });
                es.addEventListener('message', (e) => {
                  window.__sseStats.other += 1;
                  window.__sseStats.bytes += (e.data || '').length;
                });
                return es;
              };
              window.EventSource.prototype = OrigES.prototype;
            })();
            """

            with sync_playwright() as pw:
                exe = "/usr/bin/chromium" if os.path.isfile("/usr/bin/chromium") else None
                launch_kw = {"headless": True, "args": ["--no-sandbox", "--explicitly-allowed-ports=1-65535"]}
                if exe:
                    launch_kw["executable_path"] = exe
                browser = pw.chromium.launch(**launch_kw)
                ctx = browser.new_context(viewport={"width": 1440, "height": 900})
                ctx.add_cookies([{"name": "portly_session", "value": token, "url": f"http://127.0.0.1:{port}"}])
                ctx.add_init_script(init_js)
                page = ctx.new_page()
                page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded")
                page.wait_for_timeout(3000)

                # Reset counters after initial snapshot
                page.evaluate("window.__sseStats = { snapshots: 0, stats: 0, other: 0, bytes: 0, openCalls: window.__sseStats.openCalls, closeCalls: window.__sseStats.closeCalls };")
                page.wait_for_timeout(sample_sec * 1000)
                vis_stats = page.evaluate("window.__sseStats")

                # Simulate hidden tab
                page.evaluate("""() => {
                  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
                  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
                  document.dispatchEvent(new Event('visibilitychange'));
                  window.__sseStats = { snapshots: 0, stats: 0, other: 0, bytes: 0, openCalls: window.__sseStats.openCalls, closeCalls: window.__sseStats.closeCalls };
                }""")
                page.wait_for_timeout(sample_sec * 1000)
                hid_stats = page.evaluate("window.__sseStats")
                browser.close()

            scale = 60.0 / float(sample_sec)
            return {
                "backend_idle_rss_mb": backend_idle_rss_mb,
                "backend_idle_cpu_pct": backend_idle_cpu_pct,
                "js_gzip_kb": js_gzip_kb,
                "css_gzip_kb": css_gzip_kb,
                "sse_snapshot_events_per_min_idle": round(vis_stats["snapshots"] * scale, 2),
                "sse_stats_events_per_min_idle": round(vis_stats["stats"] * scale, 2),
                "sse_bytes_per_min_idle": int(round(vis_stats["bytes"] * scale)),
                "hidden_tab_updates_per_min": round((hid_stats["snapshots"] + hid_stats["stats"] + hid_stats["other"]) * scale, 2),
                "lighthouse_mobile_perf": None if shutil.which("lighthouse") is None else None,
                "cpu_reading_samples": cpu_samples,
            }
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--sample-sec", type=int, default=60)
    args = ap.parse_args()
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    data = run_measurements(sample_sec=args.sample_sec)
    out_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
