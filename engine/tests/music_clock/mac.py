#!/usr/bin/env python3
"""Verify event_music on the Mac host without a window or sound: the real mac_audio graph renders offline (AVAudioEngine
manual rendering) while script.kizu plays the ramps of ramps.py (loops, sound_speed, one second without a host frame,
mute, a change at the bar, cut_music, no watch_music) and then the clicks (music rates, a stopped engine), and each
position mac_music_poll sends is compared with the position heard in the samples rendered up to then. Skipped off
macOS."""

import platform
import subprocess
import sys
import tempfile
from array import array
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from ramps import CLICK, RATE, SECONDS, where, write_ramps  # noqa: E402
from run import find_kizu, package  # noqa: E402

BLOCK = 735
GAIN = 0.495
MUTED = range(131, 147)
SETTLE = 20
CLICKS = 2


def tones(samples, first):
    """The middle of every tone from the sample first on, weighted by its energy: a stretched tone keeps its middle."""
    found, loud = [], [k for k in range(first, len(samples)) if abs(samples[k]) > 1500]
    for k in loud:
        if not found or k - found[-1][-1] > RATE // 20:
            found.append([])
        found[-1].append(k)
    return [sum(k * samples[k] ** 2 for k in tone) / sum(samples[k] ** 2 for k in tone) for tone in found]


def click_gaps(samples, told):
    """How far the reported position is ahead of the tone heard, in ms, for every tone between two reports."""
    gaps = []
    for middle in tones(samples, told[0][0]):
        for (at, ms), (later, then) in zip(told, told[1:]):
            if at <= middle < later and 0 < then - ms < 60:
                off = (ms + (then - ms) * (middle - at) / (later - at) - 5) % CLICK
                gaps.append((at // BLOCK, off if off < CLICK / 2 else off - CLICK))
    return gaps


def main():
    if platform.system() != "Darwin":
        print("music-clock mac: macOS ではないので飛ばす")
        return
    with tempfile.TemporaryDirectory(prefix="kega-music-clock-mac-") as tmp:
        work = Path(tmp).resolve()
        exe = work / "probe"
        subprocess.run([find_kizu(), "build", "--target", "native", "-o", str(exe), str(package(work, "mac_main.kizu", "mac_probe.kizu", "script.kizu"))], check=True)
        write_ramps(work / "probe-assets/audio")
        take = work / "take.raw"
        numbers = [int(word) for word in subprocess.run([str(exe), str(take)], check=True, capture_output=True, text=True).stdout.split()]
        samples = array("h")
        samples.frombytes(take.read_bytes())
    rows = [numbers[k:k + 5] for k in range(0, len(numbers), 5)]
    told, order, off, turned, wrong = None, [], [], 0, []
    for i, rendered, count, song, ms in rows:
        if count == 0:
            continue
        if song != told:
            told, turned = song, i
            order.append(song)
        value = samples[rendered * BLOCK - 1] / 32767 / GAIN
        if song < 0 or song == CLICKS or i < turned + SETTLE or i in range(MUTED[0], MUTED[-1] + SETTLE):
            continue
        heard = where(value)
        if heard is None or heard[0] != song:
            wrong.append((i, song, ms, round(value, 3)))
            continue
        late = (heard[1] - ms) % (SECONDS * 1000)
        if 20 < heard[1] < SECONDS * 1000 - 5:
            off.append(late if late < SECONDS * 500 else late - SECONDS * 1000)
    ms_of = {i: ms for i, _, count, song, ms in rows if count and song >= 0}
    clicks = click_gaps(samples, [(rendered * BLOCK, ms) for i, rendered, count, song, ms in rows if count and song == CLICKS and i >= 390 + SETTLE])
    gap = (ms_of[31] - ms_of[30]) % (SECONDS * 1000)
    checks = [
        ("曲の順", order == [0, 1, -1, 0, CLICKS, -1, CLICKS], f"{order}"),
        ("知らせた位置と聞こえた位置の差", len(off) > 150 and not wrong and -3 <= min(off) and max(off) <= 3, f"{min(off):.1f}..{max(off):.1f} ms ({len(off)} コマ) 違う曲 {wrong[:3]}"),
        ("曲の速さを変えた時の差", len(clicks) > 12 and all(-30 <= late <= 30 for _, late in clicks), f"{min(late for _, late in clicks):.1f}..{max(late for _, late in clicks):.1f} ms ({len(clicks)} 打)"),
        ("1 秒コマが来ない間", 990 <= gap <= 1040, f"{gap:.0f} ms 進んだ"),
        ("消音の間", all(i in ms_of for i in MUTED), "続けて知らせる"),
        ("cut_music の次のコマ", next(song for i, _, count, song, _ in rows if i == 301 and count) == -1, "鳴っていない"),
        ("watch_music をやめた後", all(count == 0 for i, _, count, _, _ in rows if 360 < i <= 390), "知らせない"),
    ]
    for label, ok, said in checks:
        print(f"music-clock mac: {label}: {said}{'' if ok else ' ← 落ちた'}")
    failed = [label for label, ok, _ in checks if not ok]
    if failed:
        raise SystemExit("music-clock mac: 落ちた: " + "、".join(failed))


if __name__ == "__main__":
    main()
