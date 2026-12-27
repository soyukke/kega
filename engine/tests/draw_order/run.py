#!/usr/bin/env python3
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import models

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
KIZU = os.environ.get("KIZU", "kizu")
LIGHTS = ["plain", "sky", "compatibility", "sunpass", "occlusion"]
STILL = ["shapes", "rings", "materials", "models", "bare", "mirrored", "nested", "loose", "leaves", "streams", "dressed", "everything", "resonant", "renewed", "sparse", "crowded", "relayed", "strictLoose"]
MOVING = ["movingShapes", "movingModels", "movingLeaves", "movingEverything"]
SHORT = ["materials", "everything"]
SWITCH = "let crowding = true;"
POST = 'const GAME_POST = "";'
MOTION = 'const GAME_POST = "rgb = vec3(abs(motion) * 30.0, fract(depth * 0.7));";'
STRAY_PIXELS = 8
STRAY_LEVELS = 16


def run(*args):
    done = subprocess.run([str(a) for a in args], capture_output=True, text=True)
    if done.returncode != 0:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-3000:]}\n{done.stderr[-3000:]}")


def swap(text, old, new):
    assert text.count(old) == 1, f"look.js: expected one {old!r}"
    return text.replace(old, new)


def prepare(work):
    package = work / "probe"
    shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
    shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    web = work / "web"
    run(KIZU, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", web / "dist", package)
    models.write(web / "models")
    shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
    for name in ("browser.html", "stage.js"):
        shutil.copy(HERE / name, web)
    crowds = (ROOT / "engine/web/look.js").read_text()
    singles = swap(crowds, SWITCH, SWITCH.replace("true", "false"))
    for name, text in (("crowds", crowds), ("singles", singles)):
        (web / f"{name}.js").write_text(text)
        (web / f"{name}-motion.js").write_text(swap(text, POST, MOTION))
    return web


def main():
    parser = argparse.ArgumentParser(description="Draw random scenes full of coplanar faces with and without crowds. Both must give the same picture, and crowds must need fewer draws.")
    parser.add_argument("--scenes", help="only these scenes, under every light")
    parser.add_argument("--seeds", default="1", help="for example 1,2,3")
    parser.add_argument("--steps", type=int, default=5)
    args = parser.parse_args()
    seeds = [int(seed) for seed in args.seeds.split(",")]
    wanted = args.scenes.split(",") if args.scenes else None
    jobs = []
    for light in range(len(LIGHTS)):
        still = [name for name in STILL if name in wanted] if wanted else STILL if light == 0 else SHORT
        jobs.append({"light": light, "motion": False, "scenes": still, "seeds": seeds})
    jobs.append({"light": 0, "motion": True, "scenes": [name for name in MOVING if not wanted or name in wanted], "seeds": seeds})
    with tempfile.TemporaryDirectory(prefix="kega-draw-order-") as temp:
        work = Path(temp).resolve()
        web = prepare(work)
        run("node", HERE / "browser.cjs", web, json.dumps({"jobs": [job for job in jobs if job["scenes"]], "steps": args.steps, "out": str(work / "rows.json")}))
        rows = json.loads((work / "rows.json").read_text())
    names = lambda row: f"{row['scene']} ({LIGHTS[row['light']]}, seed {row['seed']}, step {row['step']})"
    wrong = [f"{names(row)}: {row['pixels']} pixels by up to {row['most']}/255" for row in rows if row["pixels"] > STRAY_PIXELS or row["most"] > STRAY_LEVELS]
    assert not wrong, "crowds change the picture:\n" + "\n".join(wrong)
    crowds, singles = (sum(row["draws"][side] for row in rows) for side in (0, 1))
    for scene in dict.fromkeys(row["scene"] for row in rows):
        own = [row["draws"] for row in rows if row["scene"] == scene]
        assert sum(pair[0] for pair in own) < sum(pair[1] for pair in own), f"{scene}: crowds do not save draws"
    stray = [row for row in rows if row["pixels"] > 0]
    print(f"{len(rows)} random frames: the same picture with {crowds:,} draws instead of {singles:,}")
    for row in stray:
        print(f"{names(row)}: {row['pixels']} pixels differ by {row['most']}/255")


if __name__ == "__main__":
    main()
