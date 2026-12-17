#!/usr/bin/env python3
"""engine/kizu/engine/dev_bar.kizu のレイアウト・ヒット判定・入力横取り・制御フラグ・描画を検証する。"""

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
    tools_kizu = ROOT / "tools" / "kizu"
    if tools_kizu.is_file():
        return str(tools_kizu)
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-dev-bar-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "dev_win_bar.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        done = subprocess.run([str(exe)], capture_output=True, text=True)
        if done.returncode != 0:
            raise SystemExit(f"dev_win_bar failed ({done.returncode}):\nstdout:\n{done.stdout}\nstderr:\n{done.stderr}")
        assert "dev_win_bar ok" in done.stdout, done.stdout
        print("dev_win_bar: ok")


if __name__ == "__main__":
    main()
