#!/usr/bin/env python3
"""Draw patches of light from 1/512 to 23 in six hues under Looks with contrast, saturation, vignette, lift and a glow,
and check that every host shows the same colors. Options are those of look_shots.py."""

import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import look_shots  # noqa: E402

if __name__ == "__main__":
    look_shots.check(HERE, looks=8, pictures=1)
