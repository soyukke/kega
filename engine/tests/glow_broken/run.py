#!/usr/bin/env python3
"""Break one pixel with a game's shader (NaN, negative, too large) and check that the glow does not carry it to the others:
every other pixel must be as it is when that pixel is 0. Use --windows for D3D11 and --no-web for Mac only."""

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
LOOKS, PIXELS = 6, 8
NAMES = [f"{k}.raw" for k in range(LOOKS * PIXELS)]


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def prepare(work):
    game = work / "glow_broken"
    shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    return game


def mac(game, out):
    run(ROOT / "kega", "build", game, "native")
    out.mkdir()
    return run(ROOT / "build/glow_broken", *(out / name for name in NAMES), excuse="no Metal device") is not None


def windows(game, out):
    run(ROOT / "kega", "build", game, "win")
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-glow-broken-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / "build/glow_broken-win-cli.exe", ROOT / "build/glow_broken-win/glow_broken.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            run("ssh", host, f'cd /d "{remote}" && {setup}glow_broken-win-cli.exe {" ".join(NAMES)}')
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def web(game, out):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("glow broken: playwright-core が無いので Web は飛ばした")
        return []
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    run(*node(), HERE / "browser.cjs", game / "web", out, LOOKS, PIXELS, timeout=240)
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def main():
    with tempfile.TemporaryDirectory(prefix="kega-glow-broken-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(work)
        out = work / "pictures"
        out.mkdir()
        names = []
        if sys.platform == "darwin" and mac(game, out / "mac"):
            names.append("mac")
        else:
            print("glow broken: GPU が無いので Mac は飛ばした")
        if "--windows" in sys.argv:
            names += windows(game, out)
        if "--no-web" not in sys.argv:
            names += web(game, out)
        if names:
            done = subprocess.run([*node(), str(HERE / "check.mjs"), str(out), str(LOOKS), str(PIXELS), *names], cwd=ROOT)
            raise SystemExit(done.returncode)


if __name__ == "__main__":
    main()
