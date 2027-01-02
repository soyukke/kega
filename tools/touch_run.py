#!/usr/bin/env python3
"""Web 版を本物のブラウザで開き、指でなぞる操作を 10 秒流して、エラーが出ないこととコマが回り続けることを確かめる。

  python3 tools/touch_run.py <ゲーム>

Chrome と kugi.toml / kugi.lock で版を固定した Playwright WebKit が要る。どちらも窓なしで流す。
本物の Safari は窓が出るので、KEGA_WEBKIT=1 の時だけ safaridriver で流す。使う前に 1 度だけ `sudo safaridriver --enable` が要る。
"""

import concurrent.futures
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

from chrome import chrome_binary, chrome_gl_flags, chrome_headless_args, chrome_profile, save_shader_cache
from games import game_dir, named, shown

ROOT = Path(__file__).resolve().parent.parent
WAIT = 90
SECONDS = 10

PROBE = """<script>
(() => {
  window.__kegaMute = true;
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    if (typeof window[name] !== "function") continue;
    window[name] = class {
      constructor() {
        throw new Error(`${name} is disabled during automated touch tests`);
      }
    };
  }
  if (typeof HTMLMediaElement === "function" && HTMLMediaElement.prototype) {
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function(...args) {
      this.muted = true;
      this.volume = 0;
      return origPlay.apply(this, args);
    };
  }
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
  let phase = "読み込み";
  setInterval(() => fetch("/touch-run-progress", { method: "POST", body: JSON.stringify({ phase, frames: seen.frames, errors: seen.errors.length }) }).catch(() => {}), 2000);
  async function run() {
    while (!window.kegaStarted || seen.frames < 5) await wait(100);
    const { checkTextInput } = await import("/_kega_tests/web_text_input.mjs");
    checkTextInput();
    phase = "指でなぞる";
    const stage = document.querySelector("#stage");
    const box = stage.getBoundingClientRect();
    const fire = (type, x, y, buttons) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 11, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: x, clientY: y }));
    const at = (n) => [box.left + box.width * (0.5 + 0.3 * Math.cos(n / 9)), box.top + box.height * (0.5 + 0.3 * Math.sin(n / 5))];
    const start = performance.now();
    const left = () => SECONDS * 1000 - (performance.now() - start);
    let n = 0;
    fire("pointerdown", ...at(0), 1);
    while (left() > 0) {
      n += 1;
      fire("pointermove", ...at(n), 1);
      if (n % 40 === 0) { fire("pointerup", ...at(n), 0); fire("pointerdown", ...at(n), 1); }
      if (!seen.half && left() < SECONDS * 500) seen.half = seen.frames;
      await wait(50);
    }
    fire("pointerup", ...at(n), 0);
    await wait(300);
    await finish();
  }
  run().catch((e) => { note("probe", e); finish(); });
})();
</script>""".replace("SECONDS", str(SECONDS))


class Server(http.server.ThreadingHTTPServer):
    # WHY: ES module を一度に何十本も読むと、既定の 5 本の待ち行列からあふれて読み込みが止まる。
    request_queue_size = 128
    daemon_threads = True


def serve(web, results, progress):
    class Probed(http.server.SimpleHTTPRequestHandler):
        def do_POST(self):
            sent = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            if self.path == "/touch-run-progress":
                progress.update(sent, at=time.monotonic())
            else:
                results.put(sent)
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            progress["files"] = progress.get("files", 0) + 1
            progress["last_file"] = self.path
            if self.path == "/_kega_tests/web_text_input.mjs":
                body = (ROOT / "engine/tests/web_text_input.mjs").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/javascript")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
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

    server = Server(("127.0.0.1", 0), functools.partial(Probed, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def judge(name, results, progress, alive=lambda: True):
    limit = time.monotonic() + WAIT
    seen = None
    while seen is None:
        try:
            seen = results.get(timeout=0.5)
        except queue.Empty:
            if not alive():
                print(f"touch: {name}: ブラウザが途中で終わった")
                return False
            if time.monotonic() > limit:
                quiet = f"{time.monotonic() - progress['at']:.0f} 秒前" if "at" in progress else "一度も無し"
                print(f"touch: {name}: 台本が {WAIT} 秒で終わらなかった (段階 {progress.get('phase', 'ページが動かない')}、コマ {progress.get('frames', 0)}、最後の知らせ {quiet}、読んだファイル {progress.get('files', 0)} 個、最後 {progress.get('last_file', '-')})")
                return False
    moved = seen["frames"] > seen["half"] > 0
    for line in seen["errors"][:8]:
        print(f"touch: {name}: {line}")
    if not moved:
        print(f"touch: {name}: コマが回り続けなかった (半分で {seen['half']}、終わりで {seen['frames']})")
    good = moved and not seen["errors"]
    print(f"touch: {name}: 指で {SECONDS} 秒、コマ {seen['frames']}、エラー {len(seen['errors'])} 件 {'ok' if good else 'FAIL'}")
    return good


def chrome(web):
    binary = chrome_binary()
    if not Path(binary).exists():
        print("touch: Chrome が要る (kugi sync または CHROME=<Chrome の場所>)")
        return False
    results = queue.Queue()
    progress = {}
    server = serve(web, results, progress)
    url = f"http://127.0.0.1:{server.server_address[1]}/?mute=1"
    try:
        with chrome_profile(use_gpu=True, binary=binary) as profile:
            browser = subprocess.Popen(
                chrome_headless_args(
                    binary,
                    *chrome_gl_flags(),
                    "--window-size=1280,720",
                    "--no-first-run",
                    f"--user-data-dir={profile}",
                    url,
                ),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            good = False
            try:
                good = judge("Chrome", results, progress, lambda: browser.poll() is None)
                return good
            finally:
                browser.terminate()
                try:
                    browser.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    browser.kill()
                    browser.wait()
                if good:
                    save_shader_cache(profile, binary=binary)
    finally:
        server.shutdown()


def webkit_sync():
    kugi = shutil.which("kugi")
    if not kugi:
        print("touch: WebKit を動かすには kugi が要る")
        return None
    manifest = ROOT / "kugi.toml"
    if not manifest.exists():
        print("touch: WebKit を動かすには kugi.toml が要る")
        return None
    core = os.environ.get("PLAYWRIGHT_CORE")
    webkit = os.environ.get("KEGA_WEBKIT_EXECUTABLE")
    if core and webkit and Path(core).is_dir() and Path(webkit).is_file():
        return kugi
    done = subprocess.run([kugi, "sync", "--manifest", str(manifest)], capture_output=True, text=True)
    if done.returncode != 0:
        print(f"touch: kugi の WebKit を用意できない: {done.stderr.strip()[-300:]}")
        return None
    return kugi


def webkit(web):
    kugi = webkit_sync()
    if kugi is None:
        return False
    results = queue.Queue()
    progress = {}
    server = serve(web, results, progress)
    url = f"http://127.0.0.1:{server.server_address[1]}/?mute=1"
    manifest = ROOT / "kugi.toml"
    try:
        with tempfile.TemporaryFile("w+", encoding="utf-8") as said:
            browser = subprocess.Popen(
                [kugi, "exec", "--manifest", str(manifest), "--", "node", str(ROOT / "tools" / "touch_webkit.cjs"), url],
                stdout=subprocess.DEVNULL, stderr=said,
            )
            try:
                good = judge("WebKit", results, progress, lambda: browser.poll() is None)
            finally:
                browser.terminate()
                try:
                    browser.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    browser.kill()
                    browser.wait()
            said.seek(0)
            text = said.read().strip()
            if not good and text:
                print(f"touch: WebKit: {text[:400]}")
        return good
    finally:
        server.shutdown()


def call(port, method, path, body=None):
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as answer:
        return json.loads(answer.read() or b"{}").get("value")


def safari(web):
    if os.environ.get("KEGA_WEBKIT") != "1":
        return True
    if not shutil.which("safaridriver"):
        print("touch: safaridriver が無いので Safari は飛ばす")
        return True
    results = queue.Queue()
    progress = {}
    server = serve(web, results, progress)
    url = f"http://127.0.0.1:{server.server_address[1]}/?mute=1"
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
            print(f"touch: Safari を動かせないので飛ばす (1 度だけ sudo safaridriver --enable が要る): {error.read().decode('utf-8', 'replace')[:200]}")
            return True
        call(port, "POST", f"/session/{session}/url", {"url": url})
        return judge("Safari", results, progress)
    finally:
        if session:
            try:
                call(port, "DELETE", f"/session/{session}")
            except (urllib.error.URLError, OSError):
                pass
        driver.terminate()
        driver.wait(timeout=10)
        server.shutdown()


def main():
    game = named(sys.argv[1])
    web = (game_dir(game) / "web").resolve()
    if not (web / "index.html").exists():
        print(f"touch: {shown(game)}/web/index.html が無いので飛ばす")
        return True
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f_chrome = pool.submit(chrome, web)
        f_webkit = pool.submit(webkit, web)
        first = f_chrome.result()
        second = f_webkit.result()
    third = safari(web)
    return first and second and third


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
