#!/usr/bin/env python3
"""Web の host が GPU に頼む物を Chrome と WebKit で見る: 縁ならしの倍率を GPU の持つ倍率から選ぶか、透明な画素の色を捨てる画像の読み方でも切り抜きの縁が黒くならないか、
後から届いた glb が先に届いた glb と同じ絵になり、シェーダーを増やさないか、裏から透ける割合だけが違う材質がシェーダーを分け合うか、
遊びの途中で初めて要るシェーダーを、画面を止めずに裏で用意し、できるまでその物だけを外して描くか。
--png-dir <dir> で絵を残す。"""

import math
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

THROUGH = "KHR_materials_diffuse_transmission"


def punched(x, y):
    return (*models.paint(x, y)[:3], 255 if math.hypot(x % 32 - 15.5, y % 32 - 15.5) > 9.0 else 0)


def leaf(through):
    one = models.woven("leaf", (0.95, 0.9, 0.9))
    one["extensions"][THROUGH]["diffuseTransmissionFactor"] = through
    return models.sheet(one, [punched, models.surface, models.bumps], 0.5, [THROUGH])


def plate():
    return models.sheet(models.rich("plate"), [models.paint, models.surface, models.bumps, models.lamps], 0.5)


def glass():
    return models.sheet(models.look("glass", (0.8, 0.95, 1.0), 0.0, 0.2, baseColorTexture={"index": 0}, alphaMode="BLEND", doubleSided=True), [models.frost], 0.5)


def parts():
    return {"weak": leaf(0.2), "strong": leaf(0.45), "early": plate(), "late": plate(), "glass": glass()}


def main():
    node = ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]
    if subprocess.run([*node, "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("web programs: playwright-core が無いので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-web-programs-") as tmp:
        game = Path(tmp).resolve() / "programs"
        shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "__pycache__"))
        (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
        (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
        folder = game / "web/models"
        folder.mkdir()
        for name, data in parts().items():
            (folder / f"{name}.glb").write_bytes(data)
        subprocess.run([ROOT / "kega", "_verify-build", game, "web-fast"], cwd=ROOT, check=True)
        out = [str(Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve())] if "--png-dir" in sys.argv else []
        subprocess.run([*node, HERE / "browser.cjs", game / "web", *out], cwd=ROOT, check=True, timeout=300)


if __name__ == "__main__":
    main()
