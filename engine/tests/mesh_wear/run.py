#!/usr/bin/env python3
"""Draw glb files as they are, and the same shapes made in code that wear the materials of those files (MeshData.wear), through the real hosts.
Each pair must give the same picture. Use --windows for D3D11, --no-web for Mac only and --png-dir <dir> to keep the pictures."""

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import models

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
import win_build

NAMES = [f"{k}.raw" for k in range(22)]
ABSENT = "900"


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def told_once(label, output):
    assert output.split().count(ABSENT) == 1, f"{label}: a missing glb must be told exactly once\n{output}"


def prepare(work):
    game = work / "wear"
    shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    models.write(game / "web/models")
    return game


def mac(game, out):
    run(ROOT / "kega", "build", game, "native")
    out.mkdir()
    output = run(ROOT / "build/wear", *(out / name for name in NAMES), excuse="no Metal device")
    if output is None:
        return False
    told_once("mac", output)
    return True


def windows(game, out):
    win_build.build(game)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-mesh-wear-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / "build/wear-win-cli.exe", ROOT / "build/wear-win/wear.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            told_once(label, run("ssh", host, f'cd /d "{remote}" && {setup}wear-win-cli.exe {" ".join(NAMES)}'))
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def web(game, out):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("mesh_wear: playwright-core が無いので Web は飛ばした")
        return []
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    print(run(*node(), HERE / "browser.cjs", game / "web", out, timeout=240), end="")
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def keep(out, names, folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        for raw in (out / name).glob("*.raw"):
            run("ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra", "-video_size", "640x360", "-i", raw,
                "-frames:v", "1", "-update", "1", folder / f"{name}-{raw.stem}.png")


def main():
    if sys.platform != "darwin":
        print("mesh_wear: 基準の Mac の絵が撮れないので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-mesh-wear-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(work)
        out = work / "pictures"
        out.mkdir()
        if not mac(game, out / "mac"):
            print("mesh_wear: GPU が無いので飛ばした")
            return
        names = ["mac"]
        if "--windows" in sys.argv:
            names += windows(game, out)
        if "--no-web" not in sys.argv:
            names += web(game, out)
        if "--png-dir" in sys.argv:
            keep(out, names, Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve())
        print(run(*node(), HERE / "check.mjs", out, *names), end="")


if __name__ == "__main__":
    main()
