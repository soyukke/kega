#!/usr/bin/env python3
"""`build <ゲーム> mac` の .app の実行ファイルが、main thread の stack が 8 MB の環境 (Finder から開いた時) でも深い呼び出しで落ちないかを確かめる。

窓は開かない。stack を使うだけの実行ファイルを `ulimit -s 8176` の下で走らせ、LC_MAIN の大きさと署名も見る。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import mac_stack  # noqa: E402

MEGABYTE = 1024 * 1024
CASES = ((None, 16, 13), (4, 16, 13), (40, 40, 36))


def make_game(folder, name, stack_mb, used_mb):
    (folder / "src").mkdir(parents=True)
    source = (HERE / "mac_stack.kizu").read_text(encoding="utf-8")
    (folder / "src/main.kizu").write_text(source.replace("MEGABYTES", str(used_mb)), encoding="utf-8")
    (folder / "kizu.toml").write_text(
        f'[package]\nname = "{name}"\nversion = "0.1.0"\n\n[modules]\npaths = ["src"]\n', encoding="utf-8"
    )
    config = {"title": "Stack Probe", "port": 8799, "luau_roots": [], "tests": [], "targets": ["mac"]}
    if stack_mb is not None:
        config["stack_mb"] = stack_mb
    (folder / "kega.json").write_text(json.dumps(config), encoding="utf-8")


def check(work, number, stack_mb, expect_mb, used_mb):
    name = f"stack_probe_{os.getpid()}_{number}"
    app = ROOT / "build" / f"{name}.app"
    game = work / name
    make_game(game, name, stack_mb, used_mb)
    try:
        built = subprocess.run([str(ROOT / "kega"), "build", str(game), "mac"], cwd=ROOT, capture_output=True, text=True)
        if built.returncode != 0:
            raise SystemExit(f"mac_stack: build に失敗した\n{built.stdout}\n{built.stderr}")
        exe = app / "Contents/MacOS" / name
        ran = subprocess.run(["/bin/sh", "-c", 'ulimit -S -s 8176 && exec "$0"', str(exe)], capture_output=True, text=True)
        got = mac_stack.read_stack(exe)
        signed = subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], capture_output=True, text=True)
        label = f"stack_mb {stack_mb}: LC_MAIN {got / MEGABYTE:g} MB、{used_mb} MB を使う main の終了コード {ran.returncode}"
        if got != expect_mb * MEGABYTE or ran.returncode != 0 or ran.stdout.strip() != "true":
            raise SystemExit(f"mac_stack: {label} (LC_MAIN は {expect_mb} MB、終了コードは 0 のはず)\n{ran.stdout}{ran.stderr}")
        if signed.returncode != 0:
            raise SystemExit(f"mac_stack: 署名が壊れている\n{signed.stderr}")
        print(f"mac_stack: {label}")
    finally:
        shutil.rmtree(app, ignore_errors=True)


def main():
    if sys.platform != "darwin":
        print("mac_stack: Mac でないので飛ばす")
        return
    with tempfile.TemporaryDirectory(prefix="kega-mac-stack-") as tmp:
        for number, case in enumerate(CASES):
            check(Path(tmp), number, *case)


if __name__ == "__main__":
    main()
