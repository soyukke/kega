#!/usr/bin/env python3
"""Verify overlay::polygon across native and wasm32-browser targets."""

import json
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


def check_luau_reach():
    sys.path.insert(0, str(ROOT / "tools"))
    import verify

    rule = json.loads((ROOT / "engine/rules/game-no-alloc-ir.json").read_text())
    ir = """fn hello::game::draw() -> void {
  call.hello::engine::grow_overlay
  call.hello::engine::grow_scene
}
fn hello::engine::grow_overlay() -> bool {
  call.hello::engine::allocate
}
fn hello::engine::grow_scene() -> bool {
  call.hello::engine::allocate
}
fn hello::engine::allocate() -> Allocator {
}
fn hello::game::bad() -> void {
  call.hello::game::grow_overlay
}
fn hello::game::grow_overlay() -> void {
  call.hello::engine::allocate
}
"""
    issues = []
    verify.check_ir_reach(rule, "hello", lambda: (ir, ""), lambda _, reason: issues.append(reason))
    roots = {issue.split(" -> ")[0] for issue in issues}
    assert roots == {"hello::game::bad", "hello::game::grow_overlay"}, issues


def main():
    check_luau_reach()
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-overlay-polygon-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "overlay_polygon.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        subprocess.run([str(exe)], cwd=work, check=True)

        if shutil.which("luau"):
            ir = work / "probe.ir"
            with ir.open("wb") as sink:
                subprocess.run([kizu, "ir", str(package)], stdout=sink, check=True)
            roots = ["new_overlay", "rect", "arg_number", "overlay_argument", "set_button", "overlay_button_at", "release_overlay", "overlay_page", "set_overlay_limit"]
            args = [part for name in roots for part in ("--root", f"probe::engine::{name}")]
            subprocess.run([sys.executable, str(ROOT / "tools/luau/kizu2luau.py"), str(ir), "-o", str(work / "probe.luau"), *args], check=True)
            shutil.copy(ROOT / "engine/roblox/src/Text.luau", work)
            shutil.copy(HERE / "overlay_growth.luau", work)
            subprocess.run(["luau", "-O2", "overlay_growth.luau"], cwd=work, check=True)

        dist = work / "dist"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)],
            check=True,
        )
        subprocess.run(["node", str(HERE / "overlay_polygon_wasm.mjs"), str(dist)], check=True)


if __name__ == "__main__":
    main()
