#!/usr/bin/env python3
"""Draw a small scene under mixed Looks through the real hosts and compare the pictures (Mac, Chrome, WebKit, --windows for D3D11).
The first 20 cross five ways to shade a face with shadow_near and canopy. The rest put fog_mie over lit and unlit faces and
compare set_env, set_sky and set_sun with the same values written in the Look. --no-web draws on Mac only and --png-dir <dir>
keeps the pictures."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent / "sun_path"), str(HERE.parent / "draw_order")]
import stage
import models

HAZE = 20
WRITTEN = 25
PICTURES = 28


def dress(work, game):
    (game / "web/models").mkdir()
    (game / "web/models/leaf.glb").write_bytes(models.leaf())


PAGES = [[[str(k), k]] for k in range(PICTURES) if not HAZE <= k < WRITTEN]
PAGES += [[[str(k), k] for k in range(HAZE, WRITTEN)] + [["back", HAZE]]]

if __name__ == "__main__":
    stage.main(HERE, PAGES, dress)
