#!/usr/bin/env python3
"""Compare kega's picture with Godot 4.6 on the same scene and values (Look's tonemap_white and post_style).

The references in refs/ are Godot's own pictures (shoot_godot.py takes them again with Godot on a Mac): forward_* in
Forward+ and compat_* in Compatibility. kega draws the same flat rectangles with the Look that stands for each Godot
environment, and every channel of every pixel must be within one 8-bit level. The Mac shot runs on a Mac (no GPU: skipped),
the Web runs in Chrome through playwright-core (kugi pins it; without it, skipped, or --no-web), and --windows also runs
the Windows shot on the Windows machine over ssh (KEGA_WIN_HOST, default mywin).

  python3 engine/tests/godot_look/run.py [--windows] [--no-web] [--keep <dir>]
"""

import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tools"))

import icon  # noqa: E402
import scene  # noqa: E402
import json  # noqa: E402

GLOW_MODES = {0: 1, 1: 2, 2: 3}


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


def rect_mesh():
    head = struct.pack("<6I", 0x48534D4B, 1, 1, 0, 4, 6)
    part = struct.pack("<16i", 0, 6, 0, 8, 0, 0, 0, 1000000, 0, 0, 0, 1000000, 0, 0, 0, 0)
    verts = b"".join(struct.pack("<8f", x, y, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0) for x, y in [(0, 0), (1, 0), (1, 1), (0, 1)])
    return head + part + verts + struct.pack("<6I", 0, 1, 2, 0, 2, 3)


def millionths(v):
    return str(round(v * 1000000))


def look_args(renderer, c):
    compat = renderer == "compat"
    to_kega = 1.0 if compat else 0.6 * 1.8
    values = [
        c["exposure"] * 0.6 * 1.8,
        c["white"],
        1 if compat else 0,
        GLOW_MODES[c["blend"]] if c["glow"] else 0,
        0 if compat else 1,
        c["intensity"],
        c["bloom"],
        c["threshold"] * to_kega,
        c["scale"] * to_kega,
    ] + [float(v) for v in c["levels"]]
    return ",".join(str(v) if isinstance(v, int) else millionths(v) for v in values)


def rect_args(name):
    return ";".join(",".join(str(v) for v in r) for r in scene.SCENES[name])


def compare(label, got, ref_png, order=(2, 1, 0)):
    width, height, rgba = icon.decode_png(ref_png.read_bytes())
    if (width, height) != (scene.WIDTH, scene.HEIGHT) or len(got) != width * height * 4:
        raise SystemExit(f"godot-look: {label}: 大きさが違う")
    worst = 0
    over = 0
    for k in range(0, len(rgba), 4):
        for c in range(3):
            d = abs(rgba[k + c] - got[k + order[c]])
            if d > worst:
                worst = d
            if d > 1:
                over += 1
    print(f"godot-look: {label}: 最大の差 {worst}、差が 2 以上の値 {over}")
    return worst <= 1


def shots(run_case, out):
    ok = True
    for renderer, name, c in cases():
        raw = out / f"{renderer}_{name}.raw"
        rects = out / f"{c['scene']}.txt"
        rects.write_text(rect_args(c["scene"]))
        run_case(raw, look_args(renderer, c), rects)
        ok = compare(f"{renderer} {name}", raw.read_bytes(), HERE / "refs" / f"{renderer}_{name}.png") and ok
    return ok


def cases():
    for renderer in ("forward", "compat"):
        for name, _ in scene.CASES[renderer]:
            yield renderer, name, scene.case(renderer, name)


def web(kizu, package, work):
    dist = work / "web"
    subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist / "dist"), str(package)], check=True)
    shutil.copytree(ROOT / "engine/web", dist / "engine")
    shutil.copy(HERE / "browser.html", dist)
    specs = []
    for renderer, name, c in cases():
        rects = [{"x0": x0, "x1": x1, "y0": y0, "y1": y1, "z": layer * 0.001, "light": scene.light(color, glow)} for x0, x1, y0, y1, layer, color, glow in scene.SCENES[c["scene"]]]
        specs.append({"name": f"{renderer}_{name}", "look": [int(v) for v in look_args(renderer, c).split(",")], "rects": rects})
    (work / "cases.json").write_text(json.dumps(specs))
    subprocess.run(["node", str(HERE / "looks.mjs"), str(dist / "dist"), str(work / "cases.json"), str(work / "looks.json")], check=True)
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs")]
    else:
        command = ["node", str(HERE / "browser.cjs")]
    probe = command[:-1] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
    if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
        print("godot-look: playwright-core が無い (kugi が無い) ので Web は飛ばした")
        return True
    out = work / "web-shots"
    out.mkdir()
    subprocess.run(command + [str(dist), str(work / "looks.json"), str(out)], timeout=600, check=True, cwd=ROOT)
    ok = True
    for renderer, name, _ in cases():
        ok = compare(f"web {renderer} {name}", (out / f"{renderer}_{name}.rgba").read_bytes(), HERE / "refs" / f"{renderer}_{name}.png", (0, 1, 2)) and ok
    return ok


def main():
    kizu = find_kizu()
    keep = Path(sys.argv[sys.argv.index("--keep") + 1]).resolve() if "--keep" in sys.argv else None
    with tempfile.TemporaryDirectory(prefix="kega-godot-look-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        ok = True
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            (work / "probe-assets/meshes").mkdir(parents=True)
            (work / "probe-assets/meshes/rect.mesh").write_bytes(rect_mesh())
            mac = keep / "mac" if keep else work / "mac"
            mac.mkdir(parents=True, exist_ok=True)
            (mac / "none.txt").write_text("")
            first = subprocess.run([str(exe), str(mac / "probe.raw"), "1080000", str(mac / "none.txt")], capture_output=True, text=True)
            if "no GPU" in first.stdout or "shot failed" in first.stdout:
                print("godot-look: GPU が無いので Mac は飛ばした")
            else:
                ok = shots(lambda raw, look, rects: subprocess.run([str(exe), str(raw), look, rects], check=True), mac) and ok
        if "--no-web" not in sys.argv:
            ok = web(kizu, package, keep or work) and ok
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "godot-look.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            (work / "rect.mesh").write_bytes(rect_mesh())
            subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, "mkdir kega-godot-look 2>nul & mkdir kega-godot-look\\meshes 2>nul"], check=False)
            subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(exe), f"{host}:kega-godot-look/godot-look.exe"], check=True)
            subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(work / "rect.mesh"), f"{host}:kega-godot-look/meshes/rect.mesh"], check=True)
            win = keep / "win" if keep else work / "win"
            win.mkdir(parents=True, exist_ok=True)

            def run_win(raw, look, rects):
                subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(rects), f"{host}:kega-godot-look/{rects.name}"], check=True)
                subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, f"kega-godot-look\\godot-look.exe kega-godot-look\\{raw.name} {look} kega-godot-look\\{rects.name}"], check=True)
                subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", f"{host}:kega-godot-look/{raw.name}", str(raw)], check=True)

            ok = shots(run_win, win) and ok
            subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, "rmdir /s /q kega-godot-look"], check=False)
        if not ok:
            raise SystemExit("godot-look: Godot の絵と 8 bit で 2 以上違う所がある")


if __name__ == "__main__":
    main()
