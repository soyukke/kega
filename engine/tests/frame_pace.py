#!/usr/bin/env python3
"""Verify note_max_fps: the same pacing rules in kizu (frame_pace.kizu) and engine/web/frame-pace.js, and that the
desktop host's wait (Mac usleep / Windows high-resolution waitable timer) keeps about the asked frames per second.
--window also opens a real window (Mac or Windows) and counts the frames drawn per second for no limit, 30 and 60."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def find_kizu():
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


def check_clock(lines):
    got = [int(x) for x in lines.split()]
    print(f"frame pace: 眠って 1 秒に回った数 上限 30 → {got[0]}、上限 60 → {got[1]}")
    if not (27 <= got[0] <= 31 and 55 <= got[1] <= 61):
        raise SystemExit("frame pace: 上限どおりに眠っていない")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-frame-pace-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "frame_pace.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        if "--win" in sys.argv:
            exe = work / "frame_pace.exe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True)
            shutil.copy(exe, sys.argv[sys.argv.index("--win") + 1])
            return
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        native = work / "native.txt"
        with native.open("w") as out:
            subprocess.run([str(exe)], check=True, stdout=out)
        subprocess.run(["node", str(HERE / "frame_pace_web.mjs"), str(native)], check=True)
        if sys.platform == "darwin" or os.name == "nt":
            done = subprocess.run([str(exe), "clock"], check=True, capture_output=True, text=True)
            check_clock(done.stdout)
        if "--window" in sys.argv:
            done = subprocess.run([str(exe), "window"], check=True, capture_output=True, text=True)
            got = [int(x) for x in done.stdout.split()]
            for k in range(0, len(got), 2):
                print(f"frame pace: ウィンドウで上限 {got[k] or '無し'} → 1 秒に {got[k + 1]} コマ")


if __name__ == "__main__":
    main()
