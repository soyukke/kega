#!/usr/bin/env python3
"""Make the shared picture with start({ image: { width: 1200, height: 675 } }) on a tall phone, a wide phone and a desk, in
Chrome (and WebKit when kugi pins it): every picture must be the one a 1200 x 675 screen makes, and the screen must stay as it was."""

import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import look_shots  # noqa: E402

if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="kega-fixed-image-") as tmp:
        game = look_shots.prepare(HERE, Path(tmp).resolve())
        if look_shots.built_web(game):
            print(look_shots.run(*look_shots.node(), HERE / "web.cjs", game / "web", timeout=240), end="")
