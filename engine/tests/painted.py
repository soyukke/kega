#!/usr/bin/env python3
"""Verify that the desktop hosts' overlay reuse (mac_painted.kizu) draws the same picture as drawing every frame anew:
a run of frames that change a few items at a time is drawn by one long-lived shots (whole, patched or kept), and each
frame again by a fresh shots (always whole). The bytes must match, and the run must use patches and kept frames.
On Windows a whole frame may start from the kept picture of the unchanged leading items (report shape 98) and lay the
kept pictures of unchanged items over the changed ones below them (96; 97 with both); the run must use both too.
On Windows the always-whole side paints every rect with GDI+ alone (win_shots_gdiplus_rects), so rects whose inside
is filled on the CPU (win_rects.kizu) are compared byte for byte with GDI+; the run must use them at least 20 times.
--win <out.exe> builds the Windows probe instead (run it as `probe.exe <dir>\\` and pass the dir to --check)."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FRAME = 640 * 360 * 4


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


def check(dir_, report, windows):
    growth = (dir_ / "growth.raw").read_bytes()
    center = (180 * 640 + 160) * 4
    if len(growth) != FRAME or growth[center + 1] < 200 or growth[center + 2] > 32:
        raise SystemExit("painted: missing rectangle past shape 8192")
    if not any(growth[i + 2] > 200 and growth[i + 1] < 32 for y in range(100, 260) for i in range((y * 640 + 400) * 4, (y * 640 + 560) * 4, 4)):
        raise SystemExit("painted: missing text past vertex 65536")
    print("painted: shape and text growth passed")
    rects = report.pop() if windows else 0
    kept = (dir_ / "kept.bgra").read_bytes()
    frames = len(kept) // FRAME
    if frames != len(report) or frames == 0:
        raise SystemExit(f"painted: 続けて描いた絵が {frames} 枚、知らせが {len(report)} 行")
    differ = []
    for k in range(frames):
        fresh = (dir_ / f"fresh{100 + k}.raw").read_bytes()
        if fresh != kept[k * FRAME : (k + 1) * FRAME]:
            differ.append(k)
    serials = [r // 100 for r in report]
    shapes = [r % 100 for r in report]
    kept_frames = sum(1 for k in range(1, frames) if serials[k] == serials[k - 1])
    patched = sum(1 for k in range(1, frames) if serials[k] != serials[k - 1] and shapes[k] < 96)
    whole = sum(1 for k in range(1, frames) if serials[k] != serials[k - 1] and shapes[k] >= 96)
    under = sum(1 for k in range(1, frames) if serials[k] != serials[k - 1] and shapes[k] in (97, 98))
    layers = sum(1 for k in range(1, frames) if serials[k] != serials[k - 1] and shapes[k] in (96, 97))
    print(f"painted: {frames} 枚 (描き直さない {kept_frames}、範囲だけ {patched}、全体 {whole} (うち変わらない下の層から {under}、覚えた部品の絵を重ねた {layers}))、毎回描いた絵と違う枚 {len(differ)}")
    if differ:
        raise SystemExit(f"painted: 続けて描いた絵が毎回描いた絵と違う: {differ}")
    if kept_frames < 2 or (windows and patched < 5) or whole < 1:
        raise SystemExit("painted: 描き直さない・範囲だけ・全体の描き直しを全部通っていない")
    if windows and under < 3:
        raise SystemExit("painted: Windows で、変わらない下の層の上だけを描き直す全体の描き直しを通っていない")
    if windows and layers < 3:
        raise SystemExit("painted: Windows で、変わらない部品の覚えた絵を重ねる全体の描き直しを通っていない")
    if windows:
        print(f"painted: 内側を CPU で塗った矩形 {rects} 回")
    if windows and rects < 20:
        raise SystemExit("painted: Windows で、内側を CPU で塗る矩形を通っていない")
    if windows and frames >= 40 and shapes[39] >= 96:
        raise SystemExit(f"painted: Windows で 2 つ目のカメラだけの更新が範囲だけになっていない (shape={shapes[39]})")


def main():
    kizu = find_kizu()
    if "--check" in sys.argv:
        dir_ = Path(sys.argv[sys.argv.index("--check") + 1])
        report = [int(x) for x in (dir_ / "report.txt").read_text().split()]
        check(dir_, report, True)
        return
    with tempfile.TemporaryDirectory(prefix="kega-painted-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "painted.kizu", src / "main.kizu")
        shutil.copy(HERE / "painted_layer.kizu", src / "engine/painted_layer.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        if "--win" in sys.argv:
            exe = work / "painted.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True)
            shutil.copy(exe, sys.argv[sys.argv.index("--win") + 1])
            return
        if not (sys.platform == "darwin" or os.name == "nt"):
            print("painted: Mac でも Windows でもないので飛ばした")
            return
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        shots = work / "shots"
        shots.mkdir()
        done = subprocess.run([str(exe), str(shots) + os.sep], check=True, capture_output=True, text=True)
        if "no GPU" in done.stdout:
            print("painted: GPU が無いので飛ばした")
            return
        check(shots, [int(x) for x in done.stdout.split()], os.name == "nt")


if __name__ == "__main__":
    main()
