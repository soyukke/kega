#!/usr/bin/env python3
"""Verify the table that lets the models of a game share one GPU texture per picture (pictures.kizu): it keeps every
picture, tells pictures that differ in one byte, in size or in color space, and both desktop hosts load through it."""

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
    for name in ("mac_gpu.kizu", "win_gpu.kizu"):
        source = (ROOT / "engine/kizu/engine" / name).read_text(encoding="utf-8")
        if "picture_seen(pictures, mark)" not in source or "keep_picture(var pictures, mark, skins[k])" not in source:
            raise SystemExit(f"{name} does not share the pictures of the models")
    with tempfile.TemporaryDirectory(prefix="kega-pictures-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "pictures.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n', encoding="utf-8")
        exe = work / "probe"
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        done = subprocess.run([str(exe)], capture_output=True, text=True)
        if done.returncode or "pictures ok" not in done.stdout:
            raise SystemExit(f"pictures failed ({done.returncode}):\n{done.stdout}{done.stderr}")
    print("pictures: ok")


if __name__ == "__main__":
    main()
