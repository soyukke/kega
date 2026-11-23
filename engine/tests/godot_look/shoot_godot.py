#!/usr/bin/env python3
"""Shoot the Godot references with Godot 4.6 on this Mac: the scene of scene.py in Forward+ (refs/forward_*.png) and in
Compatibility (refs/compat_*.png, with the lit plates refs/compat_lit*.png). Godot shows a window while it draws, so each
renderer is one launch for all the cases (--only lit or --only field: one Compatibility launch for those cases alone).

  [GODOT=<Godot の実行ファイル>] python3 engine/tests/godot_look/shoot_godot.py [--only forward|compat|lit|field]
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import scene

HERE = Path(__file__).resolve().parent
GODOT = "/Applications/Godot.app/Contents/MacOS/Godot"


def main():
    godot = os.environ.get("GODOT", GODOT)
    refs = HERE / "refs"
    refs.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="kega-godot-look-") as tmp:
        work = Path(tmp).resolve()
        shutil.copytree(HERE / "godot", work / "project")
        scenes = {
            key: [{"x0": x0, "x1": x1, "y0": y0, "y1": y1, "layer": layer, "light": scene.light(color, glow)} for x0, x1, y0, y1, layer, color, glow in rects]
            for key, rects in scene.SCENES.items()
        }
        only = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else ""
        for method, prefix in [("forward_plus", "forward"), ("gl_compatibility", "compat")]:
            if only and only != prefix and not (only in ("lit", "field") and prefix == "compat"):
                continue
            cases = [] if only in ("lit", "field") else [{"name": name, **scene.case(prefix, name)} for name, _ in scene.CASES[prefix]]
            if prefix == "compat" and only != "field":
                cases += [lit(name) for name, _ in scene.LIT_CASES]
            if prefix == "compat" and only != "lit":
                cases += [{"name": name, **scene.field_case(name)} for name, _ in scene.FIELD_CASES]
            spec = work / f"{prefix}.json"
            spec.write_text(json.dumps({"scenes": scenes, "cases": cases}))
            shots = work / prefix
            shots.mkdir()
            subprocess.run([godot, "--always-on-top", "--path", str(work / "project"), "--rendering-method", method, "--", str(shots), str(spec)], check=True, capture_output=True)
            for c in cases:
                shutil.copy(shots / f"{c['name']}.png", refs / f"{prefix}_{c['name']}.png")
                print(f"godot-look: refs/{prefix}_{c['name']}.png")


def lit(name):
    c = scene.lit_case(name)
    return {**c, "name": name, "tonemap": "aces", "eye": scene.EYE, "sky": scene.godot_sky(c["sky"]), "plates": scene.plates()}


if __name__ == "__main__":
    main()
