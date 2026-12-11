#!/usr/bin/env python3
"""Verify set_blend(blend_add): the same overlay with and without added light, drawn by the Mac shots (3D and 2D
together), by the Web overlay (compose and the page's plus-lighter, in Chrome and, when kugi pins it, WebKit), and
with --windows by the Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin). The added light
must be the item's color times alpha over 2D, over 3D and under a later normal item (check.mjs)."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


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


def check_raw(dir_, label):
    subprocess.run(["node", str(HERE / "raw.mjs"), str(dir_), label], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-blend-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("blend: GPU が無いので Mac は飛ばした")
            else:
                check_raw(mac, "mac shot")
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "blend.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-blend.exe"], check=True)
            subprocess.run(["ssh", host, "mkdir kega-blend 2>nul & kega-blend.exe kega-blend\\"], check=True)
            win = work / "win"
            win.mkdir()
            for name in ["base.raw", "lit.raw"]:
                subprocess.run(["scp", "-q", f"{host}:kega-blend/{name}", str(win / name)], check=True)
            subprocess.run(["ssh", host, "del kega-blend.exe & rmdir /s /q kega-blend"], check=True)
            check_raw(win, "windows shot")
        if "--no-web" in sys.argv:
            return
        dist = work / "web"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist / "dist"), str(package)], check=True)
        for name in ["browser.html", "check.mjs"]:
            shutil.copy(HERE / name, dist)
        shutil.copy(ROOT / "engine/web/overlay.js", dist)
        shutil.copy(ROOT / "engine/web/panorama.js", dist)
        shutil.copy(ROOT / "engine/web/photo.js", dist)
        shutil.copy(ROOT / "engine/web/font-widths.js", dist)
        shutil.copy(ROOT / "engine/web/text-lines.js", dist)
        if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
            command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(dist)]
        else:
            command = ["node", str(HERE / "browser.cjs"), str(dist)]
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("blend: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            return
        subprocess.run(command, timeout=180, check=True, cwd=ROOT)


if __name__ == "__main__":
    main()
