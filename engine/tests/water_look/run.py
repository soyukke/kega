#!/usr/bin/env python3
"""Verify physically-based analytical water across macOS Metal and Web (Three.js in Chrome / WebKit):
shallow-to-deep Beer-Lambert absorption, seabed refraction & caustics, Schlick Fresnel reflection & GGX sun glints,
shoreline/obstacle foam, and O(1) interactive splash ripples."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["lagoon.raw", "grazing.raw", "calm.raw", "ripples.raw"]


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


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-water-look-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), *[str(mac / name) for name in NAMES]], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                if "no Metal device" not in done.stdout:
                    raise RuntimeError(done.stdout + done.stderr)
                print("water_look: GPU が無いので Mac は飛ばした")
                return
            pictures += [str(mac), "mac"]
        else:
            print("water_look: 基準の Mac の絵が撮れないので飛ばした")
            return
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("water_look: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if all((work / "shots" / name / file).is_file() for file in NAMES):
                        pictures += [str(work / "shots" / name), name]
        if "--png-dir" in sys.argv:
            out = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2]):
                for name in ("lagoon", "grazing", "calm", "ripples"):
                    subprocess.run([
                        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "640x360", "-i", str(Path(directory) / f"{name}.raw"),
                        "-frames:v", "1", "-update", "1", str(out / f"{label}-{name}.png"),
                    ], check=True)
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
