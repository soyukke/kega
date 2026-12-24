"""Test songs whose sample value is the position: every sample of a song is a straight line over its 2 s loop, on a
band of its own, so one rendered sample tells which song sounds and where it is. bgm_first.wav and bgm_first_top.wav
rise from 0.1 to 0.4 and bgm_second.wav from 0.5 to 0.9 (one bar of the manifest is 2 s). A time stretcher does not
keep such a line, so bgm_clicks.wav has a 10 ms tone every CLICK ms instead."""

import json
import math
import struct
import wave

RATE = 44100
SECONDS = 2.0
BANDS = [(0.1, 0.4), (0.5, 0.9)]
CLICK = 500
SONGS = {"bgm_first": 0, "bgm_first_top": 0, "bgm_second": 1}


def write_song(path, samples):
    with wave.open(str(path), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes(b"".join(struct.pack("<h", int(round(s * 32767))) for s in samples))


def write_ramps(audio):
    audio.mkdir(parents=True, exist_ok=True)
    n = int(RATE * SECONDS)
    for name, band in SONGS.items():
        low, high = BANDS[band]
        write_song(audio / f"{name}.wav", (low + (high - low) * k / n for k in range(n)))
    every = RATE * CLICK // 1000
    write_song(audio / "bgm_clicks.wav", (0.6 * math.sin(2 * math.pi * 1000 * k / RATE) if k % every < 441 else 0.0 for k in range(n)))
    (audio / "manifest.json").write_text(json.dumps({"bar": 2, "sounds": {name: {"file": f"{name}.wav"} for name in [*SONGS, "bgm_clicks"]}}))


def where(value):
    """(song, ms) of one sample with the gains taken out, or None in silence and between the bands (a fade)."""
    for song, (low, high) in enumerate(BANDS):
        if low - 0.001 <= value <= high + 0.001:
            return song, (value - low) / (high - low) * SECONDS * 1000
    return None


def apart(a, b):
    """The distance of two positions on the loop, in ms."""
    span = SECONDS * 1000
    gap = abs(a - b) % span
    return min(gap, span - gap)
