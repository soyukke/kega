#!/usr/bin/env python3
"""Verify the per-frame times file (engine/kizu/engine/frame_times.kizu) and its reader (tools/frame_times.py): a native
probe feeds known spans and paint times for 6 frames (frame 4 spends 8 ms on text instead of waiting in present), and
the reader must read every column back (and files of the older shape without the columns added later), the spans must
add up to the interval, and the report must name the text paint as what grows in the heavy frame. Unused times (no
KEGA_FRAME_TIMES) must stay off."""

import contextlib
import io
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import frame_times  # noqa: E402


def find_kizu():
    import os

    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def expect(rows):
    if [r["frame"] for r in rows] != [1, 2, 3, 4, 5, 6]:
        raise SystemExit(f"frame times: コマの番号が違う: {[r['frame'] for r in rows]}")
    for k, r in enumerate(rows):
        heavy = k == 3
        want = {
            "log": 5, "pace": 100, "events": 50, "game": 300, "host": 20, "views": 0,
            "paint": 8500 if heavy else 1100, "upload": 150, "scene": 400, "photos": 0,
            "present": 0 if heavy else 4000, "other": 10,
            "items": 40 + k, "mode": k % 5 - 1, "patches": k, "area": 1000 * k, "boxes": 100, "prepare": 30,
            "rect": 300, "rect_n": 2, "text": 8000 if heavy else 600, "text_n": 1, "polygon": 50, "polygon_n": 1,
            "line": 0, "line_n": 0, "image": 0, "image_n": 0,
        }
        wrong = {name: (r[name], value) for name, value in want.items() if r[name] != value}
        if wrong:
            raise SystemExit(f"frame times: {k + 1} コマ目の値が違う (読んだ値, 書いた値): {wrong}")
        spans = sum(r[s] for s in frame_times.SPANS)
        if spans != r["interval"]:
            raise SystemExit(f"frame times: {k + 1} コマ目の所の和 {spans} が間隔 {r['interval']} と違う")
        if k > 0 and r["at"] != rows[k - 1]["at"] + rows[k - 1]["interval"]:
            raise SystemExit(f"frame times: {k + 1} コマ目の始まりが前のコマの終わりと違う")
    if rows[0]["at"] != 0:
        raise SystemExit("frame times: 最初のコマが 0 から始まらない")


def check_report(rows):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        frame_times.report(rows, 8.0, 3)
    text = out.getvalue()
    heavy, calm = frame_times.split(rows, 8000)
    if [r["frame"] for r in heavy] != [4]:
        raise SystemExit(f"frame times: 重いコマが frame 4 だけでない: {[r['frame'] for r in heavy]}")
    grown = max(frame_times.breakdown(heavy, calm), key=lambda part: part[2] - part[3] if part[0] != "paint" else -1e9)
    if grown[0] != "text" or "frame 4" not in text or "paint 8.50 (text 8.00×1)" not in text:
        raise SystemExit(f"frame times: 重いコマで増えた所に字の塗りが出ない ({grown[0]}):\n{text}")
    print(text.rstrip())


def check_older(path, older):
    lines = path.read_text(encoding="utf-8").splitlines()
    names = lines[1].split()
    drop = [names.index(name) for name in frame_times.LATER]
    kept = [" ".join(v for k, v in enumerate(line.split()) if k not in drop) for line in lines[1:]]
    older.write_text("\n".join([lines[0]] + kept) + "\n", encoding="utf-8")
    rows = frame_times.read(older)
    if any(r[name] != 0 for r in rows for name in frame_times.LATER) or [r["text"] for r in rows] != [r["text"] for r in frame_times.read(path)]:
        raise SystemExit(f"frame times: 後から足した列 {frame_times.LATER} の無い前の形のファイルを読めない")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-frame-times-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "frame_times.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / "probe"
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        out = work / "times.txt"
        subprocess.run([str(exe), str(out)], check=True)
        rows = frame_times.read(out)
        expect(rows)
        check_report(rows)
        check_older(out, work / "older.txt")
        print("frame times: 6 コマの所ごとの時間・塗りの内訳を書いて読めた")


if __name__ == "__main__":
    main()
