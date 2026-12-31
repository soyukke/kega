#!/usr/bin/env python3
"""Verify archives and slot saves on the Web host: runs the browser build of the probe in Chrome (and WebKit when kugi pins it).
Skipped when playwright-core is missing."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from run import HERE, ROOT, build_browser, make_package


def main():
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node"]
    else:
        command = ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("archives web: playwright-core が無い (kugi が無い) ので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-archives-web-") as tmp:
        work = Path(tmp).resolve()
        site = work / "site"
        site.mkdir()
        build_browser(make_package(work), site / "dist")
        shutil.copy(ROOT / "games/hello/web/index.html", site)
        shutil.copy(HERE / "site.js", site / "main.js")
        shutil.copytree(ROOT / "engine/web", site / "engine")
        for name in ["texts.txt", "images.txt"]:
            (site / "engine" / name).write_text("")
        subprocess.run(command + [str(HERE / "web.mjs"), str(site)], cwd=ROOT, timeout=600, check=True)


if __name__ == "__main__":
    main()
