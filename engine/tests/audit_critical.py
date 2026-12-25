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
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-audit-critical-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "audit_critical.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        subprocess.run([str(exe)], check=True)
        wat = work / "hello.wat"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "wat", "--opt", "-o", str(wat), str(ROOT / "games/hello")],
            check=True,
        )
        subprocess.run(
            [os.environ.get("PYTHON", "python3"), str(ROOT / "tools/wasm_stack.py"), "check", str(wat), "64", "look"],
            check=True,
        )
    subprocess.run(["node", str(HERE / "audit_critical_web.mjs")], check=True)


if __name__ == "__main__":
    main()
