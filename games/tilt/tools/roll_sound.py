#!/usr/bin/env python3
"""Write web/audio/roll.wav: a 1-second rolling rumble that loops without a seam.

Every partial has a whole number of cycles in the loop, so the last sample leads into the first.
Usage: python3 games/tilt/tools/roll_sound.py
"""

import math
import random
import struct
import wave
from pathlib import Path

RATE = 22050
OUT = Path(__file__).resolve().parents[1] / "web" / "audio" / "roll.wav"


def main():
    rng = random.Random(7)
    partials = [(hz, rng.random() * math.tau, 1.0 / hz ** 0.8) for hz in range(30, 900, 3)]
    wobble = [(hz, rng.random() * math.tau) for hz in (5, 9, 13)]
    samples = []
    for n in range(RATE):
        t = n / RATE
        value = sum(a * math.sin(math.tau * hz * t + p) for hz, p, a in partials)
        envelope = 1.0 + 0.25 * sum(math.sin(math.tau * hz * t + p) for hz, p in wobble) / len(wobble)
        samples.append(value * envelope)
    peak = max(abs(v) for v in samples)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", round(v / peak * 0.8 * 32767)) for v in samples))


if __name__ == "__main__":
    main()
