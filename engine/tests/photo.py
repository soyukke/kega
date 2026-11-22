#!/usr/bin/env python3
"""Verify note_photo: the same rules in kizu (photos.kizu) and engine/web/photo.js, and on Mac (or Windows) that a photo
taken from the 3D picture comes back through the overlay image (GPU shrink, read back, drawn)."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WIDTH = 640
HEIGHT = 360
STAND_IN = (0x99, 0x84, 0x7A)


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


def pixels(path):
    data = Path(path).read_bytes()
    if len(data) != WIDTH * HEIGHT * 4:
        raise SystemExit(f"photo: {path} は {len(data)} バイト (BGRA {WIDTH}x{HEIGHT} ではない)")
    return data


def mean_diff(a, b):
    total = 0
    count = 0
    for k in range(0, len(a), 4 * 7):
        for c in range(3):
            total += abs(a[k + c] - b[k + c])
            count += 1
    return total / count


def check_gpu(dir_):
    a, b, c, d = (pixels(dir_ / name) for name in ["a.raw", "b.raw", "c.raw", "d.raw"])
    same = mean_diff(a, b)
    other = mean_diff(b, c)
    print(f"photo: 撮った絵と元の 3D の差 {same:.2f}、描かなかった時との差 {other:.2f}")
    if same > 8 or other < 10:
        raise SystemExit("photo: 撮った絵が overlay に元の 3D のように出ていない")
    center = ((HEIGHT // 2) * WIDTH + WIDTH // 2) * 4
    got = tuple(d[center : center + 3])
    if any(abs(got[k] - STAND_IN[k]) > 3 for k in range(3)):
        raise SystemExit(f"photo: まだ撮っていない枠は shot で代わりの色 (BGR {STAND_IN}) のはずが {got}")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-photo-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "photo.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        if "--win" in sys.argv:
            exe = work / "photo.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True)
            shutil.copy(exe, sys.argv[sys.argv.index("--win") + 1])
            return
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        native = work / "native.txt"
        with native.open("w") as out:
            subprocess.run([str(exe)], check=True, stdout=out)
        subprocess.run(["node", str(HERE / "photo_web.mjs"), str(native)], check=True)
        if sys.platform == "darwin" or os.name == "nt":
            shots = work / "shots"
            shots.mkdir()
            done = subprocess.run([str(exe), "gpu", str(shots) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("photo: GPU が無いので、撮る所は飛ばした")
            else:
                check_gpu(shots)
        if "--check" in sys.argv:
            check_gpu(Path(sys.argv[sys.argv.index("--check") + 1]))


if __name__ == "__main__":
    main()
