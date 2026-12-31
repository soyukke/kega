#!/usr/bin/env python3
"""Verify archives: one script gives the same trace on the disk, in memory, in the browser build, and in a model.
The part that games call also converts to Luau and answers the same."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    return shutil.which("kizu") or str(ROOT / "tools/kizu")


def make_package(work):
    package = work / "package"
    src = package / "src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / "main.kizu", src / "main.kizu")
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return package


def build_browser(package, dist):
    subprocess.run([find_kizu(), "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)], check=True)


def check_luau(package, exe, work):
    ir = work / "probe.ir"
    ir.write_text(subprocess.run([find_kizu(), "ir", str(package)], check=True, capture_output=True, text=True).stdout)
    subprocess.run([sys.executable, str(ROOT / "tools/luau/kizu2luau.py"), str(ir), "-o", str(work / "probe.luau"), "--root", "probe::requests"], check=True)
    (work / "run.luau").write_text('print(require("./probe").requests())\n')
    native = subprocess.run([str(exe), "requests"], check=True, capture_output=True, text=True).stdout.strip()
    luau = subprocess.run([shutil.which("luau") or "luau", str(work / "run.luau")], check=True, capture_output=True, text=True).stdout.strip()
    if native != luau:
        raise SystemExit(f"archives: native {native}, Luau {luau}")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-archives-") as tmp:
        work = Path(tmp).resolve()
        package = make_package(work)
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        build_browser(package, work / "dist")
        check_luau(package, exe, work)
        subprocess.run(["node", str(HERE / "check.mjs"), str(exe), str(work / "dist"), str(work)], check=True)


if __name__ == "__main__":
    main()
