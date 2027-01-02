#!/usr/bin/env python3
"""Draw a ball with a stretched, mirrored or leaning basis and the same shape with the basis baked into its points and normals,
and check that the two pictures are the same: lit, through a game's shader, in a row and with an aura. The normals of a stretched ball
with a detail and with panels must be the same on every host. Options are those of look_shots.py."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import look_shots  # noqa: E402

if __name__ == "__main__":
    look_shots.check(HERE, looks=1, pictures=16)
