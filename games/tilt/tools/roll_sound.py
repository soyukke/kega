#!/usr/bin/env python3
"""Write web/audio/roll.wav: a soft, warm 1-second wooden marble-rolling loop without a seam.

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
    rng = random.Random(19)
    partials = []
    for hz in range(80, 460, 2):
        # Smooth wooden-board resonance centered near 190 Hz with steep roll-off at both ends.
        dist = (math.log2(hz / 190.0)) / 0.55
        weight = math.exp(-0.5 * dist * dist)
        if hz < 110:
            weight *= (hz - 75.0) / 35.0
        partials.append((hz, rng.random() * math.tau, weight / math.sqrt(hz)))
    wobble = [(hz, rng.random() * math.tau) for hz in (4, 7, 11)]
    samples = []
    for n in range(RATE):
        t = n / RATE
        value = sum(a * math.sin(math.tau * hz * t + p) for hz, p, a in partials)
        envelope = 1.0 + 0.18 * sum(math.sin(math.tau * hz * t + p) for hz, p in wobble) / len(wobble)
        samples.append(value * envelope)
    peak = max(abs(v) for v in samples) or 1.0
    # Keep level gentle (-16 dBFS peak, ~-29 dBFS RMS) so continuous rolling stays unobtrusive.
    scale = 0.16 * 32767.0 / peak
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(struct.pack("<h", round(v * scale)) for v in samples))


if __name__ == "__main__":
    main()
