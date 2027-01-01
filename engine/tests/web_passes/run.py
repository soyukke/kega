#!/usr/bin/env python3
"""切り抜き・足し算・後ろの絵の段を全部持つ場面を Web の host で描き、落ち着いた後のコマでプログラムを選び直す材質が無いか、
影の絵を灯りの数だけ描くか、奥行きの絵に、後ろを読む形の自分は入らず、半透明の親の下の不透明な部品は入るかを、Chrome と WebKit で見る。
次の 3 つは今も選び直す (ここでは見ない): 動きを読む画面効果の間の下描き、両面で透ける glb の材質 (1 つにつき 2 回)、映り込みの環境マップを別の絵に替えたコマ。
--png-dir <dir> で絵を残す。"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent / "mesh_wear"))
import models


def edited(data, change):
    size = int.from_bytes(data[12:16], "little")
    doc = json.loads(data[20:20 + size])
    change(doc)
    return models.assets.pack_glb(doc, data[28 + size:])


def lamp(doc):
    doc["extensionsUsed"] = ["KHR_lights_punctual"]
    doc["extensions"] = {"KHR_lights_punctual": {"lights": [{"type": "point", "intensity": 2.0}]}}
    doc["nodes"][0]["children"] = [1]
    doc["nodes"].append({"translation": [0.0, 0.0, 1.0], "extensions": {"KHR_lights_punctual": {"light": 0}}})


def case(doc):
    [plate] = doc["meshes"][0]["primitives"]
    doc["materials"][0].update(alphaMode="BLEND", name="clear")
    doc["materials"].append({"name": "solid", "pbrMetallicRoughness": {"metallicFactor": 0.0}})
    doc["meshes"].append({"primitives": [{**plate, "material": 1}]})
    doc["nodes"][0]["children"] = [1]
    doc["nodes"].append({"mesh": 1, "translation": [-0.7, 0.0, 0.0], "scale": [0.5, 1.0, 1.0]})


def main():
    node = ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]
    if subprocess.run([*node, "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("web passes: playwright-core が無いので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-web-passes-") as tmp:
        game = Path(tmp).resolve() / "passes"
        shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "__pycache__"))
        (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
        (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
        models.write(game / "web/models")
        (game / "web/models/bend.glb").write_bytes(models.assets.bend())
        for change, bump in ((lamp, 0.5), (case, 0.0)):
            plain = models.sheet(models.rich("plain"), [models.paint, models.surface, models.bumps, models.lamps], bump)
            (game / f"web/models/{change.__name__}.glb").write_bytes(edited(plain, change))
        subprocess.run([ROOT / "kega", "_verify-build", game, "web-fast"], cwd=ROOT, check=True)
        out = [str(Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve())] if "--png-dir" in sys.argv else []
        subprocess.run([*node, HERE / "browser.cjs", game / "web", *out], cwd=ROOT, check=True, timeout=120)


if __name__ == "__main__":
    main()
