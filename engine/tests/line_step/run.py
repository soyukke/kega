#!/usr/bin/env python3
"""Verify set_line_step (the distance from one line's top to the next in a text with newlines or set_wrap): one probe frame
shot by the Mac shots, by the Web overlay (engine/web/overlay.js in Chrome and, when kugi pins it, WebKit) and, with
--windows, by the Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin). The frame has 4 texts of
3 lines (no step: size x 1.1, step 96, a wrapped text with step 80, step 96 drawn as a set_text_picture). check.mjs
measures each line's band of capitals and asks that the lines are the given step apart, that the block stays centred on
the text's y, and that the hosts put the outer lines within 1 pixel of the same distance from the middle line. KEGA_LINE_STEP_KEEP=<dir> keeps the PNGs."""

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


def raw(*args):
    subprocess.run(["node", str(HERE / "raw.mjs"), *map(str, args)], check=True)


def keep_raw(file, label, order="bgra"):
    keep = os.environ.get("KEGA_LINE_STEP_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    Path(keep).mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", "1280x720", "-i", str(file), str(Path(keep) / f"{label}.png")], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-line-step-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        mac = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            shot = work / "mac.raw"
            done = subprocess.run([str(exe), str(shot)], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("line_step: GPU が無いので Mac は飛ばした")
            else:
                keep_raw(shot, "mac")
                raw("check", shot, "bgra", "mac shot")
                mac = shot
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "line-step.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-line-step.exe"], check=True)
            win = work / "win.raw"
            try:
                subprocess.run(["ssh", host, "kega-line-step.exe kega-line-step.raw"], check=True, timeout=120)
                subprocess.run(["scp", "-q", f"{host}:kega-line-step.raw", str(win)], check=True)
            finally:
                subprocess.run(["ssh", host, "del kega-line-step.exe kega-line-step.raw"], check=False)
            keep_raw(win, "windows")
            raw("check", win, "bgra", "windows shot")
            if mac is not None:
                raw("cross", mac, "bgra", win, "bgra", "windows vs mac")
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
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("line_step: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            return
        web = work / "web-shots"
        command.append(str(web))
        subprocess.run(command, timeout=300, check=True, cwd=ROOT)
        for browser in sorted(p.name for p in web.iterdir()):
            keep_raw(web / browser / "shot.raw", browser, "rgba")
            if mac is not None:
                raw("cross", mac, "bgra", web / browser / "shot.raw", "rgba", f"{browser} vs mac")


if __name__ == "__main__":
    main()
