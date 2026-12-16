#!/usr/bin/env python3
"""tools/dev.py の HTTP API・パス検証・ブックマーク保存・SSE 通知を検証する。"""

import http.client
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import dev as dev_tool  # noqa: E402


def http_json(port, method, path, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Content-Length"] = str(len(data))
        conn.request(method, path, body=data, headers=headers)
        res = conn.getresponse()
        raw = res.read().decode("utf-8")
        return res.status, json.loads(raw) if raw and res.getheader("Content-Type", "").startswith("application/json") else raw
    finally:
        conn.close()


def read_sse_events(port, count, ready_ev, out):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("GET", "/__kega_dev/events")
        res = conn.getresponse()
        assert res.status == 200, f"expected 200 for SSE, got {res.status}"
        event_name = None
        data_lines = []
        while len(out) < count:
            line_bytes = res.fp.readline()
            if not line_bytes:
                break
            line = line_bytes.decode("utf-8").rstrip("\r\n")
            if line.startswith("event: "):
                event_name = line[7:]
            elif line.startswith("data: "):
                data_lines.append(line[6:])
            elif line == "":
                if event_name is not None:
                    out.append((event_name, json.loads("\n".join(data_lines))))
                    if len(out) == 1:
                        ready_ev.set()
                event_name = None
                data_lines = []
    finally:
        conn.close()


def main():
    os.environ["KEGA_DEV_QUIET"] = "1"
    with tempfile.TemporaryDirectory(prefix="kega-dev-server-") as tmp:
        game = Path(tmp) / "sample"
        (game / "web").mkdir(parents=True)
        (game / "dev").mkdir(parents=True)
        (game / "kizu.toml").write_text('[package]\nname = "sample"\n', encoding="utf-8")
        (game / "kega.json").write_text(json.dumps({"title": "Sample", "port": 0, "luau_roots": [], "tests": []}), encoding="utf-8")
        (game / "web" / "index.html").write_text("<html><body>ok</body></html>", encoding="utf-8")
        (game / "dev" / "intro.play").write_text("frames 5\nevent 1 13 0 0\nframes 5\n", encoding="utf-8")
        (game / "dev" / "scenes.json").write_text(
            json.dumps(
                {
                    "version": 1,
                    "scenes": [
                        {"id": "intro", "name": "Intro", "note": "Check start", "recording": "intro.play", "at": 10}
                    ],
                }
            ),
            encoding="utf-8",
        )

        server, state, port, _ = dev_tool.start_server(str(game), port=0, bind="127.0.0.1", watch=True, poll_ms=50)
        srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
        srv_thread.start()
        try:
            code, status = http_json(port, "GET", "/__kega_dev/status")
            assert code == 200 and status["ok"] is True and status["game"] == "sample", status

            code, scenes = http_json(port, "GET", "/__kega_dev/scenes")
            assert code == 200 and len(scenes["scenes"]) == 1 and scenes["scenes"][0]["id"] == "intro", scenes
            assert scenes["scenes"][0]["recordingExists"] is True

            code, rec = http_json(port, "GET", "/__kega_dev/recording?file=intro.play")
            assert code == 200 and "event 1 13 0 0" in rec, (code, rec)

            code, _ = http_json(port, "GET", "/__kega_dev/recording?file=../kega.json")
            assert code == 400, f"path traversal must be rejected, got {code}"

            # SSE 購読を開始し、ブックマーク保存と静的ファイル変更の通知を受け取れるか確認する。
            sse_ready = threading.Event()
            sse_events = []
            sse_thread = threading.Thread(target=read_sse_events, args=(port, 3, sse_ready, sse_events), daemon=True)
            sse_thread.start()
            assert sse_ready.wait(timeout=3), "SSE initial status event timed out"

            code, saved = http_json(
                port,
                "POST",
                "/__kega_dev/bookmarks",
                {
                    "name": "Wall Hit",
                    "note": "Check shake",
                    "at": 24,
                    "recordingText": "frames 12\nevent 1 39 0 0\nframes 12\n",
                    "lang": "ja",
                },
            )
            assert code == 201 and saved["ok"] is True, (code, saved)
            bm_id = saved["scene"]["id"]
            bm_file = game / saved["path"]
            assert bm_file.is_file(), f"bookmark file missing: {bm_file}"
            assert "event 1 39 0 0" in bm_file.read_text(encoding="utf-8")

            code, scenes_after = http_json(port, "GET", "/__kega_dev/scenes")
            assert code == 200 and any(s["id"] == bm_id for s in scenes_after["scenes"]), scenes_after

            # 静的ファイル変更で reload SSE が届くこと。
            time.sleep(0.08)
            (game / "web" / "index.html").write_text("<html><body>updated</body></html>", encoding="utf-8")
            sse_thread.join(timeout=4)
            names = [ev[0] for ev in sse_events]
            assert names == ["status", "scenes", "reload"], f"unexpected SSE sequence: {sse_events}"
            print("dev_server: ok")
        finally:
            state.close_subscribers()
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()
