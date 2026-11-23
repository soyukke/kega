#!/usr/bin/env python3
"""Verify note_max_fps: the same pacing rules in kizu (frame_pace.kizu) and engine/web/frame-pace.js, and that the
desktop host's wait (Mac usleep / Windows high-resolution waitable timer) keeps about the asked frames per second.
--window also opens a real window (Mac or Windows) and counts the frames drawn per second for no limit, 30 and 60."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


EARLY_US = 500


def check_clock(lines):
    got = [int(x) for x in lines.split()]
    frames, slept = {}, {}
    for k in range(0, len(got), 4):
        fps, kind, first, second = got[k:k + 4]
        if kind == 0:
            frames.setdefault(fps, []).append((first, second))
        else:
            slept.setdefault(fps, []).append(second - first)
    bad = []
    for fps in (30, 60):
        rows = frames.get(fps, [])
        base = sorted(slept.get(fps, []))
        if len(rows) != fps + 1 or len(base) != fps or rows[0][0] >= 0 or any(target < 0 for target, _ in rows[1:]):
            raise SystemExit(f"frame pace: 上限 {fps} の出力の形が違う: {rows} {base}")
        late = sorted(at - target for target, at in rows[1:])
        span = rows[-1][1] - rows[0][1]
        middle = late[len(late) // 2]
        os_middle = base[len(base) // 2]
        allowed = os_middle + 1000000 // fps // 4
        print(f"frame pace: 上限 {fps}、{fps} コマに {span / 1000:.1f} ms、狙いからの遅れ ms "
              f"最小 {late[0] / 1000:.2f}・中央 {middle / 1000:.2f}・最大 {late[-1] / 1000:.2f}、"
              f"OS が同じ間隔を眠った時の遅れ ms 中央 {os_middle / 1000:.2f}")
        if late[0] < -EARLY_US or span < 1000000 - EARLY_US:
            bad.append(f"上限 {fps} で狙いより早く戻った (上限より速く回る)")
        if middle > allowed:
            bad.append(f"上限 {fps} で遅れの中央値が OS の遅れ + 1 コマの 1/4 ({allowed / 1000:.2f} ms) を超えた (狙いより長く眠る)")
    if bad:
        raise SystemExit("frame pace: " + "、".join(bad))


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-frame-pace-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "frame_pace.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        if "--win" in sys.argv:
            exe = work / "frame_pace.exe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True)
            shutil.copy(exe, sys.argv[sys.argv.index("--win") + 1])
            return
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        native = work / "native.txt"
        with native.open("w") as out:
            subprocess.run([str(exe)], check=True, stdout=out)
        subprocess.run(["node", str(HERE / "frame_pace_web.mjs"), str(native)], check=True)
        if sys.platform == "darwin" or os.name == "nt":
            done = subprocess.run([str(exe), "clock"], check=True, capture_output=True, text=True)
            check_clock(done.stdout)
        if "--window" in sys.argv:
            done = subprocess.run([str(exe), "window"], check=True, capture_output=True, text=True)
            got = [int(x) for x in done.stdout.split()]
            for k in range(0, len(got), 2):
                print(f"frame pace: ウィンドウで上限 {got[k] or '無し'} → 1 秒に {got[k + 1]} コマ")


if __name__ == "__main__":
    main()
