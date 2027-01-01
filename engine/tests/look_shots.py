"""Shoot every look of a small test game and hand the pictures to its check.mjs (used by glow_broken and short_shadow).

The game draws picture k of look w into the file w * pictures + k: natively the files are its arguments, on the Web
look_at(w) gives the look and the key 'a' + k picks the picture. Use --windows for D3D11 (WARP and the real GPU),
--no-web for Mac only and --keep <dir> to keep the pictures."""

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parents[1]


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def prepare(here, work):
    game = work / here.name
    shutil.copytree(here, game, ignore=shutil.ignore_patterns("*.py", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((here / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    if not (game / "web").is_dir():
        (game / "web").mkdir()
        (game / "web/index.html").write_text((TESTS / "look_shots.html").read_text().replace("NAME", here.name))
    return game


def mac(game, out, names):
    run(ROOT / "kega", "build", game, "native")
    out.mkdir()
    return run(ROOT / "build" / game.name, *(out / name for name in names), excuse="no Metal device") is not None


def windows(game, out, names):
    run(ROOT / "kega", "build", game, "win")
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-{game.name}-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / f"build/{game.name}-win-cli.exe", ROOT / f"build/{game.name}-win/{game.name}.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            run("ssh", host, f'cd /d "{remote}" && {setup}{game.name}-win-cli.exe {" ".join(names)}')
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def built_web(game):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print(f"{game.name}: playwright-core が無いので Web は飛ばした")
        return False
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    return True


def web(game, out, looks, pictures):
    if not built_web(game):
        return []
    run(*node(), TESTS / "look_shots.cjs", game / "web", out, looks, pictures, timeout=240)
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def check(here, looks, pictures):
    with tempfile.TemporaryDirectory(prefix=f"kega-{here.name}-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(here, work)
        out = work / "pictures"
        out.mkdir()
        names = [f"{k}.raw" for k in range(looks * pictures)]
        hosts = []
        if sys.platform == "darwin" and mac(game, out / "mac", names):
            hosts.append("mac")
        else:
            print(f"{here.name}: GPU が無いので Mac は飛ばした")
        if "--windows" in sys.argv:
            hosts += windows(game, out, names)
        if "--no-web" not in sys.argv:
            hosts += web(game, out, looks, pictures)
        if "--keep" in sys.argv:
            shutil.copytree(out, sys.argv[sys.argv.index("--keep") + 1], dirs_exist_ok=True)
        if hosts:
            done = subprocess.run([*node(), str(here / "check.mjs"), str(out), str(looks), str(pictures), *hosts], cwd=ROOT)
            raise SystemExit(done.returncode)
