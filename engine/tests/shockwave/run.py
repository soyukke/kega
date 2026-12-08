import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from parity import check

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["base.raw", "blast.raw", "implode.raw", "pure.raw", "repeat.raw", "nodepth.raw"]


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


MUTANTS = [
    ("capacity", "scene.shockwaves >= max_shockwaves()", "scene.shockwaves >= max_shockwaves() - 1"),
    ("zero_strength", "(strength > 0.0005 or strength < -0.0005)", "(strength >= 0.0 or strength < 0.0)"),
    ("default_chroma", "scene.sw[at + 6] = mm(0.35);", "scene.sw[at + 6] = mm(0.0);"),
    ("last_reset", "scene.shockwave_last = -1;\n    if scene.shockwaves >= max_shockwaves()", "if scene.shockwaves >= max_shockwaves()"),
]


def mutations(kizu, package, work):
    source = package / "src/engine/scene.kizu"
    original = source.read_text()
    try:
        for name, target, replacement in MUTANTS:
            assert original.count(target) == 1, name
            source.write_text(original.replace(target, replacement))
            exe = work / ("mutant_" + name)
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True, capture_output=True)
            result = subprocess.run([str(exe), "unit"], capture_output=True)
            if result.returncode != 1:
                raise RuntimeError(f"mutant did not fail assertions: {name}: {result.returncode}")
            print(f"mutation killed: {name}")
    finally:
        source.write_text(original)


def main():
    check()
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-shockwave-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        if "--skip-mutations" not in sys.argv:
            mutations(kizu, package, work)
        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                raise RuntimeError("Metal rendering is required")
            fingerprints = [line.strip() for line in done.stdout.splitlines() if line.strip().lstrip("-").isdigit()]
            assert len(fingerprints) == len(NAMES)
            (work / "fingerprints.json").write_text(json.dumps(fingerprints))
            pictures += [str(mac), "mac"]
            if "--demo" in sys.argv:
                out_dir = ROOT / "build/shockwave"
                out_dir.mkdir(parents=True, exist_ok=True)
                bgra = work / "demo.bgra"
                subprocess.run([str(exe), "demo", str(bgra)], check=True)
                mp4 = out_dir / "demo.mp4"
                subprocess.run([
                    "ffmpeg", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", "960x540", "-r", "60",
                    "-i", str(bgra), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", str(mp4),
                ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                for name in NAMES:
                    png = out_dir / (Path(name).stem + ".png")
                    subprocess.run([
                        "ffmpeg", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", "640x360",
                        "-i", str(mac / name), str(png),
                    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                print(f"wrote demo video and stills to {out_dir}")
        else:
            raise RuntimeError("Metal reference host is required")
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "shockwave.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-shockwave.exe"], check=True)
            subprocess.run(["ssh", host, "mkdir kega-shockwave 2>nul & kega-shockwave.exe kega-shockwave\\"], check=True)
            win = work / "win"
            win.mkdir()
            for name in NAMES:
                subprocess.run(["scp", "-q", f"{host}:kega-shockwave/{name}", str(win / name)], check=True)
            subprocess.run(["ssh", host, "del kega-shockwave.exe & rmdir /s /q kega-shockwave"], check=True)
            pictures += [str(win), "windows"]
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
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
            subprocess.run(command, timeout=180, check=True, cwd=ROOT)
            for name in ["chrome", "webkit"]:
                if (work / "shots" / name / NAMES[0]).is_file():
                    pictures += [str(work / "shots" / name), name]
            out = ROOT / "build/shockwave"
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2]):
                shutil.copytree(directory, out / label, dirs_exist_ok=True)
        if "--no-web" not in sys.argv:
            assert len(pictures) >= 4, "browser shots are required"
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
