"""Build the sample through kega and compare actual host output. Use --windows for D3D11."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
import win_build

NAMES = [f"{i}.raw" for i in range(15)]


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, text=True, **kwargs)


def report(folder, output):
    values = [int(line) for line in output.splitlines() if line.strip().isdigit()]
    assert len(values) in (15, 19), output
    (folder / "hashes.json").write_text(json.dumps(values[:15]))
    if len(values) == 19:
        print(folder.name, "ms/shot incl. readback + file, 20 shots each (off, material, 2 passes, motion)",
              [v / 20 for v in values[15:]])


def windows(out):
    win_build.build(HERE)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    remote = "kega-shaders-" + uuid.uuid4().hex
    run("ssh", host, f"mkdir {remote}")
    try:
        exe = ROOT / "build/shaders-win-cli.exe"
        pak = ROOT / "build/shaders-win/shaders.pak"
        run("scp", "-q", exe, pak, f"{host}:{remote}/")
        for label in ["win-warp", "win-hardware"]:
            folder = out / label
            folder.mkdir(exist_ok=True)
            setup = "set KEGA_TEST_HARDWARE=1&& " if label == "win-hardware" else ""
            if "--timing" in sys.argv:
                setup += "set KEGA_TEST_TIMING=1&& "
            output = run("ssh", host, f"cd {remote} && {setup}shaders-win-cli.exe {' '.join(NAMES)}", stdout=subprocess.PIPE)
            report(folder, output.stdout)
            run("scp", "-q", f"{host}:{remote}/*.raw", folder)
    finally:
        run("ssh", host, f"rmdir /s /q {remote}")


def check(out):
    out.mkdir(parents=True, exist_ok=True)
    mac = out / "mac"
    mac.mkdir(exist_ok=True)
    run("./kega", "build", HERE, "native")
    env = dict(os.environ)
    if "--timing" in sys.argv:
        env["KEGA_TEST_TIMING"] = "1"
    result = run(ROOT / "build/shaders", *(mac / name for name in NAMES), stdout=subprocess.PIPE, env=env)
    report(mac, result.stdout)
    names = ["mac"]
    if "--windows" in sys.argv:
        windows(out)
        names.extend(["win-warp", "win-hardware"])
    node = ["node"] if os.environ.get("PLAYWRIGHT_CORE") else ["kugi", "exec", "--", "node"]
    if "--no-web" not in sys.argv:
        run("./kega", "build", HERE, "web")
        run(*node, HERE / "browser.cjs", out, timeout=150)
        names.extend(["chrome", "webkit"])
    run(*node, HERE / "check.cjs", out, *names)


def check_partial_packages(game):
    shutil.copytree(HERE / "src", game / "src")
    (game / "src/label.txt").write_text("label")
    main = game / "src/main.kizu"
    source = main.read_text()
    assert 'return "";' in source
    main.write_text(source.replace('return "";', 'return @embed_file("src/label.txt");', 1))
    modules = os.path.relpath(ROOT / "engine/kizu", game)
    (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", modules))
    shaders = game / "shaders"
    kizu = [os.environ["KIZU"]] if os.environ.get("KIZU") else ["kugi", "exec", "--", "kizu"]
    for kind in ("empty", "surface", "material", "post"):
        shader = shaders / ("3.material" if kind == "material" else f"1.{kind}")
        if kind != "empty":
            shader.write_text((HERE / "shaders" / shader.name).read_text())
        package = game / kind
        run(sys.executable, ROOT / "tools/shaders.py", "prepare", game, package)
        run(*kizu, "check", package)
        shader.unlink(missing_ok=True)


def main():
    with tempfile.TemporaryDirectory(prefix="kega-shaders-") as tmp:
        bad = Path(tmp) / "shaders"
        bad.mkdir()
        (bad / "2.post").write_text("rgb = vec3(1.0));")
        result = subprocess.run([sys.executable, ROOT / "tools/shaders.py", "web", tmp], text=True, capture_output=True)
        assert result.returncode and "shaders/2.post:1" in result.stderr, result
        (bad / "2.post").unlink()
        check_partial_packages(Path(tmp).resolve())
        if sys.platform == "darwin":
            check(Path(sys.argv[sys.argv.index("--out") + 1]).resolve() if "--out" in sys.argv else Path(tmp))
        else:
            print("shaders: skipped rendering (requires Metal reference)")


if __name__ == "__main__":
    main()
