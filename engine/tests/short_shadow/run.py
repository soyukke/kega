#!/usr/bin/env python3
"""Shoot the same place with the default shadow_far and with a short one, with a fine and a coarse shadow map, with the physical
shading and on a high floor, and check that the shadows are there and the same. Options are those of look_shots.py."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import look_shots  # noqa: E402

if __name__ == "__main__":
    look_shots.check(HERE, looks=6, pictures=2)
