#!/usr/bin/env python3
"""The assets step stops a game that ships on Windows with an effect that only has an mp3, which would be silent there."""

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import verify


def silent(targets, *names):
    with tempfile.TemporaryDirectory(prefix="kega-win-effects-") as tmp:
        audio = Path(tmp) / "web/audio"
        audio.mkdir(parents=True)
        for name in names:
            (audio / name).touch()
        (Path(tmp) / "kega.json").write_text(json.dumps({} if targets is None else {"targets": targets}))
        return verify.effects_without_wav(Path(tmp))


assert silent(None, "hit.mp3", "roll.mp3", "roll.wav", "bgm_theme.mp3") == ["hit.mp3"]
assert silent(["web", "win"], "hit.mp3") == ["hit.mp3"]
assert silent(["web", "roblox"], "hit.mp3") == []
assert silent(None, "hit.wav", "bgm_theme.mp3") == []
print("win_effects: ok")
