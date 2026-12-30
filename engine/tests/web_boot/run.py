#!/usr/bin/env python3
"""tilt の Web 版を Chrome で開き、起動で要る物を一度に取りに行くか、onProgress が最初のコマを描いた時に 1 になるか、
最初のコマを描く間にシェーダーを新しくリンクしないかを確かめる。"""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def main():
    command = ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("web boot: playwright-core が無いので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-web-boot-") as tmp:
        copy = Path(tmp).resolve() / "tilt"
        shutil.copytree(ROOT / "games/tilt", copy, ignore=shutil.ignore_patterns("dist", "engine", "build"))
        os.symlink((ROOT / "engine/kizu").resolve(), copy / "engine_kizu")
        manifest = copy / "kizu.toml"
        manifest.write_text(manifest.read_text(encoding="utf-8").replace("../../engine/kizu", "engine_kizu"), encoding="utf-8")
        subprocess.run([str(ROOT / "kega"), "_verify-build", str(copy), "web-fast"], cwd=ROOT, check=True)
        subprocess.run(command + [str(HERE / "web.cjs"), str(copy / "web")], cwd=ROOT, timeout=120, check=True)


if __name__ == "__main__":
    main()
