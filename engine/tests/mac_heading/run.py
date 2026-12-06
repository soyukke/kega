import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WIDTH = 1280
HEIGHT = 720
ROW = HEIGHT // 4


def check(pixels):
    if len(pixels) != WIDTH * HEIGHT * 4:
        raise ValueError("Unexpected shot dimensions")
    red = pixels[2::4]
    sharpness = []
    for index in range(4):
        band = red[index * ROW * WIDTH:(index + 1) * ROW * WIDTH]
        fill = band.count(255)
        stroke = band.count(24)
        if fill < 6000 or stroke < 1500:
            raise ValueError(f"Heading {index + 1} lost fill or outline ({fill}, {stroke})")
        ink = [i for i, value in enumerate(band) if value >= 240]
        x = [i % WIDTH for i in ink]
        y = [i // WIDTH for i in ink]
        if min(x) < 30 or max(x) > WIDTH - 30 or min(y) < 12 or max(y) > ROW - 12:
            raise ValueError(f"Heading {index + 1} reached the edge of its band")
        sharpness.append(sum((upper - lower) ** 2 for upper, lower in zip(band, band[WIDTH:])))
    for index in range(2):
        ratio = sharpness[index + 2] / sharpness[index]
        if ratio < 0.8:
            raise ValueError(f"Heading {index + 1} lost edge contrast at a fractional y ({ratio:.3f})")
        print(f"Heading {index + 1}: fractional y edge contrast {ratio:.3f}")


def main():
    if sys.platform != "darwin":
        return
    with tempfile.TemporaryDirectory(prefix="kega-mac-heading-") as directory:
        work = Path(directory).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        exe = work / "probe"
        kizu = os.environ.get("KIZU", "kizu")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        first = work / "headings.raw"
        second = work / "repeat.raw"
        env = {**os.environ, "KEGA_LANG": "ja"}
        for path in (first, second):
            subprocess.run([str(exe), str(path)], check=True, env=env)
        pixels = first.read_bytes()
        check(pixels)
        if pixels != second.read_bytes():
            raise ValueError("Repeated shots produced different pixels")
        keep = os.environ.get("KEGA_MAC_HEADING_KEEP")
        if keep:
            out = Path(keep).resolve()
            out.mkdir(parents=True, exist_ok=True)
            subprocess.run([str(exe), str(out / "headings.png")], check=True, env=env)


if __name__ == "__main__":
    main()
