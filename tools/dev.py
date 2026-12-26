#!/usr/bin/env python3
"""開発シェル用サーバー (./kega dev)。

ソース・エンジン・場面定義の変更を監視し、wasm の高速再ビルドと SSE による自動リロード通知、
場面一覧 (/dev/scenes.json)・入力記録の配信・ブックマーク保存を提供する。

  python3 tools/dev.py <ゲーム> [--port <ポート>] [--bind <アドレス>] [--no-watch]
"""

import argparse
import datetime
import functools
import http.server
import json
import os
import queue
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from games import game_dir, given, named

ROOT = Path(__file__).resolve().parent.parent
MAX_BOOKMARK_BYTES = 4 * 1024 * 1024


def slugify(text):
    lowered = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    return lowered[:32] or "mark"


def atomic_write_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def safe_dev_path(dev_dir, rel_path):
    if not rel_path or rel_path.startswith("/") or "\\" in rel_path:
        return None
    base = dev_dir.resolve()
    candidate = (base / rel_path).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        return None
    return candidate


def load_scenes_doc(dev_dir):
    manifest = dev_dir / "scenes.json"
    if not manifest.is_file():
        return {"version": 1, "scenes": []}
    try:
        raw = json.loads(manifest.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return {"version": 1, "scenes": [], "error": f"scenes.json: {exc}"}
    if not isinstance(raw, dict):
        return {"version": 1, "scenes": [], "error": "scenes.json must be an object"}
    scenes = raw.get("scenes")
    if not isinstance(scenes, list):
        return {"version": 1, "scenes": [], "error": "scenes.json scenes must be a list"}
    cleaned = []
    for item in scenes:
        if not isinstance(item, dict):
            continue
        sid = str(item.get("id") or "").strip()
        name = str(item.get("name") or sid).strip()
        if not sid:
            continue
        entry = dict(item)
        entry["id"] = sid
        entry["name"] = name
        if entry.get("recording"):
            rec_path = safe_dev_path(dev_dir, str(entry["recording"]))
            entry["recordingExists"] = bool(rec_path and rec_path.is_file())
        cleaned.append(entry)
    return {"version": raw.get("version", 1), "scenes": cleaned}


def walk_snapshot(root, *, suffixes=None, skip_dirs=()):
    snap = {}
    if not root.exists():
        return snap
    if root.is_file():
        try:
            st = root.stat()
            snap[str(root)] = (st.st_mtime_ns, st.st_size)
        except OSError:
            pass
        return snap
    skip = set(skip_dirs)
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in skip)
        for fname in sorted(filenames):
            if fname.startswith("."):
                continue
            if suffixes and not any(fname.endswith(s) for s in suffixes):
                continue
            full = Path(dirpath) / fname
            try:
                st = full.stat()
                snap[str(full)] = (st.st_mtime_ns, st.st_size)
            except OSError:
                pass
    return snap


def take_watch_snapshots(gdir):
    build_snap = {}
    build_snap.update(walk_snapshot(gdir / "src", suffixes=(".kizu",)))
    build_snap.update(walk_snapshot(gdir / "kizu.toml"))
    build_snap.update(walk_snapshot(gdir / "kega.json"))
    build_snap.update(walk_snapshot(gdir / "shaders"))
    build_snap.update(walk_snapshot(ROOT / "engine" / "kizu", suffixes=(".kizu",)))
    build_snap.update(walk_snapshot(ROOT / "engine" / "web"))
    build_snap.update(walk_snapshot(gdir / "web" / "images"))
    build_snap.update(walk_snapshot(gdir / "web" / "texts"))

    static_snap = walk_snapshot(gdir / "web", skip_dirs=("dist", "engine", "images", "texts"))
    dev_snap = walk_snapshot(gdir / "dev")
    return build_snap, static_snap, dev_snap


class DevState:
    def __init__(self, game_name, game_arg, gdir):
        self.game_name = game_name
        self.game_arg = game_arg
        self.game_dir = gdir
        self.web_dir = gdir / "web"
        self.dev_dir = gdir / "dev"
        self.lock = threading.Lock()
        self.build_id = 1
        self.scenes_version = 1
        self.building = False
        self.error = ""
        self.subscribers = set()
        self.stop_event = threading.Event()
        self.dev_snap_override = None

    def status_dict(self):
        with self.lock:
            return {
                "ok": True,
                "game": self.game_name,
                "buildId": self.build_id,
                "scenesVersion": self.scenes_version,
                "building": self.building,
                "error": self.error,
            }

    def subscribe(self):
        q = queue.Queue(maxsize=64)
        with self.lock:
            self.subscribers.add(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            self.subscribers.discard(q)

    def broadcast(self, event_name, payload):
        encoded = f"event: {event_name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")
        with self.lock:
            targets = list(self.subscribers)
        for q in targets:
            try:
                q.put_nowait(encoded)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(encoded)
                except queue.Empty:
                    pass

    def close_subscribers(self):
        self.stop_event.set()
        with self.lock:
            targets = list(self.subscribers)
        for q in targets:
            try:
                q.put_nowait(None)
            except queue.Full:
                pass

    def rebuild_web_fast(self):
        with self.lock:
            self.building = True
            self.error = ""
        self.broadcast("building", {"buildId": self.build_id})
        t0 = time.monotonic()
        cmd = [str(ROOT / "kega"), "_verify-build", self.game_arg, "web-fast"]
        done = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True)
        elapsed = time.monotonic() - t0
        if done.returncode == 0:
            with self.lock:
                self.building = False
                self.error = ""
                self.build_id += 1
                bid = self.build_id
            print(f"[kega dev] rebuilt #{bid} ({elapsed:.2f}s)", flush=True)
            self.broadcast("reload", {"buildId": bid, "reason": "build"})
            return True
        message = (done.stderr or done.stdout or f"build failed (exit {done.returncode})").strip()
        with self.lock:
            self.building = False
            self.error = message
        print(f"[kega dev] build failed ({elapsed:.2f}s):\n{message}", file=sys.stderr, flush=True)
        self.broadcast("error", {"message": message})
        return False

    def notify_static_reload(self):
        with self.lock:
            self.build_id += 1
            bid = self.build_id
        print(f"[kega dev] asset changed -> reload #{bid}", flush=True)
        self.broadcast("reload", {"buildId": bid, "reason": "asset"})

    def notify_scenes_changed(self):
        doc = load_scenes_doc(self.dev_dir)
        with self.lock:
            self.scenes_version += 1
            ver = self.scenes_version
        self.broadcast("scenes", {"scenesVersion": ver, "scenes": doc["scenes"]})

    def save_bookmark(self, payload):
        if not isinstance(payload, dict):
            raise ValueError("bookmark payload must be a JSON object")
        rec_text = payload.get("recordingText")
        if not isinstance(rec_text, str):
            raise ValueError("recordingText must be a string")
        name = str(payload.get("name") or "").strip() or "Bookmark"
        note = str(payload.get("note") or "").strip()
        at = payload.get("at")
        if not isinstance(at, int) or at < 0:
            at = 0

        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
        requested_id = str(payload.get("id") or "").strip()
        base_id = re.sub(r"[^a-zA-Z0-9_-]+", "-", requested_id).strip("-") if requested_id else f"bm-{stamp}-{slugify(name)}"
        if not base_id:
            base_id = f"bm-{stamp}"

        with self.lock:
            manifest_path = self.dev_dir / "scenes.json"
            if manifest_path.is_file():
                try:
                    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError:
                    raw = {"version": 1, "scenes": []}
            else:
                raw = {"version": 1, "scenes": []}
            if not isinstance(raw, dict):
                raw = {"version": 1, "scenes": []}
            scenes = raw.get("scenes")
            if not isinstance(scenes, list):
                scenes = []
                raw["scenes"] = scenes

            existing_ids = {str(s.get("id")) for s in scenes if isinstance(s, dict)}
            final_id = base_id
            suffix = 2
            while final_id in existing_ids:
                final_id = f"{base_id}-{suffix}"
                suffix += 1

            rel_rec = f"bookmarks/{final_id}.play"
            rec_path = self.dev_dir / rel_rec
            atomic_write_text(rec_path, rec_text if rec_text.endswith("\n") else rec_text + "\n")

            entry = {
                "id": final_id,
                "name": name,
                "note": note,
                "source": "bookmark",
                "recording": rel_rec,
                "at": at,
                "created_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            }
            if isinstance(payload.get("step_micros"), int) and payload["step_micros"] > 0:
                entry["step_micros"] = payload["step_micros"]
            if isinstance(payload.get("lang"), str) and payload["lang"]:
                entry["lang"] = payload["lang"]
            if isinstance(payload.get("aspect"), int) and payload["aspect"] > 0:
                entry["aspect"] = payload["aspect"]
            if isinstance(payload.get("save"), dict):
                entry["save"] = payload["save"]
            if isinstance(payload.get("open"), dict):
                entry["open"] = payload["open"]
            if isinstance(payload.get("markers"), list) and payload["markers"]:
                entry["markers"] = payload["markers"]

            scenes.append(entry)
            raw["version"] = raw.get("version", 1)
            atomic_write_text(manifest_path, json.dumps(raw, ensure_ascii=False, indent=2) + "\n")
            self.dev_snap_override = walk_snapshot(self.dev_dir)
            self.scenes_version += 1
            ver = self.scenes_version

        doc = load_scenes_doc(self.dev_dir)
        self.broadcast("scenes", {"scenesVersion": ver, "scenes": doc["scenes"]})
        print(f"[kega dev] saved bookmark {final_id} -> {rel_rec} (f{at})", flush=True)
        return {"ok": True, "scene": entry, "path": f"dev/{rel_rec}"}


def watch_loop(state, poll_seconds):
    last_build, last_static, last_dev = take_watch_snapshots(state.game_dir)
    while not state.stop_event.wait(poll_seconds):
        cur_build, cur_static, cur_dev = take_watch_snapshots(state.game_dir)
        with state.lock:
            if state.dev_snap_override is not None:
                last_dev = state.dev_snap_override
                cur_dev = last_dev
                state.dev_snap_override = None
        if cur_build != last_build:
            last_build = cur_build
            state.rebuild_web_fast()
            last_build, last_static, _ = take_watch_snapshots(state.game_dir)
            continue
        if cur_static != last_static:
            last_static = cur_static
            state.notify_static_reload()
        if cur_dev != last_dev:
            last_dev = cur_dev
            state.notify_scenes_changed()


def make_handler(state):
    class DevHandler(http.server.SimpleHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):
            if os.environ.get("KEGA_DEV_QUIET") == "1":
                return
            super().log_message(format, *args)

        def end_headers(self):
            self.send_header("Cache-Control", "no-store")
            super().end_headers()

        def send_json(self, code, data):
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def send_text(self, code, text):
            body = text.encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            parsed = urlparse(self.path)
            if parsed.path == "/__kega_dev/status":
                self.send_json(200, state.status_dict())
                return
            if parsed.path == "/__kega_dev/scenes":
                self.send_json(200, load_scenes_doc(state.dev_dir))
                return
            if parsed.path == "/__kega_dev/recording":
                qs = parse_qs(parsed.query)
                rel = (qs.get("file") or [""])[0]
                target = safe_dev_path(state.dev_dir, rel)
                if target is None:
                    self.send_text(400, "invalid recording path")
                    return
                if not target.is_file():
                    self.send_text(404, "recording not found")
                    return
                try:
                    self.send_text(200, target.read_text(encoding="utf-8"))
                except OSError as exc:
                    self.send_text(500, str(exc))
                return
            if parsed.path == "/__kega_dev/events":
                self.close_connection = True
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Connection", "close")
                self.send_header("X-Accel-Buffering", "no")
                self.end_headers()
                q = state.subscribe()
                try:
                    initial = f"event: status\ndata: {json.dumps(state.status_dict(), ensure_ascii=False)}\n\n".encode("utf-8")
                    self.wfile.write(initial)
                    self.wfile.flush()
                    while not state.stop_event.is_set():
                        try:
                            chunk = q.get(timeout=15.0)
                        except queue.Empty:
                            self.wfile.write(b": ping\n\n")
                            self.wfile.flush()
                            continue
                        if chunk is None:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass
                finally:
                    state.unsubscribe(q)
                return
            super().do_GET()

        def do_POST(self):
            parsed = urlparse(self.path)
            if parsed.path != "/__kega_dev/bookmarks":
                self.send_text(404, "not found")
                return
            try:
                length = int(self.headers.get("Content-Length") or "0")
            except ValueError:
                self.send_text(400, "invalid Content-Length")
                return
            if length <= 0 or length > MAX_BOOKMARK_BYTES:
                self.send_text(400, "invalid body size")
                return
            raw = self.rfile.read(length)
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                self.send_text(400, f"invalid JSON: {exc}")
                return
            try:
                result = state.save_bookmark(payload)
            except ValueError as exc:
                self.send_text(400, str(exc))
                return
            except OSError as exc:
                self.send_text(500, str(exc))
                return
            self.send_json(201, result)

    return functools.partial(DevHandler, directory=str(state.web_dir))


class DevServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True


def start_server(game_arg, port=None, bind="127.0.0.1", watch=True, poll_ms=250):
    game_name = named(game_arg)
    gdir = game_dir(game_name)
    if port is None:
        cfg = json.loads((gdir / "kega.json").read_text(encoding="utf-8"))
        port = int(cfg["port"])
    state = DevState(game_name, given(game_name), gdir)
    server = DevServer((bind, port), make_handler(state))
    actual_port = server.server_address[1]
    watcher = None
    if watch:
        watcher = threading.Thread(target=watch_loop, args=(state, max(0.05, poll_ms / 1000.0)), daemon=True)
        watcher.start()
    return server, state, actual_port, watcher


def main():
    parser = argparse.ArgumentParser(description="kega dev server")
    parser.add_argument("game", help="games/<name> or game folder")
    parser.add_argument("--port", "-p", type=int, default=None, help="HTTP port (default: kega.json port)")
    parser.add_argument("--bind", default="127.0.0.1", help="bind address (default: 127.0.0.1)")
    parser.add_argument("--no-watch", action="store_true", help="disable file watcher")
    parser.add_argument("--poll-ms", type=int, default=250, help="watch poll interval in ms")
    args = parser.parse_args()

    server, state, port, _ = start_server(
        args.game,
        port=args.port,
        bind=args.bind,
        watch=not args.no_watch,
        poll_ms=args.poll_ms,
    )

    def shutdown_handler(_signum, _frame):
        state.close_subscribers()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown_handler)
    signal.signal(signal.SIGINT, shutdown_handler)

    print(f"kega dev: {state.game_name}", flush=True)
    print(f"  Local:   http://localhost:{port}/?dev", flush=True)
    print(f"  SSH -R:  ssh -R {port}:127.0.0.1:{port} <remote-host>", flush=True)
    print(f"           (接続先のブラウザで http://localhost:{port}/?dev を開く)", flush=True)
    print(f"  Scenes:  {state.dev_dir / 'scenes.json'}", flush=True)
    print("  Ctrl-C で停止", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        state.close_subscribers()
        server.server_close()


if __name__ == "__main__":
    main()
