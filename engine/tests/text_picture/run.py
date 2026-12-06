#!/usr/bin/env python3
"""Verify set_text_picture (a text painted once at its base size and scaled): the same probe frames shot by the Mac
shots, by the Web overlay (engine/web/overlay.js in Chrome and, when kugi pins it, WebKit) and, with --windows, by the
Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin). Each frame has 4 texts (outlined, with a
shadow, turned, left aligned) at sizes 16..160, drawn as a picture of base size 128 (pic) and as the same text laid out
at 128 and scaled with set_text_scale (vec). check.mjs asks each host that the picture keeps the text's outline, ink and
pixels (the same pixels at the base size), and that the hosts' pictures differ no more than their texts do (raw.mjs
cross). KEGA_TEXT_PICTURE_KEEP=<dir> keeps the PNGs."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SIZES = [16, 40, 72, 128, 160]
NAMES = [f"{kind}{size}" for size in SIZES for kind in ["vec", "pic"]]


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


def keep_raw(dir_, label, order="bgra"):
    keep = os.environ.get("KEGA_TEXT_PICTURE_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    out = Path(keep) / label
    out.mkdir(parents=True, exist_ok=True)
    for name in NAMES:
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", "1280x720", "-i", str(dir_ / f"{name}.raw"), str(out / f"{name}.png")], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-text-picture-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        mac = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            shots = work / "mac"
            shots.mkdir()
            done = subprocess.run([str(exe), str(shots) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("text_picture: GPU が無いので Mac は飛ばした")
            else:
                keep_raw(shots, "mac")
                raw("check", shots, "bgra", "mac shot")
                mac = shots
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "text-picture.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-text-picture.exe"], check=True)
            try:
                subprocess.run(["ssh", host, "mkdir kega-text-picture 2>nul & kega-text-picture.exe kega-text-picture\\"], check=True)
                win = work / "win"
                win.mkdir()
                for name in NAMES:
                    subprocess.run(["scp", "-q", f"{host}:kega-text-picture/{name}.raw", str(win / f"{name}.raw")], check=True)
            finally:
                subprocess.run(["ssh", host, "del kega-text-picture.exe & rmdir /s /q kega-text-picture"], check=False)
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
            print("text_picture: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            return
        web = work / "web-shots"
        command.append(str(web))
        subprocess.run(command, timeout=300, check=True, cwd=ROOT)
        for browser in sorted(p.name for p in web.iterdir()):
            keep_raw(web / browser, browser, "rgba")
            if mac is not None:
                raw("cross", mac, "bgra", web / browser, "rgba", f"{browser} vs mac")


if __name__ == "__main__":
    main()
