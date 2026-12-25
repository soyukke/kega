#!/usr/bin/env python3
"""`build <ゲーム> mac|win` が途中で失敗した時に、失敗の終了コードで終わり、ほかのフォルダに触らないかを確かめる。mac は作りかけの .app を残さないことも見る。

build の shell は `a`・`w`・`cli` という名前の変数を使う。同じ名前の環境変数で渡したフォルダが無事かを見る。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GOOD = "pub fn main() -> void {\n    print(1);\n}\n"
BAD = "pub fn main() -> void {\n    print(no_such_name);\n}\n"


def make_game(folder, name, source):
    (folder / "src").mkdir(parents=True)
    (folder / "src/main.kizu").write_text(source, encoding="utf-8")
    (folder / "kizu.toml").write_text(
        f'[package]\nname = "{name}"\nversion = "0.1.0"\n\n[modules]\npaths = ["src"]\n', encoding="utf-8"
    )
    config = {"title": "Failure Probe", "port": 8799, "luau_roots": [], "tests": [], "targets": ["mac", "win"]}
    (folder / "kega.json").write_text(json.dumps(config), encoding="utf-8")


def break_mesh(game):
    (game / "web/models").mkdir(parents=True)
    (game / "web/models/broken.glb").write_bytes(b"this is not a glb file")


def break_copy(game):
    (game / "web/texts").mkdir(parents=True)
    (game / "web/texts/locked.txt").write_text("locked", encoding="utf-8")
    (game / "web/texts/locked.txt").chmod(0)


CASES = [
    ("compile", "mac", BAD, None, "no_such_name"),
    ("mesh", "mac", GOOD, break_mesh, "broken.glb: glb ではない"),
    ("mesh", "win", GOOD, break_mesh, "broken.glb: glb ではない"),
]
if sys.platform == "darwin":
    CASES.append(("copy", "mac", GOOD, break_copy, "locked.txt"))


def check(work, what, target, source, broken, message):
    name = f"failure_probe_{os.getpid()}_{what}_{target}"
    game = work / name
    make_game(game, name, source)
    if broken:
        broken(game)
    kept = work / f"kept_{what}_{target}"
    kept.mkdir()
    (kept / "keep.txt").write_text("keep", encoding="utf-8")
    env = {**os.environ, "a": str(kept), "w": str(kept), "cli": str(kept / "keep.txt")}
    if target == "win":
        env["KIZU_MINGW_ROOT"] = str(work)
    app = ROOT / "build" / f"{name}.app"
    try:
        built = subprocess.run([str(ROOT / "kega"), "build", str(game), target], cwd=ROOT, env=env, capture_output=True, text=True)
        found = []
        if built.returncode == 0:
            found.append("成功の終了コードで終わった")
        if message not in built.stdout + built.stderr:
            found.append(f"失敗の理由 ({message}) が出ていない")
        if app.exists():
            found.append("作りかけの .app が残った")
        if sorted(path.name for path in kept.iterdir()) != ["keep.txt"] if kept.is_dir() else True:
            found.append("関係の無いフォルダを変えた")
        if found:
            raise SystemExit(f"build_failure: {what} {target}: {'、'.join(found)}\n{built.stdout}\n{built.stderr}")
        print(f"build_failure: {what} {target}: 終了コード {built.returncode} ok")
    finally:
        for path in (app, ROOT / "build" / f"{name}-win", ROOT / "build" / f"{name}-meshes"):
            shutil.rmtree(path, ignore_errors=True)


def main():
    with tempfile.TemporaryDirectory(prefix="kega-build-failure-") as tmp:
        for case in CASES:
            check(Path(tmp), *case)


if __name__ == "__main__":
    main()
