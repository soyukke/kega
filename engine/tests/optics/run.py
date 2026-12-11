#!/usr/bin/env python3
"""Verify Film Lens, Miniature Diorama Optics, Analytic Volumetrics & Wind-Field Motes, and Audio/Beat Phase Resonance:
bit-exact native vs wasm fingerprints/motes, 100% repeat-frame determinism, ON vs OFF visual impact, animation delta,
and Mac vs Web visual parity."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import parity

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = [
    "off.raw", "optics.raw", "optics_t2.raw", "optics_repeat.raw",
    "base.raw", "near.raw", "far.raw", "streak.raw", "chroma.raw", "grain.raw",
    "seed.raw", "grain_repeat.raw", "motion.raw", "combined.raw", "reset.raw",
]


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
    parity.check()
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-optics-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        pictures = []
        native_json = work / "native.json"
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), *[str(mac / name) for name in NAMES]], check=True, capture_output=True, text=True)
            lines = [line.strip() for line in done.stdout.splitlines() if line.strip()]
            if "no GPU" in done.stdout:
                if "no Metal device" not in done.stdout:
                    raise RuntimeError(done.stdout + done.stderr)
                print("optics: GPU が無いので Mac は飛ばした")
                return
            nums = [int(x) for x in lines[:len(NAMES) + 2]]
            if nums[4] != nums[14] or nums[9] != nums[11] or len(set(nums[4:15])) != 9:
                raise RuntimeError(f"unexpected film fingerprints: {nums[4:15]}")
            native_json.write_text(json.dumps({"fps": nums[:-2], "motes": nums[-2:], "names": NAMES}))
            pictures += [str(mac), "mac"]
        else:
            print("optics: 基準の Mac の絵が撮れないので飛ばした")
            return
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(native_json)]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(native_json)]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("optics: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if all((work / "shots" / name / file).is_file() for file in NAMES):
                        pictures += [str(work / "shots" / name), name]
        if "--png-dir" in sys.argv:
            out = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2]):
                for file in NAMES:
                    name = Path(file).stem
                    subprocess.run([
                        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "640x360", "-i", str(Path(directory) / f"{name}.raw"),
                        "-frames:v", "1", "-update", "1", str(out / f"{label}-{name}.png"),
                    ], check=True)
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
