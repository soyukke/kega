#!/usr/bin/env python3
"""Verify event_stage_pixels on the Web host: builds hello's Web version into a temporary site and runs web.cjs in Chrome
(and WebKit when kugi pins it). Skipped when playwright-core is missing."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from run import find_kizu  # noqa: E402


def main():
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node"]
    else:
        command = ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("stage pixels web: playwright-core が無い (kugi が無い) ので飛ばした")
        return
    hello = ROOT / "games/hello"
    with tempfile.TemporaryDirectory(prefix="kega-stage-pixels-web-") as tmp:
        site = Path(tmp).resolve() / "site"
        site.mkdir()
        subprocess.run([find_kizu(), "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", str(site / "dist"), str(hello)], check=True)
        for name in ["index.html", "main.js"]:
            shutil.copy(hello / "web" / name, site)
        for name in ["audio", "fonts", "images", "texts", "licenses"]:
            if (hello / "web" / name).is_dir():
                shutil.copytree(hello / "web" / name, site / name)
        shutil.copytree(ROOT / "engine/web", site / "engine")
        texts = sorted(p.stem for p in (site / "texts").glob("*.txt")) if (site / "texts").is_dir() else []
        (site / "engine/texts.txt").write_text("".join(f"{t}\n" for t in texts))
        images = sorted(str(p.relative_to(site / "images")) for p in (site / "images").glob("*/*") if p.is_file()) if (site / "images").is_dir() else []
        (site / "engine/images.txt").write_text("".join(f"{i}\n" for i in images))
        subprocess.run(command + [str(HERE / "web.cjs"), str(site)], cwd=ROOT, timeout=600, check=True)


if __name__ == "__main__":
    main()
