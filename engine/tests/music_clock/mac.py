#!/usr/bin/env python3
"""Verify event_music on the Mac host without a window or sound: the real mac_audio graph renders offline (AVAudioEngine
manual rendering) while script.kizu plays the ramps of ramps.py (loops, sound_speed, one second without a host frame,
mute, a change at the bar, cut_music, no watch_music, music rates, a stopped engine), and each position mac_music_poll
sends is compared with the position heard in the samples rendered up to then. Then the graph runs in real time with the
main mixer at 0 and stops five times, first with the song alone and then with a loop that starts the engine before the
song: the layers have to start on one sample and the song and the loop from the head.
Skipped off macOS."""

import platform
import subprocess
import sys
import tempfile
from array import array
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from ramps import RATE, SECONDS, where, write_ramps  # noqa: E402
from run import find_kizu, package  # noqa: E402

BLOCK = 735
GAIN = 0.495
MUTED = range(131, 147)
STOPPED = 760
LIVE = 1000
SETTLE = 20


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
    live = [row[1:4] for row in rows if row[0] >= LIVE]
    rows = [row for row in rows if row[0] < LIVE]
    told, order, off, turned, wrong = None, [], [], 0, []
    for i, rendered, count, song, ms in rows:
        if count == 0:
            continue
        if song != told:
            told, turned = song, i
            order.append(song)
        value = samples[rendered * BLOCK - 1] / 32767 / GAIN
        if song < 0 or not 20 < ms < SECONDS * 1000 - 20 or i < turned + SETTLE or i in range(MUTED[0], MUTED[-1] + SETTLE) or i in range(STOPPED, STOPPED + SETTLE):
            continue
        heard = where(value)
        if heard is None or heard[0] != song:
            wrong.append((i, song, ms, round(value, 3)))
            continue
        late = (heard[1] - ms) % (SECONDS * 1000)
        off.append(late if late < SECONDS * 500 else late - SECONDS * 1000)
    ms_of = {i: ms for i, _, count, song, ms in rows if count and song >= 0}
    gap = (ms_of[31] - ms_of[30]) % (SECONDS * 1000)
    checks = [
        ("曲の順", order == [0, 1, -1, 0, -1, 0], f"{order}"),
        ("知らせた位置と聞こえた位置の差", len(off) > 600 and not wrong and -4 <= min(off) and max(off) <= 4, f"{min(off):.1f}..{max(off):.1f} ms ({len(off)} コマ) 違う曲 {wrong[:3]}"),
        ("1 秒コマが来ない間", 990 <= gap <= 1040, f"{gap:.0f} ms 進んだ"),
        ("消音の間", all(i in ms_of for i in MUTED), "続けて知らせる"),
        ("AVAudioEngine が止まって動いた後", all(i in ms_of for i in range(STOPPED + SETTLE, 900)), "鳴り直して知らせる"),
        ("cut_music の次のコマ", next(song for i, _, count, song, _ in rows if i == 301 and count) == -1, "鳴っていない"),
        ("watch_music をやめた後", all(count == 0 for i, _, count, _, _ in rows if 360 < i <= 390), "知らせない"),
    ]
    if live:
        checks += [
            ("実時間の層のずれ", all(gap == 0 for gap, _, _ in live), f"{[gap for gap, _, _ in live]} サンプル"),
            ("実時間で engine を動かし直した後の BGM とループ", len(live) == 6 and all(0 < played < 0.8 * RATE for played in [row[1] for row in live] + [row[2] for row in live[3:]]), f"始まってからの BGM とループ {[row[1:] for row in live]} サンプル"),
        ]
    else:
        print("music-clock mac: 音の機器が無いので実時間の検査は飛ばす")
    for label, ok, said in checks:
        print(f"music-clock mac: {label}: {said}{'' if ok else ' ← 落ちた'}")
    failed = [label for label, ok, _ in checks if not ok]
    if failed:
        raise SystemExit("music-clock mac: 落ちた: " + "、".join(failed))


if __name__ == "__main__":
    main()
