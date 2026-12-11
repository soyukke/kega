#!/usr/bin/env python3
"""Verify GPU equirectangular 360 panorama rendering (draw_panorama / PanoramaSpec):
Mac Metal shots + Mac Studio CoreGraphics + Web WebGL (Chrome & WebKit) + optional Windows D3D11 (--windows)
and optional 8192x2048 performance benchmark (--bench)."""

import binascii
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["front", "seam", "lookup", "lookdown", "diagonal", "full180"]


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


def write_png(path, width, height, rows_bytes):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data))
    raw = b"".join(b"\0" + row for row in rows_bytes)
    data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 1))
        + chunk(b"IEND", b"")
    )
    path.write_bytes(data)


def make_room_band(path, width, height):
    rows = []
    tau = math.pi * 2.0
    half_pi = math.pi * 0.5
    cos_az = [math.cos(((x + 0.5) / width - 0.5) * tau) for x in range(width)]
    sin_az = [math.sin(((x + 0.5) / width - 0.5) * tau) for x in range(width)]
    for y in range(height):
        el = (0.5 - (y + 0.5) / height) * half_pi
        cel = math.cos(el)
        sel = math.sin(el)
        row = bytearray(width * 4)
        for x in range(width):
            dx = cel * sin_az[x]
            dy = sel
            dz = cel * cos_az[x]
            m = max(abs(dx), abs(dy), abs(dz), 1e-6)
            px = dx / m
            py = dy / m
            pz = dz / m
            if abs(pz) >= abs(px) and abs(pz) >= abs(py):
                if pz > 0:
                    r = int(55 + (px + 1.0) * 35)
                    g = int(75 + (py + 1.0) * 30)
                    b = int(125 + (1.0 - abs(px)) * 25)
                else:
                    r = int(135 + (px + 1.0) * 30)
                    g = int(95 + (py + 1.0) * 25)
                    b = int(60 + (1.0 - abs(px)) * 20)
            else:
                if px > 0:
                    r = int(50 + (pz + 1.0) * 20)
                    g = int(125 + (py + 1.0) * 30)
                    b = int(115 + (1.0 - abs(pz)) * 25)
                else:
                    r = int(115 + (pz + 1.0) * 25)
                    g = int(65 + (py + 1.0) * 20)
                    b = int(125 + (1.0 - abs(pz)) * 25)
            d_beam = min(abs(py - 0.5), abs(py + 0.5), abs(py))
            if d_beam < 0.04:
                w = max(0.0, 1.0 - d_beam / 0.04)
                r = int(r + (252 - r) * w)
                g = int(g + (252 - g) * w)
                b = int(b + (252 - b) * w)
            elif abs(abs(px) - 1.0) < 0.03 and abs(abs(pz) - 1.0) < 0.03:
                r, g, b = 240, 235, 190
            at = x * 4
            row[at] = r
            row[at + 1] = g
            row[at + 2] = b
            row[at + 3] = 255
        rows.append(bytes(row))
    write_png(path, width, height, rows)


def make_cap(path, size, is_top):
    rows = []
    for y in range(size):
        pz = ((y + 0.5) / size - 0.5) * 2.0
        if not is_top:
            pz = -pz
        row = bytearray(size * 4)
        for x in range(size):
            px = ((x + 0.5) / size - 0.5) * 2.0
            if is_top:
                r = int(65 + (1.0 - min(1.0, abs(px))) * 25)
                g = int(135 + (1.0 - min(1.0, abs(pz))) * 35)
                b = int(165 + (1.0 - min(1.0, math.hypot(px, pz) * 0.7)) * 40)
            else:
                r = int(165 + (1.0 - min(1.0, abs(px))) * 35)
                g = int(105 + (1.0 - min(1.0, abs(pz))) * 25)
                b = int(65 + (1.0 - min(1.0, math.hypot(px, pz) * 0.7)) * 20)
            if abs(px) < 0.04 or abs(pz) < 0.04:
                r, g, b = 248, 248, 248
            elif abs(max(abs(px), abs(pz)) - 0.45) < 0.035:
                r, g, b = 235, 240, 245
            at = x * 4
            row[at] = r
            row[at + 1] = g
            row[at + 2] = b
            row[at + 3] = 255
        rows.append(bytes(row))
    write_png(path, size, size, rows)


def make_full180(path, width, height):
    rows = []
    for y in range(height):
        v = (y + 0.5) / height
        el_deg = (0.5 - v) * 180.0
        row = bytearray(width * 4)
        for x in range(width):
            u = (x + 0.5) / width
            if abs(el_deg) < 5.0:
                r, g, b = 245, 245, 245
            elif el_deg > 70.0:
                r, g, b = 80, 210, 235
            elif el_deg < -70.0:
                r, g, b = 235, 130, 60
            else:
                r = int(60 + 140 * (0.5 + 0.5 * math.sin(u * math.pi * 2.0)))
                g = int(70 + 130 * v)
                b = int(180 - 110 * v)
            at = x * 4
            row[at] = r
            row[at + 1] = g
            row[at + 2] = b
            row[at + 3] = 255
        rows.append(bytes(row))
    write_png(path, width, height, rows)


def make_fast_bench_band(path, width, height):
    row_a = bytearray(width * 4)
    row_b = bytearray(width * 4)
    for x in range(width):
        at = x * 4
        r = 60 + ((x * 160) // width)
        g = 90 + ((x // 64) % 2) * 40
        b = 180 - ((x * 120) // width)
        row_a[at:at + 4] = bytes((r, g, b, 255))
        row_b[at:at + 4] = bytes((245, 245, 245, 255))
    ra = bytes(row_a)
    rb = bytes(row_b)
    rows = [rb if (y % 256 < 8) else ra for y in range(height)]
    write_png(path, width, height, rows)


def put_images(folder, bench=False):
    folder.mkdir(parents=True, exist_ok=True)
    if bench:
        make_fast_bench_band(folder / "band.png", 8192, 2048)
        make_cap(folder / "top.png", 1024, True)
        make_cap(folder / "bottom.png", 1024, False)
        make_full180(folder / "full180.png", 256, 128)
    else:
        make_room_band(folder / "band.png", 1024, 256)
        make_cap(folder / "top.png", 256, True)
        make_cap(folder / "bottom.png", 256, False)
        make_full180(folder / "full180.png", 512, 256)


def raw(*args):
    subprocess.run(["node", str(HERE / "raw.mjs"), *map(str, args)], check=True)


def run_browser_cmd(dist, extra_args):
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(dist), *extra_args]
    else:
        command = ["node", str(HERE / "browser.cjs"), str(dist), *extra_args]
    probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
    if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
        print("panorama: playwright-core が無いので Web は飛ばした")
        return False
    subprocess.run(command, timeout=300, check=True, cwd=ROOT)
    return True


def main():
    kizu = find_kizu()
    bench = "--bench" in sys.argv
    with tempfile.TemporaryDirectory(prefix="kega-panorama-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        if bench:
            put_images(work / "probe-assets/images", bench=True)
            if sys.platform == "darwin":
                exe = work / "probe"
                subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
                shots = work / "mac-bench"
                shots.mkdir()
                t0 = time.perf_counter()
                subprocess.run([str(exe), str(shots) + os.sep, "bench"], check=True)
                dt = (time.perf_counter() - t0) * 1000.0
                print(f"mac (Metal, 8192x2048 + 2x1024x1024 caps, 60 frames incl. readback+file): {(dt / 60.0):.2f} ms/frame (total {dt:.1f} ms)")
            dist = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", str(dist / "dist"), str(package)], check=True)
            for name in ["browser.html", "check.mjs"]:
                shutil.copy(HERE / name, dist)
            shutil.copytree(ROOT / "engine/web", dist / "engine")
            shutil.copytree(work / "probe-assets/images", dist / "images")
            run_browser_cmd(dist, ["", "--bench"])
            return

        mac = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            put_images(work / "probe-assets/images")
            shots = work / "mac"
            shots.mkdir()
            done = subprocess.run([str(exe), str(shots) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("panorama: GPU が無いので Mac は飛ばした")
            else:
                said = subprocess.run([str(exe), str(shots) + os.sep, "studio"], check=True, capture_output=True, text=True).stdout
                stage = next(line.split()[1:] for line in said.splitlines() if line.startswith("stage "))
                raw("check", shots, "bgra", "mac shot")
                raw("studio", shots, *stage, "mac studio")
                mac = shots
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_dir = work / "kega-panorama"
            put_images(win_dir / "images")
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(win_dir / "pano.exe"), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["ssh", host, "rmdir /s /q kega-panorama 2>nul & exit 0"], check=True)
            try:
                subprocess.run(["scp", "-q", "-r", str(win_dir), f"{host}:kega-panorama"], check=True)
                subprocess.run(["ssh", host, "kega-panorama\\pano.exe kega-panorama\\"], check=True)
                win = work / "win"
                win.mkdir()
                for name in NAMES:
                    subprocess.run(["scp", "-q", f"{host}:kega-panorama/{name}.raw", str(win / f"{name}.raw")], check=True)
            finally:
                subprocess.run(["ssh", host, "rmdir /s /q kega-panorama 2>nul & exit 0"], check=False)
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
        web = work / "web-shots"
        if run_browser_cmd(dist, [str(web)]):
            for browser in sorted(p.name for p in web.iterdir()):
                if mac is not None:
                    raw("cross", mac, "bgra", web / browser, "rgba", f"{browser} vs mac")


if __name__ == "__main__":
    main()
