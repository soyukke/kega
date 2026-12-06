#!/usr/bin/env python3
"""Verify add_view (a second camera drawn into an overlay image in the same frame): the same probe frames shot by the
Mac shots, by the Web host parts (three.js look.js, view.js and overlay.js in Chrome) and, with --windows, by the
Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin). check.mjs asks each picture for the same
things: an unused view keeps the main picture, the view is drawn in overlay order (tilted, corner cut, under a later
item), and a view from the main camera matches the main picture (the lens rule). KEGA_VIEW_KEEP=<dir> keeps the PNGs."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["base", "unused", "shown", "moved", "same", "wide"]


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


def cross(base, base_order, dir_, order, label):
    if base is not None:
        subprocess.run(["node", str(HERE / "cross.mjs"), str(base), base_order, str(dir_), order, label], check=True)


def keep_raw(dir_, label, order="bgra"):
    keep = os.environ.get("KEGA_VIEW_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    out = Path(keep) / label
    out.mkdir(parents=True, exist_ok=True)
    for name in NAMES:
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", "640x360", "-i", str(dir_ / f"{name}.raw"), str(out / f"{name}.png")], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-view-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        base = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("view: GPU が無いので Mac は飛ばした")
            else:
                keep_raw(mac, "mac")
                check_raw(mac, "mac shot")
                base = mac
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "view.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-view.exe"], check=True)
            subprocess.run(["ssh", host, "mkdir kega-view 2>nul & kega-view.exe kega-view\\"], check=True)
            win = work / "win"
            win.mkdir()
            for name in NAMES:
                subprocess.run(["scp", "-q", f"{host}:kega-view/{name}.raw", str(win / f"{name}.raw")], check=True)
            subprocess.run(["ssh", host, "del kega-view.exe & rmdir /s /q kega-view"], check=True)
            keep_raw(win, "windows")
            check_raw(win, "windows shot")
            cross(base, "bgra", win, "bgra", "windows vs mac")
        if "--no-web" in sys.argv:
            return
        dist = work / "web"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist / "dist"), str(package)], check=True)
        for name in ["browser.html", "check.mjs"]:
            shutil.copy(HERE / name, dist)
        shutil.copytree(ROOT / "engine/web", dist / "engine")
        if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
            command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(dist)]
        else:
            command = ["node", str(HERE / "browser.cjs"), str(dist)]
        web = work / "web-shots"
        web.mkdir()
        command.append(str(web))
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("view: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            return
        subprocess.run(command, timeout=300, check=True, cwd=ROOT)
        keep_raw(web, "web", "rgba")
        cross(base, "bgra", web, "rgba", "web vs mac")


if __name__ == "__main__":
    main()
