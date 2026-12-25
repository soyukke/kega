#!/usr/bin/env python3
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import mesh as mesh_tool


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


def write_negative_scale_glb(path: Path):
    positions = struct.pack("<9f", 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0)
    indices = struct.pack("<3H", 0, 1, 2) + b"\x00\x00"
    blob = positions + indices
    doc = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "scale": [-1.0, 1.0, 1.0]}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": len(positions)},
            {"buffer": 0, "byteOffset": len(positions), "byteLength": 6},
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 3, "type": "SCALAR"},
        ],
    }
    jbytes = json.dumps(doc).encode("utf-8")
    jbytes += b" " * (-len(jbytes) % 4)
    blob += b"\x00" * (-len(blob) % 4)
    total = 12 + 8 + len(jbytes) + 8 + len(blob)
    glb = (
        struct.pack("<3I", 0x46546C67, 2, total)
        + struct.pack("<2I", len(jbytes), 0x4E4F534A)
        + jbytes
        + struct.pack("<2I", len(blob), 0x004E4942)
        + blob
    )
    path.write_bytes(glb)


def check_mesh_and_pack():
    with tempfile.TemporaryDirectory(prefix="kega-audit-high-tools-") as tmp:
        work = Path(tmp)
        models = work / "web" / "models"
        models.mkdir(parents=True)
        out_dir = work / "out"
        out_dir.mkdir()
        write_negative_scale_glb(models / "mirror.glb")
        stale = out_dir / "deleted.mesh"
        stale.write_bytes(b"stale")
        subprocess.run([sys.executable, str(ROOT / "tools/mesh.py"), str(models), str(out_dir)], check=True)
        baked = out_dir / "mirror.mesh"
        assert baked.is_file(), "mirror.mesh not created"
        assert not stale.exists(), "stale .mesh was not removed"
        raw = baked.read_bytes()
        magic, version, parts_n, images_n, vcount, icount = struct.unpack_from("<6I", raw, 0)
        assert magic == mesh_tool.MAGIC and vcount == 3 and icount == 3
        v_off = 24 + parts_n * 64
        verts = struct.unpack_from(f"<{vcount * 8}f", raw, v_off)
        nz = verts[5]
        assert nz > 0.99, f"expected outward +Z normal after -X reflection and winding flip, got {nz}"

        pak_root = work / "pak_in"
        (pak_root / "texts").mkdir(parents=True)
        (pak_root / "texts" / "en.txt").write_text("hello", encoding="utf-8")
        pak_file = work / "game.pak"
        subprocess.run([sys.executable, str(ROOT / "tools/pack.py"), str(pak_file), str(pak_root), "texts"], check=True)
        assert pak_file.is_file()
        assert pak_file.read_bytes()[-16:-8] == b"KEGAPAK1"
        assert not list(work.glob("*.tmp.*"))


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-audit-high-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "audit_high.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        subprocess.run([str(exe)], check=True)
    subprocess.run(["node", str(HERE / "audit_high_web.mjs")], check=True)
    check_mesh_and_pack()
    print("audit_high_tools: ok")


if __name__ == "__main__":
    main()
