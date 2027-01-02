#!/usr/bin/env python3
"""Break one pixel with a game's shader (NaN, negative, too large) and check that the glow does not carry it to the others:
every other pixel must be as it is when that pixel is 0. With Look.glow_cap, a pixel above the cap must glow as one at the cap does.
Options are those of look_shots.py."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import look_shots  # noqa: E402

if __name__ == "__main__":
    look_shots.check(HERE, looks=10, pictures=11)
