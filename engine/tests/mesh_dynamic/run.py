#!/usr/bin/env python3
"""Verify per-frame dynamic mesh vertex and normal updates across Mac Metal, Web, and optionally Windows D3D11."""

import array
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["flat.raw", "wave.raw", "shifted.raw", "glb.raw"]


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
    if shutil.which("kugi"):
        probe = subprocess.run(["kugi", "exec", "--", "sh", "-c", "command -v kizu"], cwd=ROOT, capture_output=True, text=True)
        if probe.returncode == 0 and probe.stdout.strip():
            return probe.stdout.strip()
    return "kizu"


def write_multipart_interleaved_glb(out_path: Path):
    """Build a 2-node GLB with a rotated/translated interleaved-attribute opaque quad and a transparent quad."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    # Interleaved buffer: 4 vertices x (pos3 + norm3 + uv2 = 8 floats = 32 bytes).
    q0 = array.array("f", [
        -0.5, -0.5, 0.0,  0.0, 0.0, -1.0,  0.0, 0.0,
         0.5, -0.5, 0.0,  0.0, 0.0, -1.0,  1.0, 0.0,
         0.5,  0.5, 0.0,  0.0, 0.0, -1.0,  1.0, 1.0,
        -0.5,  0.5, 0.0,  0.0, 0.0, -1.0,  0.0, 1.0,
    ])
    q1 = array.array("f", [
        -0.5, -0.5, 0.0,  0.0, 0.0, -1.0,  0.0, 0.0,
         0.5, -0.5, 0.0,  0.0, 0.0, -1.0,  1.0, 0.0,
         0.5,  0.5, 0.0,  0.0, 0.0, -1.0,  1.0, 1.0,
        -0.5,  0.5, 0.0,  0.0, 0.0, -1.0,  0.0, 1.0,
    ])
    idx = array.array("I", [0, 1, 2, 0, 2, 3])
    b0 = q0.tobytes()
    b1 = q1.tobytes()
    bi = idx.tobytes()
    colors = bytes([225, 251, 245, 255]) * 4
    blob = b0 + b1 + bi + colors
    if len(blob) % 4:
        blob += b"\x00" * (4 - len(blob) % 4)
    # Node 0 has 90-degree Y rotation + translation; Node 1 has translation + transparent material.
    s2 = 0.70710678
    gltf = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0, 1]}],
        "nodes": [
            {"name": "PanelA", "mesh": 0, "translation": [-1.2, 1.0, 0.5], "rotation": [0.0, s2, 0.0, s2]},
            {"name": "PanelB", "mesh": 1, "translation": [1.2, 1.0, 0.5]},
        ],
        "materials": [
            {
                "name": "Teal",
                "doubleSided": True,
                "pbrMetallicRoughness": {"baseColorFactor": [0.12, 0.62, 0.58, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.4},
            },
            {
                "name": "AmberGlass",
                "doubleSided": True,
                "alphaMode": "BLEND",
                "pbrMetallicRoughness": {"baseColorFactor": [0.95, 0.60, 0.14, 0.72], "metallicFactor": 0.0, "roughnessFactor": 0.3},
            },
        ],
        "meshes": [
            {"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2, "COLOR_0": 7}, "indices": 6, "material": 0}]},
            {"primitives": [{"attributes": {"POSITION": 3, "NORMAL": 4, "TEXCOORD_0": 5}, "indices": 6, "material": 1}]},
        ],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(b0), "byteStride": 32, "target": 34962},
            {"buffer": 0, "byteOffset": len(b0), "byteLength": len(b1), "byteStride": 32, "target": 34962},
            {"buffer": 0, "byteOffset": len(b0) + len(b1), "byteLength": len(bi), "target": 34963},
            {"buffer": 0, "byteOffset": len(b0) + len(b1) + len(bi), "byteLength": len(colors), "target": 34962},
        ],
        "accessors": [
            {"bufferView": 0, "byteOffset": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [-0.5, -0.5, 0.0], "max": [0.5, 0.5, 0.0]},
            {"bufferView": 0, "byteOffset": 12, "componentType": 5126, "count": 4, "type": "VEC3"},
            {"bufferView": 0, "byteOffset": 24, "componentType": 5126, "count": 4, "type": "VEC2"},
            {"bufferView": 1, "byteOffset": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [-0.5, -0.5, 0.0], "max": [0.5, 0.5, 0.0]},
            {"bufferView": 1, "byteOffset": 12, "componentType": 5126, "count": 4, "type": "VEC3"},
            {"bufferView": 1, "byteOffset": 24, "componentType": 5126, "count": 4, "type": "VEC2"},
            {"bufferView": 2, "byteOffset": 0, "componentType": 5125, "count": 6, "type": "SCALAR"},
            {"bufferView": 3, "componentType": 5121, "normalized": True, "count": 4, "type": "VEC4"},
        ],
    }
    jbytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    if len(jbytes) % 4:
        jbytes += b" " * (4 - len(jbytes) % 4)
    total = 12 + 8 + len(jbytes) + 8 + len(blob)
    out = bytearray()
    out += struct.pack("<III", 0x46546C67, 2, total)
    out += struct.pack("<II", len(jbytes), 0x4E4F534A)
    out += jbytes
    out += struct.pack("<II", len(blob), 0x004E4942)
    out += blob
    out_path.write_bytes(out)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-mesh-dynamic-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        models_dir = work / "models"
        write_multipart_interleaved_glb(models_dir / "multi.glb")
        assets_dir = work / "probe-assets"
        subprocess.run(["python3", str(ROOT / "tools/mesh.py"), str(models_dir), str(assets_dir / "meshes")], check=True)
        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac)], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                if "no Metal device" not in done.stdout:
                    raise RuntimeError(done.stdout + done.stderr)
                print("mesh_dynamic: GPU が無いので Mac は飛ばした")
                return
            pictures += [str(mac), "mac"]
        else:
            print("mesh_dynamic: 基準の Mac の絵が撮れないので飛ばした")
            return
        if "--windows" in sys.argv:
            mingw = (
                os.environ.get("KIZU_MINGW_ROOT")
                or os.environ.get("LLVM_MINGW")
                or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
                or next((str(p) for p in sorted((Path.home() / ".local/opt").glob("llvm-mingw-*")) if p.is_dir()), "")
            )
            env = {**os.environ, "KIZU_MINGW_ROOT": mingw, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "probe.exe"
            overlay = subprocess.check_output(["python3", ROOT / "tools/win_pe.py", "prepare", package, work / "console", "--subsystem", "console"], env=env, text=True).strip()
            env = {**env, "KIZU_MINGW_ROOT": overlay}
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            temp = subprocess.check_output(["ssh", host, "echo %TEMP%"], text=True).strip().replace("\\", "/")
            remote = f"{temp}/{work.name}"
            subprocess.run(["ssh", host, f'mkdir "{remote}/meshes"'], check=True)
            win = work / "win"
            win.mkdir()
            try:
                subprocess.run(["scp", "-q", str(exe), f"{host}:{remote}/probe.exe"], check=True)
                subprocess.run(["scp", "-q", str(assets_dir / "meshes/multi.mesh"), f"{host}:{remote}/meshes/multi.mesh"], check=True)
                subprocess.run(["ssh", host, f'cd /d "{remote}" && probe.exe .'], check=True)
                for name in [*NAMES, "ring.bgra"]:
                    subprocess.run(["scp", "-q", f"{host}:{remote}/{name}", str(win / name)], check=True)
            finally:
                subprocess.run(["ssh", host, f'rmdir /s /q "{remote}"'], check=True)
            pictures += [str(win), "windows"]
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            shutil.copytree(models_dir, web / "models")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("mesh_dynamic: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if all((work / "shots" / name / file).is_file() for file in NAMES):
                        pictures += [str(work / "shots" / name), name]
        if "--png-dir" in sys.argv:
            out = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2], strict=True):
                for name in NAMES:
                    stem = Path(name).stem
                    subprocess.run([
                        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "640x360", "-i", str(Path(directory) / name),
                        "-frames:v", "1", "-update", "1", str(out / f"{label}-{stem}.png"),
                    ], check=True)
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
