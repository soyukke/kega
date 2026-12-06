#!/usr/bin/env python3
"""Verify set_warp (an overlay image drawn through a grid whose vertices are moved): the same probe frames shot by the
Mac shots, by the Web overlay (engine/web/overlay.js in Chrome and, when kugi pins it, WebKit) and, with --windows, by
the Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin). The probe first checks what set_warp
keeps in the overlay. check.mjs asks each host that zero offsets draw the same pixels as no warp, that moving every
vertex alike draws what moving the picture draws (no seams on the grid lines), and that a white picture bent by a wave
and a sheared turned one are white inside and black outside their outlines; on the Mac the studio window (the stage
drawn by CoreGraphics) is shot and checked the same way. raw.mjs cross asks that the hosts' warped
pictures differ no more than their plain pictures do. KEGA_IMAGE_WARP_KEEP=<dir> keeps the PNGs."""

import binascii
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["plain", "zero", "moved", "shifted", "wave", "solid"]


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


def png(width, height, pixel):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data))
    rows = b"".join(b"\0" + b"".join(bytes(pixel(x, y)) for x in range(width)) for y in range(height))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">2I5B", width, height, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def pattern(x, y):
    check = 60 if (x // 4 + y // 4) % 2 else 0
    return (min(255, 40 + x * 3 + check), min(255, 30 + y * 4), min(255, 200 - x * 2 + check), 255)


def put_images(folder):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "pattern.png").write_bytes(png(64, 48, pattern))
    (folder / "white.png").write_bytes(png(32, 32, lambda x, y: (255, 255, 255, 255)))


def raw(*args):
    subprocess.run(["node", str(HERE / "raw.mjs"), *map(str, args)], check=True)


def keep_raw(dir_, label, order="bgra"):
    keep = os.environ.get("KEGA_IMAGE_WARP_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    out = Path(keep) / label
    out.mkdir(parents=True, exist_ok=True)
    for name in [p.stem for p in dir_.glob("*.raw")]:
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", "1280x720", "-i", str(dir_ / f"{name}.raw"), str(out / f"{name}.png")], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-image-warp-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        mac = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            put_images(work / "probe-assets/images")
            shots = work / "mac"
            shots.mkdir()
            done = subprocess.run([str(exe), str(shots) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("image_warp: GPU が無いので Mac は飛ばした")
            else:
                said = subprocess.run([str(exe), str(shots) + os.sep, "studio"], check=True, capture_output=True, text=True).stdout
                stage = next(line.split()[1:] for line in said.splitlines() if line.startswith("stage "))
                keep_raw(shots, "mac")
                raw("check", shots, "bgra", "mac shot")
                raw("studio", shots, *stage, "mac studio")
                mac = shots
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_dir = work / "kega-image-warp"
            put_images(win_dir / "images")
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(win_dir / "warp.exe"), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["ssh", host, "rmdir /s /q kega-image-warp 2>nul & exit 0"], check=True)
            try:
                subprocess.run(["scp", "-q", "-r", str(win_dir), f"{host}:kega-image-warp"], check=True)
                subprocess.run(["ssh", host, "kega-image-warp\\warp.exe kega-image-warp\\"], check=True)
                win = work / "win"
                win.mkdir()
                for name in NAMES:
                    subprocess.run(["scp", "-q", f"{host}:kega-image-warp/{name}.raw", str(win / f"{name}.raw")], check=True)
            finally:
                subprocess.run(["ssh", host, "rmdir /s /q kega-image-warp 2>nul & exit 0"], check=False)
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
        put_images(dist / "images")
        if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
            command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(dist)]
        else:
            command = ["node", str(HERE / "browser.cjs"), str(dist)]
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("image_warp: playwright-core が無い (kugi が無い) ので Web は飛ばした")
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
