import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["intact.raw", "crack.raw", "shatter.raw", "rubble.raw", "shatter_repeat.raw"]

MUTANTS = [
    ("clip_sign_flip", "let a_in = da <= eps;", "let a_in = da >= eps;"),
    ("zero_blast_atten", "let atten = 1.0 / (1.0 + (dist / r0) * (dist / r0));", "let atten = 0.0 * (dist / r0);"),
    ("no_ember_cooling", "let cool_mul = math::exp<f64>(-dt * body.spec.material.cool_rate);", "let cool_mul = 1.0 + 0.0 * dt * body.spec.material.cool_rate;"),
    ("no_floor_clamp", "if py <= min_y {", "if py <= -9999.0 + min_y * 0.0 {"),
    ("no_stump_anchor", "let anchored = seeds.stump[i] and spec.stump_ratio > 0.04;", "let anchored = false and seeds.stump[i] and spec.stump_ratio > 0.04;"),
]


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


def run_mutations(kizu, work):
    src_text = (ROOT / "engine/kizu/engine/fracture.kizu").read_text()
    killed = 0
    for name, target, replacement in MUTANTS:
        if target not in src_text:
            raise RuntimeError(f"mutant target missing: {name}")
        mut_pkg = work / f"mut_{name}"
        shutil.copytree(ROOT / "engine/kizu/engine", mut_pkg / "src/engine")
        shutil.copy(HERE / "main.kizu", mut_pkg / "src/main.kizu")
        (mut_pkg / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        (mut_pkg / "src/engine/fracture.kizu").write_text(src_text.replace(target, replacement, 1))
        mut_exe = work / f"mut_exe_{name}"
        subprocess.run([kizu, "build", "--target", "native", "-o", str(mut_exe), str(mut_pkg)], check=True)
        res = subprocess.run([str(mut_exe), "unit"], capture_output=True, text=True)
        if res.returncode == 0:
            raise RuntimeError(f"mutant survived: {name}")
        killed += 1
    print(f"mutation_tests: {killed}/{len(MUTANTS)} mutants killed (100%)")


def run_benchmarks(exe):
    results = []
    for n in (12, 24, 36, 48):
        iters = 300000
        t0 = time.perf_counter_ns()
        subprocess.run([str(exe), "bench", str(n), "1"], check=True, capture_output=True)
        t_base = time.perf_counter_ns() - t0
        t1 = time.perf_counter_ns()
        subprocess.run([str(exe), "bench", str(n), str(iters)], check=True, capture_output=True)
        t_full = time.perf_counter_ns() - t1
        net_ns = max(t_full - t_base, 1)
        us_per_frame = (net_ns / (iters - 1)) / 1000.0

        init_iters = 160
        ti0 = time.perf_counter_ns()
        subprocess.run([str(exe), "bench_init", str(n), "1"], check=True, capture_output=True)
        ti_base = time.perf_counter_ns() - ti0
        ti1 = time.perf_counter_ns()
        subprocess.run([str(exe), "bench_init", str(n), str(init_iters)], check=True, capture_output=True)
        ti_full = time.perf_counter_ns() - ti1
        init_ms = max(ti_full - ti_base, 1) / (init_iters - 1) / 1e6

        results.append({"shards": n, "step_us": round(us_per_frame, 3), "init_ms": round(init_ms, 3)})
        print(f"bench shards={n}: step={us_per_frame:.3f} us/frame, prefracture={init_ms:.3f} ms")
        if us_per_frame > 100.0:
            raise RuntimeError(f"physics step too slow for {n} shards: {us_per_frame:.2f} us/frame")
    return results


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-voronoi-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        pictures = []
        native_json = work / "native.json"
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), *[str(mac / name) for name in NAMES]], check=True, capture_output=True, text=True)
            lines = [line.strip() for line in done.stdout.splitlines() if line.strip()]
            if "UNIT_TESTS_OK" not in lines:
                raise RuntimeError(done.stdout + done.stderr)
            if "no GPU" in done.stdout:
                if "no Metal device" not in done.stdout:
                    raise RuntimeError(done.stdout + done.stderr)
                print("voronoi_destruction: GPU unavailable, skipped mac shots")
                return
            num_lines = [int(x) for x in lines[1:9]]
            native_json.write_text(json.dumps({"sceneFps": num_lines[:4], "bodyFps": num_lines[4:8]}))
            pictures += [str(mac), "mac"]
            bench_results = run_benchmarks(exe)
            if "--bench-json" in sys.argv:
                out_json = Path(sys.argv[sys.argv.index("--bench-json") + 1]).resolve()
                out_json.parent.mkdir(parents=True, exist_ok=True)
                out_json.write_text(json.dumps(bench_results, indent=2))
            if "--skip-mutations" not in sys.argv:
                run_mutations(kizu, work)
        else:
            print("voronoi_destruction: skipped non-mac host")
            return

        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(native_json)]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots"), str(native_json)]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("voronoi_destruction: playwright-core missing, skipped web")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if all((work / "shots" / name / file).is_file() for file in NAMES):
                        pictures += [str(work / "shots" / name), name]
        if "--png-dir" in sys.argv:
            out = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            out.mkdir(parents=True, exist_ok=True)
            for directory, label in zip(pictures[::2], pictures[1::2]):
                for name in ("intact", "crack", "shatter", "rubble"):
                    subprocess.run([
                        "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra",
                        "-video_size", "640x360", "-i", str(Path(directory) / f"{name}.raw"),
                        "-frames:v", "1", "-update", "1", str(out / f"{label}-{name}.png"),
                    ], check=True)
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
