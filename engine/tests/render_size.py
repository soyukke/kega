#!/usr/bin/env python3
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
    return "kizu"


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-render-size-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "render_size.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        subprocess.run([kizu, "test", str(package)], check=True)
        subprocess.run(
            [kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "--emit", "unit-obj", "-o", str(work / "win.o"), str(package)],
            check=True,
        )
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(work / "dist"), str(package)],
            check=True,
        )
        print("render_size: native test, windows check, wasm build OK")


if __name__ == "__main__":
    main()
