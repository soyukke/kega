#!/usr/bin/env python3
"""Move the sun with set_sun through the real hosts and compare the pictures (Mac, Chrome, WebKit, --windows for D3D11).
Each style is drawn without the call, with the Look's own sun, with another sun, with that sun written in the Look, and
after the call stopped. The rest checks the shadow's way, the dusk, the sun in the sky, a sun halfway between two
reflection maps, a set_sky without set_sun and how often a moving sun rebuilds the Web reflection map. --no-web draws on Mac only and
--png-dir <dir> keeps the pictures."""

from pathlib import Path

import stage
import fixture
import reflect

STYLES = 4
STEPS = 4
DISK = 29
BETWEEN = 31


def span(first, limit):
    return [[str(k), k] for k in range(first, limit)]


def dress(work, game):
    (game / "web/images").mkdir()
    fixture.photo(work / "flat.hdr", work / "runs.hdr")
    reflect.bake(work / "flat.hdr", game / "web/images/sky.png", 512)


PAGES = [page for k in range(0, STYLES * STEPS, STEPS) for page in (span(k, k + 3) + [[f"back{k // STEPS}", k]], span(k + 3, k + 4))]
PAGES += [span(STYLES * STEPS, DISK), span(DISK, BETWEEN)] + [span(k, k + 1) for k in range(BETWEEN, BETWEEN + 4)]

if __name__ == "__main__":
    stage.main(Path(__file__).resolve().parent, PAGES, dress)
