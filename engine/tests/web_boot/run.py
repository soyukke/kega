#!/usr/bin/env python3
"""tilt の Web 版を Chrome で開き、起動で要る物を一度に取りに行くか、onProgress が最初のコマを描いた時に 1 になるか、
最初のコマを描く間にシェーダーを新しくリンクしないかを確かめる。模型は mesh_wear の glb を束と 1 つずつのファイルで少しずつ送り、
届いたバイトで進むか、後から読む模型を書いた順に 2 本ずつ取りに行き、描けるようになったことがゲームに届くか、
切れた・黙った通信では読み直し、無い物はすぐ諦めるかを Chrome と WebKit で見る。
recovery.cjs は、言語を替える途中の失敗・localStorage を読めない頁・切れた音・GPU が落ちた後に、頁を読み直さずに続けられるかを見る。"""

import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent / "mesh_wear"))
import models


def build(source, game, kizu):
    shutil.copytree(source, game, ignore=shutil.ignore_patterns("dist", "engine", "build", "__pycache__"))
    os.symlink((ROOT / "engine/kizu").resolve(), game / "engine_kizu")
    manifest = game / "kizu.toml"
    manifest.write_text(manifest.read_text(encoding="utf-8").replace(kizu, "engine_kizu"), encoding="utf-8")
    subprocess.run([str(ROOT / "kega"), "_verify-build", str(game), "web-fast"], cwd=ROOT, check=True)
    return game / "web"


def main():
    command = ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("web boot: playwright-core が無いので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-web-boot-") as tmp:
        work = Path(tmp).resolve()
        tilt = build(ROOT / "games/tilt", work / "tilt", "../../engine/kizu")
        wear = build(HERE.parent / "mesh_wear", work / "wear", "../../kizu")
        models.write(wear / "models")
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda job: subprocess.run(command + [str(HERE / job[0]), str(job[1])], cwd=ROOT, timeout=120, check=True), [("web.cjs", tilt), ("models.cjs", wear), ("later.cjs", wear), ("recovery.cjs", tilt)]))


if __name__ == "__main__":
    main()
