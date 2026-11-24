#!/usr/bin/env python3
"""Read the per-frame times a desktop host writes when KEGA_FRAME_TIMES=<file> is set (engine/kizu/engine/frame_times.kizu)
and sum up what the heavy frames spend their time on.

python3 tools/frame_times.py <file> [--over <ms>] [--top <n>] [--from <s>] [--to <s>]

--over: a frame is heavy when its interval is longer than this (default: 1.2 x the median interval).
--top: how many of the heaviest frames to list (default 10). --from / --to: only the frames started in that span
(seconds from the first frame)."""

import sys
from pathlib import Path

VERSION = "# kega-frame-times 1 us"
SPANS = ["pace", "events", "game", "host", "views", "paint", "upload", "scene", "photos", "present", "other", "log"]
KINDS = ["rect", "line", "arrow", "text", "shade", "image", "ring", "image_polygon", "polygon"]
WAITS = ["pace", "present"]
LATER = ["prepare"]
MODES = {-1: "塗らない (窓が隠れた)", 0: "前のまま", 1: "範囲だけ", 2: "全体", 3: "全体 (覚えた下の層から)", 4: "全体 (覚えた部品の絵を重ねた)", 5: "全体 (覚えた下の層と部品の絵から)"}
LABELS = {
    "pace": "上限の fps まで待つ",
    "events": "入力を読む",
    "game": "ゲーム (app_event・app_frame)",
    "host": "音・知らせ・窓の大きさ",
    "views": "2 つ目のカメラ",
    "paint": "2D の塗り",
    "upload": "GPU へ写す",
    "scene": "3D の命令を作る",
    "photos": "3D の絵を撮る",
    "present": "表示を待つ (Present・垂直同期)",
    "other": "そのほか",
    "log": "時間を書く",
}


def read(path):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    if not lines or lines[0].strip() != VERSION:
        raise SystemExit(f"frame times: {path} の先頭が {VERSION!r} でない")
    names = lines[1].split()
    rows = []
    for number, line in enumerate(lines[2:], start=3):
        values = line.split()
        if not values:
            continue
        if len(values) != len(names):
            raise SystemExit(f"frame times: {path} の {number} 行目の列が {len(values)} 個 (見出しは {len(names)} 個)")
        row = dict(zip(names, (int(v) for v in values)))
        for name in LATER:
            row.setdefault(name, 0)
        rows.append(row)
    return rows


def busy(row):
    return row["interval"] - sum(row[w] for w in WAITS)


def paint_other(row):
    return row["paint"] - row["boxes"] - row["prepare"] - sum(row[k] for k in KINDS)


def percentile(values, share):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(share * len(ordered)))]


def mean(rows, value):
    return sum(value(r) for r in rows) / len(rows) if rows else 0.0


def split(rows, over_us):
    heavy = [r for r in rows if r["interval"] > over_us]
    calm = [r for r in rows if r["interval"] <= over_us]
    return heavy, calm


def breakdown(heavy, calm):
    parts = [(s, LABELS[s], lambda r, s=s: r[s]) for s in SPANS]
    parts.insert(SPANS.index("paint") + 1, ("boxes", "  範囲を測る (字の大きさなど)", lambda r: r["boxes"]))
    parts.insert(SPANS.index("paint") + 2, ("prepare", "  字を先に作る (prepare_text)", lambda r: r["prepare"]))
    at = SPANS.index("paint") + 3
    for k, kind in enumerate(KINDS):
        parts.insert(at + k, (kind, f"  {kind}", lambda r, kind=kind: r[kind]))
    parts.insert(at + len(KINDS), ("paint_other", "  写す・消す・GDI+ の flush", paint_other))
    out = []
    for key, label, value in parts:
        h, c = mean(heavy, value), mean(calm, value)
        count = ""
        if key in KINDS:
            count = f"{mean(heavy, lambda r: r[key + '_n']):.0f} / {mean(calm, lambda r: r[key + '_n']):.0f}"
        out.append((key, label, h, c, count))
    return out


def modes(rows):
    counted = {}
    for r in rows:
        counted[r["mode"]] = counted.get(r["mode"], 0) + 1
    return "・".join(f"{MODES.get(m, m)} {n}" for m, n in sorted(counted.items())) or "-"


def slow_seconds(rows):
    seconds = {}
    for r in rows:
        seconds.setdefault(r["at"] // 1000000, []).append(r)
    rates = {s: len(rs) for s, rs in seconds.items()}
    whole = sorted(rates.items())[1:-1] or sorted(rates.items())
    if not whole:
        return []
    usual = sorted(n for _, n in whole)[len(whole) // 2]
    return [(s, n) for s, n in whole if n < usual * 0.95]


def biggest(row, count):
    parts = [(row[s], s) for s in SPANS if s not in WAITS]
    parts.sort(reverse=True)
    text = []
    for us, s in parts[:count]:
        if us <= 0:
            continue
        detail = ""
        if s == "paint":
            kinds = sorted(((row[k], k) for k in KINDS), reverse=True)
            if kinds[0][0] > 0:
                detail = f" ({kinds[0][1]} {kinds[0][0] / 1000:.2f}×{row[kinds[0][1] + '_n']})"
        text.append(f"{s} {us / 1000:.2f}{detail}")
    return "、".join(text)


def option(name, default):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def report(rows, over_ms=None, top=10):
    if not rows:
        raise SystemExit("frame times: コマが無い")
    intervals = [r["interval"] for r in rows]
    median = percentile(intervals, 0.5)
    over_us = over_ms * 1000 if over_ms is not None else median * 1.2
    seconds = (rows[-1]["at"] + rows[-1]["interval"] - rows[0]["at"]) / 1e6
    print(f"frame times: {len(rows)} コマ・{seconds:.1f} 秒・平均 {len(rows) / max(seconds, 1e-9):.1f} fps")
    print(f"間隔 (ms): 中央 {median / 1000:.2f}・99% {percentile(intervals, 0.99) / 1000:.2f}・最大 {max(intervals) / 1000:.2f}")
    works = [busy(r) for r in rows]
    print(f"待ちを除いた時間 (ms): 中央 {percentile(works, 0.5) / 1000:.2f}・99% {percentile(works, 0.99) / 1000:.2f}・最大 {max(works) / 1000:.2f}")
    slow = slow_seconds(rows)
    if slow:
        print("落ちた秒: " + "、".join(f"{s} 秒目 {n} コマ" for s, n in slow))
    heavy, calm = split(rows, over_us)
    print(f"重いコマ (間隔 > {over_us / 1000:.2f} ms): {len(heavy)} コマ ({100 * len(heavy) / len(rows):.1f}%)")
    if not heavy:
        return
    print(f"塗り方: 重いコマ {modes(heavy)} / ふつうのコマ {modes(calm)}")
    print("1 コマあたり (ms)                     重いコマ  ふつう      差  (数 重い / ふつう)")
    for _key, label, h, c, count in breakdown(heavy, calm):
        if abs(h) < 0.5 and abs(c) < 0.5:
            continue
        pad = 36 - sum(2 if ord(ch) > 0x7F else 1 for ch in label)
        print(f"  {label}{' ' * max(pad, 1)}{h / 1000:8.3f} {c / 1000:7.3f} {(h - c) / 1000:+7.3f}  {count}")
    print(f"重いコマの上位 {min(top, len(heavy))} (間隔・待ちを除いた時間 ms・大きい所):")
    for r in sorted(heavy, key=lambda r: r["interval"], reverse=True)[:top]:
        print(f"  frame {r['frame']} ({r['at'] / 1e6:.2f} 秒): {r['interval'] / 1000:.2f}・{busy(r) / 1000:.2f}・{MODES.get(r['mode'], r['mode'])}・{biggest(r, 3)}")


def main():
    if len(sys.argv) < 2 or sys.argv[1].startswith("--"):
        raise SystemExit(__doc__)
    rows = read(sys.argv[1])
    start = float(option("--from", "-1")) * 1e6
    end = float(option("--to", "1e12")) * 1e6
    rows = [r for r in rows if start <= r["at"] <= end]
    over = option("--over", None)
    report(rows, float(over) if over is not None else None, int(option("--top", "10")))


if __name__ == "__main__":
    main()
