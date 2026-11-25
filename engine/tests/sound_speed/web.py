#!/usr/bin/env python3
"""Verify sound_speed on the Web host without sound: engine/web/audio.js runs in an OfflineAudioContext in Chrome
(and WebKit when kugi pins it), driven frame by frame the way host.js does (the same scenes as mac.py), and the pitch
of each part and the wave while the speed changes every frame are measured. --keep <dir> keeps the takes as wav.
Skipped when playwright-core is missing."""

import os
import shutil
import subprocess
import sys
import tempfile
import wave
from array import array
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from tones import RATE, check, write_tones  # noqa: E402


def main():
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node"]
    else:
        command = ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("sound-speed web: playwright-core が無い (kugi が無い) ので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-sound-speed-web-") as tmp:
        work = Path(tmp).resolve()
        site = work / "site"
        site.mkdir()
        shutil.copy(HERE / "web.html", site)
        shutil.copy(ROOT / "engine/web/audio.js", site)
        write_tones(site / "audio")
        out = work / "take"
        names = subprocess.run(command + [str(HERE / "web.cjs"), str(site), str(out)], cwd=ROOT, timeout=300, check=True, capture_output=True, text=True).stdout.split()
        failed = []
        for name in names:
            samples = array("h")
            samples.frombytes(Path(f"{out}.{name}.raw").read_bytes())
            if "--keep" in sys.argv:
                with wave.open(str(Path(sys.argv[sys.argv.index("--keep") + 1]) / f"web_{name}.wav"), "wb") as keep:
                    keep.setnchannels(1)
                    keep.setsampwidth(2)
                    keep.setframerate(RATE)
                    keep.writeframes(samples.tobytes())
            failed += [f"{name}: {label}" for label in check([x / 32767 for x in samples], f"sound-speed web {name}")]
        if failed:
            raise SystemExit("sound-speed web: 落ちた: " + "、".join(failed))


if __name__ == "__main__":
    main()
