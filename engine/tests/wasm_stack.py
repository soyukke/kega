#!/usr/bin/env python3
"""大きな App (2MB の配列と Frame) を wasm32-browser の --opt で作って数フレーム回し、shadow stack に収まるかを確かめる。

native では reset_frame が new_frame と同じ値に戻すかを確かめ、5 フレーム後の fingerprint を wasm と比べる。
wat から export ごとの最も深い stack の経路を tools/wasm_stack.py で出し、上限の半分を超えたら落とす。
"""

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


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-wasm-stack-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "wasm_stack.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        native = subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout.split()[-1]

        wat = work / "app.wat"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "wat", "--opt", "-o", str(wat), str(package)], check=True)
        checked = subprocess.run(
            [sys.executable, str(ROOT / "tools/wasm_stack.py"), "check", str(wat), "4096", "probe_new", "probe_step", "probe_emit", "probe_fingerprint"],
            check=True,
            capture_output=True,
            text=True,
        )
        print(checked.stdout, end="")
        if "の 0KB /" in checked.stdout or "(kizu の上限 " not in checked.stdout:
            raise SystemExit(f"wasm_stack.py failed to parse shadow stack size/limit:\n{checked.stdout}")

        dist = work / "dist"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", str(dist), str(package)], check=True)
        subprocess.run(["node", str(HERE / "wasm_stack_wasm.mjs"), str(dist), native], check=True)
        print("wasm-stack: ok")


if __name__ == "__main__":
    main()
