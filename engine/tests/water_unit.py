#!/usr/bin/env python3
"""Verify deterministic analytic water math (6-layer Gerstner waves, O(1) 16-slot ripple ring buffer,
bathymetry/obstacles, scene fingerprint stability, CPU performance budget, and native vs wasm32 parity)."""

import os
import shutil
import subprocess
import tempfile
import time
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
    with tempfile.TemporaryDirectory(prefix="kega-water-unit-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "water_unit.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        native = work / "native.txt"
        t0 = time.perf_counter()
        with native.open("w") as out:
            subprocess.run([str(exe)], check=True, stdout=out)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        print(f"water-unit native ok (2000 full 6-wave+16-ripple samples + checks in {elapsed_ms:.1f} ms)")

        dist = work / "dist"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)],
            check=True,
        )
        subprocess.run(["node", str(HERE / "water_unit_wasm.mjs"), str(dist), str(native)], check=True)


if __name__ == "__main__":
    main()
