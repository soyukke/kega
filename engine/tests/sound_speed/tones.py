"""Test tones for the sound_speed host checks: pure sines whose pitch shows the speed, written as 16-bit wav.
se.wav 1000 Hz for 3 s, loop.wav 600 Hz for exactly 1 s (it loops without a seam), bgm_tone.wav 300 Hz and
bgm_alt.wav 450 Hz for 2 s (one bar of the manifest).

The take has 5 scenes, each from a fresh start: 0 an effect (3.2 s, 0.45 from 1 s to 2 s while it plays), 1 a loop
and 2 the BGM (the same), 3 the BGM and a loop while the speed jumps between 0.45 and 1 every frame from 0.3 s, 4 the
BGM at 0.45 that switches to another song at the next bar (asked at 0.5 s; the bar is 2 s of the song, so about 4.5 s
at 0.45)."""

import json
import math
import struct
import wave
from pathlib import Path

RATE = 44100
TONES = {"se": (1000, 3.0), "loop": (600, 1.0), "bgm_tone": (300, 2.0), "bgm_alt": (450, 2.0)}
SCENES = [3.2, 3.2, 3.2, 3.2, 6.0]


def write_tones(audio):
    audio.mkdir(parents=True, exist_ok=True)
    for name, (freq, seconds) in TONES.items():
        n = int(RATE * seconds)
        frames = b"".join(struct.pack("<h", int(round(0.5 * 32767 * math.sin(2 * math.pi * freq * k / RATE)))) for k in range(n))
        with wave.open(str(audio / f"{name}.wav"), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(RATE)
            out.writeframes(frames)
    (audio / "manifest.json").write_text(json.dumps({"bar": 2, "sounds": {name: {"file": f"{name}.wav"} for name in TONES}}))


def frequency(samples, start, end, rate=RATE):
    a, b = int(start * rate), int(end * rate)
    cross = []
    for k in range(a + 1, b):
        x0, x1 = samples[k - 1], samples[k]
        if x0 <= 0 < x1:
            cross.append(k - 1 + x0 / (x0 - x1) if x0 != x1 else k)
    if len(cross) < 3:
        return 0.0
    return (len(cross) - 1) * rate / (cross[-1] - cross[0])


def level(samples, start, end, rate=RATE):
    part = samples[int(start * rate):int(end * rate)]
    return math.sqrt(sum(x * x for x in part) / max(len(part), 1))


def jumps(samples, start, end, rate=RATE):
    """The largest second difference over the part, and the most two sines at 600 Hz or lower with that peak can have
    (a cut or a jump in the wave is far above it)."""
    a, b = int(start * rate), int(end * rate)
    worst = 0.0
    for k in range(a + 2, b):
        worst = max(worst, abs(samples[k] - 2 * samples[k - 1] + samples[k - 2]))
    peak = max(abs(x) for x in samples[a:b])
    return worst, 2 * peak * (2 * math.pi * 600 / rate) ** 2


def gaps(samples, start, end, rate=RATE, block=0.01):
    """The quietest 10 ms block against the median block (0 means a gap)."""
    a, b = int(start * rate), int(end * rate)
    size = int(block * rate)
    blocks = [math.sqrt(sum(x * x for x in samples[k:k + size]) / size) for k in range(a, b - size, size)]
    ordered = sorted(blocks)
    middle = ordered[len(ordered) // 2] or 1e-9
    return min(blocks) / middle


CHECKS = [
    (0, "効果音 1.0", 0.3, 0.9, 1000),
    (0, "効果音を鳴らしている間に 0.45", 1.3, 1.9, 450),
    (0, "効果音 1.0 に戻す", 2.3, 2.9, 1000),
    (1, "ループ 1.0", 0.3, 0.9, 600),
    (1, "ループ 0.45", 1.3, 1.9, 270),
    (1, "ループ 1.0 に戻す", 2.3, 2.9, 600),
    (2, "BGM 1.0", 0.3, 0.9, 300),
    (2, "BGM 0.45", 1.3, 1.9, 135),
    (2, "BGM 1.0 に戻す", 2.3, 2.9, 300),
    (4, "0.45 の BGM、小節の前", 3.7, 4.2, 135),
    (4, "0.45 の BGM、小節で替えた後", 5.2, 5.8, 202.5),
]


def scene_start(scene):
    return sum(SCENES[:scene])


def check(samples, name):
    failed = []
    for scene, label, start, end, want in CHECKS:
        at = scene_start(scene)
        got = frequency(samples, at + start, at + end)
        ok = abs(got - want) <= want * 0.02
        print(f"{name}: {label}: {got:.1f} Hz (目標 {want} Hz){'' if ok else ' ← ずれた'}")
        if not ok:
            failed.append(label)
    at = scene_start(3)
    quiet = gaps(samples, at + 0.5, at + 3.1)
    worst, bound = jumps(samples, at + 0.5, at + 3.1)
    print(f"{name}: 毎フレーム速さを 0.45..1 で変える 2.6 秒: 2 階差分の最大 {worst:.5f} (2 つの正弦波の上限 {bound:.5f})、最も静かな 10 ms / 中央 {quiet:.2f}")
    if worst > bound:
        failed.append("毎フレーム変えると跳ねる")
    if quiet < 0.3:
        failed.append("毎フレーム変えると切れる")
    return failed
