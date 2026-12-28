import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path
from fixture import make

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["ground.raw", "one.raw", "two.raw", "plain.raw", "normal.raw", "cold.raw", "hidden.raw", "feather.raw", "opaque.raw", "restored.raw", "physical.raw", "cascade.raw", "clipped.raw"]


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


def shader_mutations(kizu, package, work):
    source = package / "src/engine/mac_gpu.kizu"
    original = source.read_text()
    targets = [
        ("melt_discard", "float edge = length(p - a.xyz - ab * h) - a.w", "float edge = length(p - a.xyz - ab * h) + a.w"),
        ("clip_discard", "if (settings.x > 0.5)", "if (settings.x > 1.5)"),
        ("shadow_discard", "[[buffer(1)]]) {\n        \\\\  csg_surface(in.local, part.cut_plane, part.cut_settings, part.capsules);", "[[buffer(1)]]) {\n        \\\\  return;"),
    ]
    try:
        for name, target, replacement in targets:
            assert original.count(target) == 1, name
            source.write_text(original.replace(target, replacement))
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True, capture_output=True)
            folder = work / name
            folder.mkdir()
            subprocess.run([str(exe), str(folder) + os.sep], check=True, capture_output=True)
            result = subprocess.run(["node", str(HERE / "check.mjs"), str(folder), name, str(folder), name, str(folder), name], capture_output=True)
            if result.returncode != 1 or b"AssertionError" not in result.stderr:
                raise RuntimeError(f"shader mutant survived: {name}")
            print(f"shader mutation killed: {name}")
    finally:
        source.write_text(original)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-plasma-beam-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        shutil.copy(HERE / "limits.kizu", package / "src/engine/limits_probe.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        models = work / "models"
        make(models)
        subprocess.run(["python3", str(ROOT / "tools/mesh.py"), str(models), str(work / "probe-assets/meshes")], check=True)
        data = (work / "probe-assets/meshes/facade.mesh").read_bytes()
        magic, version, parts, _, vertices, _ = struct.unpack_from("<6I", data)
        assert (magic, version) == (0x48534D4B, 4)
        colors = 24 + parts * 64 + vertices * 32
        assert abs(struct.unpack_from("<f", data, colors)[0] - 176 / 255) < 1e-6
        assert struct.unpack_from("<2f", data, colors + vertices * 16) == (0.125, 1.0)
        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("plasma_beam: GPU が無いので Mac は飛ばした")
                raise RuntimeError("Metal rendering is required")
            fingerprints = [line.strip() for line in done.stdout.splitlines() if line.strip().lstrip("-").isdigit()]
            assert len(fingerprints) == len(NAMES)
            (work / "fingerprints.json").write_text(json.dumps(fingerprints))
            pictures += [str(mac), "mac"]
        else:
            raise RuntimeError("Metal reference host is required")
        if "--skip-mutations" not in sys.argv:
            shader_mutations(kizu, package, work)
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "probe.exe"
            overlay = subprocess.check_output(["python3", ROOT / "tools/win_pe.py", "prepare", package, work / "console", "--subsystem", "console"], env=env, text=True).strip()
            env = {**env, "KIZU_MINGW_ROOT": overlay}
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            pak = exe.with_suffix(".pak")
            subprocess.run(["python3", str(ROOT / "tools/pack.py"), pak, work / "probe-assets", "meshes"], check=True)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            temp = subprocess.check_output(["ssh", host, "echo %TEMP%"], text=True).strip().replace("\\", "/")
            remote = f"{temp}/kega-mesh-cuts-{uuid.uuid4().hex}"
            win = work / "win"
            win.mkdir()
            subprocess.run(["ssh", host, f'mkdir "{remote}"'], check=True)
            try:
                subprocess.run(["scp", "-q", exe, pak, f"{host}:{remote}/"], check=True)
                subprocess.run(["ssh", host, f'cd /d "{remote}" && probe.exe ./'], check=True)
                for name in NAMES:
                    subprocess.run(["scp", "-q", f"{host}:{remote}/{name}", win / name], check=True)
            finally:
                subprocess.run(["ssh", host, f'rmdir /s /q "{remote}"'], check=True)
            pictures += [str(win), "windows"]
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copytree(models, web / "models")
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(work / "fingerprints.json")]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(work / "fingerprints.json")]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                raise RuntimeError("playwright-core is required")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if (work / "shots" / name / NAMES[0]).is_file():
                        pictures += [str(work / "shots" / name), name]
            out = ROOT / "build/mesh-cuts"
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2]):
                shutil.copytree(directory, out / label, dirs_exist_ok=True)
        if "--no-web" not in sys.argv:
            assert len(pictures) >= 6, "browser shots are required"
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
