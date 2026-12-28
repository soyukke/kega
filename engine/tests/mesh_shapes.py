#!/usr/bin/env python3
"""Verify the shapes made in code (mesh_lathe, mesh_extrude, mesh_taper_box, mesh_tube): closed, facing out, the right volume, and the same bytes on native and wasm32-browser."""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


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


def check_storage(kizu, package):
    main = package / "src/main.kizu"
    cases = [
        ("let held = unsafe engine::heap_zeroed_owned<engine::MeshData>(); print(held.allocated());", "never deinitialized"),
        ("var held = unsafe engine::heap_zeroed_owned<engine::MeshData>(); "
         "let value = held.borrow_mut(); held.deinit(); print(value.vertices);", "cannot be moved while borrowed"),
        ("let held = unsafe engine::heap_zeroed_owned<std::string::String>(); "
         "held.deinit();", "does not support type"),
    ]
    for body, expected in cases:
        imports = "import probe::engine;\n" + ("import std;\n" if "std::" in body else "")
        main.write_text(imports + "pub fn main() -> void { " + body + " }\n")
        result = subprocess.run([kizu, "check", str(package)], capture_output=True, text=True)
        if result.returncode == 0 or expected not in result.stderr:
            raise RuntimeError(f"heap storage: expected {expected}, got {result.stderr}")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-mesh-shapes-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n'
        )
        check_storage(kizu, package)
        shutil.copy(HERE / "mesh_shapes.kizu", src / "main.kizu")
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        native = work / "native.txt"
        with native.open("w") as out:
            subprocess.run([str(exe)], check=True, stdout=out)

        dist = work / "dist"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)],
            check=True,
        )
        subprocess.run(["node", str(HERE / "mesh_shapes_wasm.mjs"), str(dist), str(native)], check=True)


if __name__ == "__main__":
    main()
