#!/usr/bin/env python3
"""Verify slot saves: the sealed container is the same in kizu and JS, damaged files fall back to the backup, and plain saves move over."""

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
    return shutil.which("kizu") or str(ROOT / "tools/kizu")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-save-slots-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "main.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        subprocess.run(["node", str(HERE / "check.mjs"), str(exe), str(work)], check=True)


if __name__ == "__main__":
    main()
