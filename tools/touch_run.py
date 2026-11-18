#!/usr/bin/env python3
"""Web 版を本物のブラウザで開き、指でなぞる操作を 10 秒流して、エラーが出ないこととコマが回り続けることを確かめる。

  python3 tools/touch_run.py <ゲーム>

Chrome はいつも流す (無ければ飛ばす)。WebKit は macOS に入っている Safari を safaridriver で動かすので、何も入れなくてよい。
Safari は画面に窓を出すので、KEGA_WEBKIT=1 の時だけ流す。使う前に 1 度だけ `sudo safaridriver --enable` が要る。
"""

import functools
import http.server
import json
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from games import game_dir, named, shown

CHROME = os.environ.get("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
WAIT = 90
SECONDS = 10

PROBE = """<script>
(() => {
  const seen = { errors: [], frames: 0, half: 0 };
  const note = (kind, value) => seen.errors.push(kind + ": " + String(value && value.stack || value).slice(0, 300));
  addEventListener("error", (e) => note("error", e.error || e.message));
  addEventListener("unhandledrejection", (e) => note("promise", e.reason));
  const said = console.error;
  console.error = (...args) => { note("console", args.map(String).join(" ")); said.apply(console, args); };
  const raf = requestAnimationFrame;
  window.requestAnimationFrame = (f) => raf((t) => { seen.frames += 1; f(t); });
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const finish = () => fetch("/touch-run-result", { method: "POST", body: JSON.stringify(seen) });
  async function run() {
    while (!document.querySelector("#stage") || seen.frames < 5) await wait(100);
    const stage = document.querySelector("#stage");
    const box = stage.getBoundingClientRect();
    const fire = (type, x, y, buttons) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 11, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: x, clientY: y }));
    const at = (n) => [box.left + box.width * (0.5 + 0.3 * Math.cos(n / 9)), box.top + box.height * (0.5 + 0.3 * Math.sin(n / 5))];
    const steps = SECONDS * 20;
    fire("pointerdown", ...at(0), 1);
    for (let n = 1; n <= steps; n += 1) {
      fire("pointermove", ...at(n), 1);
      if (n % 40 === 0) { fire("pointerup", ...at(n), 0); fire("pointerdown", ...at(n), 1); }
      if (n === Math.floor(steps / 2)) seen.half = seen.frames;
      await wait(50);
    }
    fire("pointerup", ...at(steps), 0);
    await wait(300);
    await finish();
  }
  run().catch((e) => { note("probe", e); finish(); });
})();
</script>""".replace("SECONDS", str(SECONDS))


def serve(web, results):
    class Probed(http.server.SimpleHTTPRequestHandler):
        def do_POST(self):
            results.put(json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0)))))
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            if self.path.split("?")[0] not in ("/", "/index.html"):
                return super().do_GET()
            page = (web / "index.html").read_text(encoding="utf-8")
            head = re.search(r"<head[^>]*>", page)
            at = head.end() if head else 0
            body = (page[:at] + PROBE + page[at:]).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return None

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Probed, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def judge(name, results):
    try:
        seen = results.get(timeout=WAIT)
    except queue.Empty:
        print(f"touch: {name}: 台本が {WAIT} 秒で終わらなかった (ページが止まったか、開けなかった)")
        return False
    moved = seen["frames"] > seen["half"] > 0
    for line in seen["errors"][:8]:
        print(f"touch: {name}: {line}")
    if not moved:
        print(f"touch: {name}: コマが回り続けなかった (半分で {seen['half']}、終わりで {seen['frames']})")
    good = moved and not seen["errors"]
    print(f"touch: {name}: 指で {SECONDS} 秒、コマ {seen['frames']}、エラー {len(seen['errors'])} 件 {'ok' if good else 'FAIL'}")
    return good


def chrome(url, results):
    if not Path(CHROME).exists():
        print("touch: Chrome が無いので飛ばす (CHROME=<Chrome の場所>)")
        return True
    with tempfile.TemporaryDirectory() as profile:
        browser = subprocess.Popen([CHROME, "--headless=new", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1280,720", "--no-first-run",
                                    f"--user-data-dir={profile}", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            return judge("Chrome", results)
        finally:
            browser.terminate()
            browser.wait(timeout=20)


def call(port, method, path, body=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as answer:
        return json.loads(answer.read() or b"{}").get("value")


def webkit(url, results):
    if os.environ.get("KEGA_WEBKIT") != "1":
        print("touch: WebKit は飛ばした (Safari の窓が出るので、KEGA_WEBKIT=1 の時だけ流す)")
        return True
    if not shutil.which("safaridriver"):
        print("touch: safaridriver が無いので WebKit は飛ばす")
        return True
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    driver = subprocess.Popen(["safaridriver", "-p", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    session = None
    try:
        for _ in range(50):
            try:
                call(port, "GET", "/status")
                break
            except (urllib.error.URLError, OSError):
                time.sleep(0.1)
        try:
            session = call(port, "POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "safari"}}})["sessionId"]
        except urllib.error.HTTPError as error:
            print(f"touch: Safari を動かせないので WebKit は飛ばす (1 度だけ sudo safaridriver --enable が要る): {error.read().decode('utf-8', 'replace')[:200]}")
            return True
        call(port, "POST", f"/session/{session}/url", {"url": url})
        return judge("WebKit", results)
    finally:
        if session:
            try:
                call(port, "DELETE", f"/session/{session}")
            except (urllib.error.URLError, OSError):
                pass
        driver.terminate()
        driver.wait(timeout=10)


def main():
    game = named(sys.argv[1])
    web = (game_dir(game) / "web").resolve()
    if not (web / "index.html").exists():
        print(f"touch: {shown(game)}/web/index.html が無いので飛ばす")
        return True
    results = queue.Queue()
    server = serve(web, results)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    try:
        first = chrome(url, results)
        second = webkit(url, results)
    finally:
        server.shutdown()
    return first and second


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
