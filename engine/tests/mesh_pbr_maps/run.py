#!/usr/bin/env python3
"""Verify GLB PBR texture maps (normalTexture, metallicRoughnessTexture, occlusionTexture, emissiveTexture)
across Mac Metal, Web (Three.js GLTFLoader), and optionally Windows (--windows)."""

import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from fixture import make

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["plain.raw", "normal.raw", "mr.raw", "ao.raw", "emissive.raw", "above.raw", "steep.raw", "relief.raw", "join.raw"]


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


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-mesh-pbr-maps-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        models = work / "models"
        make(models)
        meshes_dir = work / "probe-assets/meshes"
        subprocess.run(["python3", str(ROOT / "tools/mesh.py"), str(models), str(meshes_dir)], check=True)

        # Verify KMSH version: plain -> v1, PBR mapped meshes -> v3
        for stem, want_ver in (("plain", 1), ("normal", 3), ("mr", 3), ("ao", 3), ("emissive", 3), ("above", 3), ("steep", 3), ("relief", 3)):
            magic, ver = struct.unpack_from("<II", (meshes_dir / f"{stem}.mesh").read_bytes(), 0)
            assert magic == 0x48534D4B and ver == want_ver, f"{stem}.mesh expected v{want_ver}, got v{ver}"

        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("mesh_pbr_maps: GPU が無いので Mac は飛ばした")
                return
            pictures += [str(mac), "mac"]
        else:
            print("mesh_pbr_maps: Mac が無いので飛ばした")
            return

        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "probe.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            remote = work.name
            win = work / "win"
            win.mkdir()
            subprocess.run(["ssh", host, f"mkdir {remote}"], check=True)
            try:
                subprocess.run(["scp", "-q", "-r", str(exe), str(meshes_dir), f"{host}:{remote}/"], check=True)
                subprocess.run(["ssh", host, f"cd {remote} && mkdir out && probe.exe out\\"], check=True)
                subprocess.run(["scp", "-q", f"{host}:{remote}/out/*.raw", str(win)], check=True)
            finally:
                subprocess.run(["ssh", host, f"rmdir /s /q {remote}"], check=True)
            pictures += [str(win), "windows"]

        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copytree(models, web / "models")
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("mesh_pbr_maps: playwright-core が無いので Web は飛ばした")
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
                    stem = name[:-4]
                    subprocess.run([
                        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "640x360", "-i", str(Path(directory) / name),
                        "-frames:v", "1", "-update", "1", str(out / f"{label}-{stem}.png"),
                    ], check=True)

        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
