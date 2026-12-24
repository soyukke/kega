#!/usr/bin/env python3
"""Verify the game side of event_music on native and wasm32-browser: MusicClock, watch_music (kept over frames, not in
the fingerprint, sent to the Web host only when asked) and tell_music (what the Mac and Windows hosts send)."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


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


def package(work, main_file, *probes):
    src = work / "package/src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / main_file, src / "main.kizu")
    for probe in probes:
        shutil.copy(HERE / probe, src / f"engine/zz_music_clock_{probe}")
    (work / "package/kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return work / "package"


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-music-clock-") as tmp:
        work = Path(tmp).resolve()
        probe = package(work, "main.kizu")
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(probe)], check=True)
        subprocess.run([str(exe)], check=True)
        dist = work / "dist"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(probe)], check=True)
        subprocess.run(["node", str(HERE / "wasm.mjs"), str(dist)], check=True)


if __name__ == "__main__":
    main()
