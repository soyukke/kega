#!/usr/bin/env python3
"""Verify sound_speed on the Mac host without a window or sound: the real mac_audio graph (effects, loop_set and the
BGM) renders offline (AVAudioEngine manual rendering) while a script plays test tones and changes the speed, and the
pitch of each part and the wave while the speed changes every frame are measured. --keep <file.wav> keeps the take.
Skipped off macOS."""

import os
import platform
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
from run import find_kizu  # noqa: E402
from tones import RATE, check, write_tones  # noqa: E402


def main():
    if platform.system() != "Darwin":
        print("sound-speed mac: macOS ではないので飛ばす")
        return
    with tempfile.TemporaryDirectory(prefix="kega-sound-speed-mac-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "mac_probe.kizu", src / "engine/zz_sound_speed_probe.kizu")
        shutil.copy(HERE / "mac_main.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / "probe"
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        write_tones(work / "probe-assets/audio")
        take = work / "take.raw"
        subprocess.run([str(exe), str(take)], check=True)
        samples = array("h")
        samples.frombytes(take.read_bytes())
        if "--keep" in sys.argv:
            with wave.open(sys.argv[sys.argv.index("--keep") + 1], "wb") as out:
                out.setnchannels(1)
                out.setsampwidth(2)
                out.setframerate(RATE)
                out.writeframes(samples.tobytes())
        failed = check([x / 32767 for x in samples], "sound-speed mac")
        if failed:
            raise SystemExit("sound-speed mac: 落ちた: " + "、".join(failed))


if __name__ == "__main__":
    main()
