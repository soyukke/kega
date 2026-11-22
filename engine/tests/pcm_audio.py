#!/usr/bin/env python3
"""Verify dynamic PCM audio across native (macOS AVAudioEngine) and wasm32-browser targets."""

import os
import shutil
import subprocess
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


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-pcm-audio-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "pcm_audio.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        subprocess.run([str(exe)], cwd=work, check=True)

        dist = work / "dist"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)],
            check=True,
        )
        subprocess.run(["node", str(HERE / "pcm_audio_wasm.mjs"), str(dist)], check=True)


if __name__ == "__main__":
    main()
