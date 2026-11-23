#!/usr/bin/env python3
"""Compare kega's picture with Godot 4.6 on the same scene and values (Look's tonemap_white, post_style and shade_style).

The references in refs/ are Godot's own pictures (shoot_godot.py takes them again with Godot on a Mac): forward_* in
Forward+ and compat_* in Compatibility. kega draws the same flat rectangles with the Look that stands for each Godot
environment, and every channel of every pixel must be within one 8-bit level. The lit cases (compat_lit*) draw plates of
StandardMaterial3D in a sun, an ambient light and the sky's reflection, as meshes with shade_style_compatibility; their
plates' edges (pixels within two of a sharp step in Godot's picture) are left out, since the two cameras' fovs differ by
0.04% and the rasterizers cover edge pixels their own ways. The field cases (compat_field*) draw a whole Godot scene: a
ProceduralSkyMaterial, adjustments, glow, fog and a DirectionalLight3D with shadows over a rough ground seen at a grazing
angle, as a box with sky_style_procedural and shade_style_compatibility_shadow; each case gives its allowed difference
(scene.py). The Mac shot runs on a Mac (no GPU: skipped),
the Web runs in Chrome through playwright-core (kugi pins it; without it, skipped, or --no-web), and --windows also runs
the Windows shot on the Windows machine over ssh (KEGA_WIN_HOST, default mywin).

  python3 engine/tests/godot_look/run.py [--windows] [--no-web] [--keep <dir>] [--only <名前の一部>]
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
import mesh  # noqa: E402
import scene  # noqa: E402
import json  # noqa: E402
import math  # noqa: E402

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


def plate_glb(rough, black=False):
    """A one-meter square on z = 0 facing +z (corner at the origin) as a glb: white with the roughness, or black and unlit;
    neither casts shadows."""
    verts = b"".join(struct.pack("<3f", x, y, 0.0) for x, y in [(0, 0), (1, 0), (1, 1), (0, 1)])
    normals = struct.pack("<3f", 0.0, 0.0, 1.0) * 4
    uvs = b"".join(struct.pack("<2f", x, 1 - y) for x, y in [(0, 0), (1, 0), (1, 1), (0, 1)])
    indices = struct.pack("<6H", 0, 1, 2, 0, 2, 3) + b"\0\0"
    blob = verts + normals + uvs + indices
    material = {"pbrMetallicRoughness": {"baseColorFactor": [0.0, 0.0, 0.0, 1.0] if black else [1.0, 1.0, 1.0, 1.0], "metallicFactor": 0.0, "roughnessFactor": rough}, "extras": {"shadow": False}}
    if black:
        material["extensions"] = {"KHR_materials_unlit": {}}
    doc = {
        "asset": {"version": "2.0"},
        "extensionsUsed": ["KHR_materials_unlit"] if black else [],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "material": 0}]}],
        "materials": [material],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 48}, {"buffer": 0, "byteOffset": 48, "byteLength": 48}, {"buffer": 0, "byteOffset": 96, "byteLength": 32}, {"buffer": 0, "byteOffset": 128, "byteLength": 12}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0]},
            {"bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": 4, "type": "VEC2"},
            {"bufferView": 3, "componentType": 5123, "count": 6, "type": "SCALAR"},
        ],
    }
    if not black:
        del doc["extensionsUsed"]
    text = json.dumps(doc).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(blob), 0x004E4942) + blob
    return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body


PLATES = {"plate58": 0.58, "plate100": 1.0}


def write_meshes(glb_dir, mesh_dir):
    glb_dir.mkdir(parents=True, exist_ok=True)
    mesh_dir.mkdir(parents=True, exist_ok=True)
    (mesh_dir / "rect.mesh").write_bytes(rect_mesh())
    for name, rough in [*PLATES.items(), ("black", 1.0)]:
        (glb_dir / f"{name}.glb").write_bytes(plate_glb(rough, name == "black"))
        mesh.bake(str(glb_dir / f"{name}.glb"), str(mesh_dir / f"{name}.mesh"), 1024)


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


def lit_look_args(c):
    zenith, horizon, ground, curve = scene.sky_colors(c["sky"])
    sun = c["sun"]
    ambient = c["ambient"] is not None
    values = [c["exposure"] * 0.6 * 1.8, c["white"], 1, 0, 0, 0.8, 0.0, 1.08, 2.16] + [float(v) for v in scene.PLAIN["levels"]] + [
        1,
        float(sun["specular"]),
        float(sun["elevation"]),
        float(sun["azimuth"]),
        sun["color"],
        sun["energy"] * math.pi,
        c["ambient"] if ambient else 0,
        c["ambient_energy"] * math.pi if ambient else 0.0,
    ] + [float(v) for v in zenith + horizon + ground] + [float(curve), 1.0 if c["reflect"] else 0.0]
    return ",".join(str(v) if isinstance(v, int) else millionths(v) for v in values)


def sun_angles(rotation):
    """Godot's DirectionalLight3D rotation (degrees, YXZ) as kega's sun elevation and azimuth (toward the sun)."""
    rx, ry = math.radians(rotation[0]), math.radians(rotation[1])
    y, z = -math.sin(rx), math.cos(rx)
    x, z = math.sin(ry) * z, math.cos(ry) * z
    return math.degrees(math.asin(y)), math.degrees(math.atan2(x, z)) % 360.0


def field_look_args(c):
    """The field's Look: lit_look_args' 35 values (the sun with shadows draws in its own pass), then the procedural sky's
    ground horizon and curve, the adjustments and the fog."""
    elevation, azimuth = sun_angles(c["sun_rotation"])
    values = [c["exposure"] * 0.6 * 1.8, c["white"], 1, 1 if c["glow"] else 0, 0, c["intensity"], c["bloom"], c["threshold"], 2.0] + [float(v) for v in scene.PLAIN["levels"]] + [
        2 if c["shadow"] else 1,
        1.0,
        elevation,
        azimuth,
        c["sun_color"],
        c["sun_energy"] * math.pi,
        c["ambient"],
        c["ambient_energy"] * math.pi,
    ] + [float(v) for v in c["sky_top"] + c["sky_horizon"] + c["ground_bottom"]] + [float(c["sky_curve"]), 1.0, 1] + [float(v) for v in c["ground_horizon"]] + [
        float(c["ground_curve"]),
        c["saturation"] if c["adjust"] else 1.0,
        c["contrast"] if c["adjust"] else 1.0,
        c["fog_density"] if c["fog"] else 0.0,
        c["fog_color"],
        0.0,
    ]
    return ",".join(str(v) if isinstance(v, int) else millionths(v) for v in values)


def field_args(c):
    """The field's scene for main.kizu: eye and target (mm), the vertical fov (mrad), the ground's size (millionths of a
    meter), color, roughness and specular (Godot's specular s is kega's 4 s^2)."""
    values = ["-2"] + [str(round(v * 1000)) for v in c["eye"] + c["target"]] + [str(round(math.radians(c["fov"]) * 1000))]
    values += [millionths(v) for v in c["ground_size"]] + [str(c["ground_color"]), millionths(c["ground_rough"]), millionths(4 * 0.5 ** 2)]
    return ";".join(values)


def field_cases():
    for name, _ in scene.FIELD_CASES:
        if ONLY in f"compat_{name}":
            yield name, scene.field_case(name)


def lit_meshes():
    """The plates as kizu's add_mesh: mesh id, corner (mm), basis (1/100000), color and specular (Godot's specular s is
    kega's 4 s^2, the same F0), and a black unlit plate far behind them."""
    out = []
    for p in scene.plates():
        out.append({"id": 1 if p["rough"] < 1 else 2, "corner": p["corner"], "basis": [p["basis"][r][c] for r in range(3) for c in range(3)], "color": p["color"], "specular": round(4 * p["specular"] ** 2 * 1000)})
    out.append({"id": 3, "corner": [-100000, -60000, -40000], "basis": [20000000, 0, 0, 0, 12000000, 0, 0, 0, 100000], "color": 0, "specular": 1000})
    return out


def lit_args():
    rows = ["-1", str(round(scene.EYE * 1000))]
    for m in lit_meshes():
        rows.append(",".join(str(v) for v in [m["id"], *m["corner"], *m["basis"], m["color"], m["specular"] * 1000]))
    return ";".join(rows)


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


def inside(rgba, width, height):
    """Pixels away from sharp steps: no pixel within two of it differs from its neighbor by more than 8 in a channel."""
    step = [False] * (width * height)
    for y in range(height):
        for x in range(width):
            k = (y * width + x) * 4
            for dx, dy in ((1, 0), (0, 1)):
                if x + dx < width and y + dy < height:
                    j = ((y + dy) * width + x + dx) * 4
                    if max(abs(rgba[k + c] - rgba[j + c]) for c in range(3)) > 8:
                        step[y * width + x] = True
                        step[(y + dy) * width + x + dx] = True
    near = [False] * (width * height)
    for y in range(height):
        row = step[y * width:(y + 1) * width]
        for x in range(width):
            near[y * width + x] = any(row[max(x - 2, 0):x + 3])
    out = [True] * (width * height)
    for y in range(height):
        for x in range(width):
            out[y * width + x] = not any(near[yy * width + x] for yy in range(max(y - 2, 0), min(y + 3, height)))
    return out


MASKS = {}


def compare_lit(label, got, ref_png, order=(2, 1, 0), limit=1):
    width, height, rgba = icon.decode_png(ref_png.read_bytes())
    if (width, height) != (scene.WIDTH, scene.HEIGHT) or len(got) != width * height * 4:
        raise SystemExit(f"godot-look: {label}: 大きさが違う")
    if ref_png not in MASKS:
        MASKS[ref_png] = inside(rgba, width, height)
    mask = MASKS[ref_png]
    worst = 0
    over = 0
    seen = 0
    for p, keep in enumerate(mask):
        if not keep:
            continue
        seen += 1
        k = p * 4
        for c in range(3):
            d = abs(rgba[k + c] - got[k + order[c]])
            if d > worst:
                worst = d
            if d > limit:
                over += 1
    print(f"godot-look: {label}: 最大の差 {worst}、差が {limit + 1} 以上の値 {over} (縁を除いた {seen} 画素)")
    return worst <= limit


def shots(run_case, out):
    ok = True
    for renderer, name, c in cases():
        raw = out / f"{renderer}_{name}.raw"
        rects = out / f"{c['scene']}.txt"
        rects.write_text(rect_args(c["scene"]))
        run_case(raw, look_args(renderer, c), rects)
        ok = compare(f"{renderer} {name}", raw.read_bytes(), HERE / "refs" / f"{renderer}_{name}.png") and ok
    plates = out / "plates.txt"
    plates.write_text(lit_args())
    for name, c in lit_cases():
        raw = out / f"compat_{name}.raw"
        run_case(raw, lit_look_args(c), plates)
        ok = compare_lit(f"compat {name}", raw.read_bytes(), HERE / "refs" / f"compat_{name}.png") and ok
    for name, c in field_cases():
        raw = out / f"compat_{name}.raw"
        ground = out / f"{name}.txt"
        ground.write_text(field_args(c))
        run_case(raw, field_look_args(c), ground)
        ok = compare_lit(f"compat {name}", raw.read_bytes(), HERE / "refs" / f"compat_{name}.png", limit=c["limit"]) and ok
    return ok


ONLY = sys.argv[sys.argv.index("--only") + 1] if "--only" in sys.argv else ""


def lit_cases():
    for name, _ in scene.LIT_CASES:
        if ONLY in f"compat_{name}":
            yield name, scene.lit_case(name)


def cases():
    for renderer in ("forward", "compat"):
        for name, _ in scene.CASES[renderer]:
            if ONLY in f"{renderer}_{name}":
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
    for name, c in lit_cases():
        specs.append({"name": f"compat_{name}", "look": [int(v) for v in lit_look_args(c).split(",")], "eye": scene.EYE, "meshes": lit_meshes()})
    for name, c in field_cases():
        specs.append({"name": f"compat_{name}", "look": [int(v) for v in field_look_args(c).split(",")], "field": [int(v) for v in field_args(c).split(";")]})
    write_meshes(dist / "meshes", work / "web-meshes")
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
    for name, c in [*lit_cases(), *field_cases()]:
        ok = compare_lit(f"web compat {name}", (out / f"compat_{name}.rgba").read_bytes(), HERE / "refs" / f"compat_{name}.png", (0, 1, 2), c.get("limit", 1)) and ok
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
            write_meshes(work / "glb", work / "probe-assets/meshes")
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
            write_meshes(work / "glb", work / "win-meshes")
            subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, "mkdir kega-godot-look 2>nul & mkdir kega-godot-look\\meshes 2>nul"], check=False)
            subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(exe), f"{host}:kega-godot-look/godot-look.exe"], check=True)
            for name in ["rect", *PLATES, "black"]:
                subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(work / "win-meshes" / f"{name}.mesh"), f"{host}:kega-godot-look/meshes/{name}.mesh"], check=True)
            win = keep / "win" if keep else work / "win"
            win.mkdir(parents=True, exist_ok=True)

            def run_win(raw, look, rects):
                subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", str(rects), f"{host}:kega-godot-look/{rects.name}"], check=True)
                subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, f"kega-godot-look\\godot-look.exe kega-godot-look\\{raw.name} {look} kega-godot-look\\{rects.name}"], check=True)
                subprocess.run(["scp", "-q", "-o", "LogLevel=ERROR", f"{host}:kega-godot-look/{raw.name}", str(raw)], check=True)

            ok = shots(run_win, win) and ok
            subprocess.run(["ssh", "-o", "LogLevel=ERROR", host, "rmdir /s /q kega-godot-look"], check=False)
        if not ok:
            raise SystemExit("godot-look: Godot の絵と 8 bit で許す差 (多くは 1、にじみのある野原は 2) より違う所がある")


if __name__ == "__main__":
    main()
