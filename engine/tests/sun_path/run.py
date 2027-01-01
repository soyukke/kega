#!/usr/bin/env python3
"""Move the sun with set_sun through the real hosts and compare the pictures (Mac, Chrome, WebKit, --windows for D3D11).
Each style is drawn without the call, with the Look's own sun, with another sun, with that sun written in the Look, and
after the call stopped. The rest checks the shadow's way, the dusk and the sun in the sky. --no-web draws on Mac only and
--png-dir <dir> keeps the pictures."""

import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(ROOT / "tools"), str(HERE.parent / "reflect")]
import fixture
import reflect

STYLES = 4
PICTURES = 31
NAMES = [f"{k}.raw" for k in range(PICTURES)] + [f"back{k}.raw" for k in range(STYLES)]


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def prepare(work):
    game = work / "sun_path"
    shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    (game / "web/images").mkdir()
    fixture.photo(work / "flat.hdr", work / "runs.hdr")
    reflect.bake(work / "flat.hdr", game / "web/images/sky.png", 512)
    return game


def mac(game, out):
    run(ROOT / "kega", "build", game, "native")
    (out / "mac").mkdir()
    done = run(ROOT / "build/sun_path", *(out / "mac" / name for name in NAMES), excuse="no Metal device")
    return [] if done is None else ["mac"]


def windows(game, out):
    run(ROOT / "kega", "build", game, "win")
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-sun-path-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / "build/sun_path-win-cli.exe", ROOT / "build/sun_path-win/sun_path.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            run("ssh", host, f'cd /d "{remote}" && {setup}sun_path-win-cli.exe {" ".join(NAMES)}')
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def web(game, out):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("sun_path: playwright-core が無いので Web は飛ばした")
        return []
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    run(*node(), HERE / "browser.cjs", game / "web", out, PICTURES, STYLES, timeout=240)
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def png(raw, folder):
    data = bytearray(raw.read_bytes())
    data[0::4], data[2::4] = data[2::4], data[0::4]
    del data[3::4]
    rows = b"".join(b"\0" + bytes(data[y * 1920:(y + 1) * 1920]) for y in range(360))
    (folder / f"{raw.parent.name}-{raw.stem}.png").write_bytes(reflect.png(640, 360, rows))


def main():
    if sys.platform != "darwin":
        print("sun_path: 基準の Mac の絵が撮れないので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-sun-path-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(work)
        out = work / "pictures"
        out.mkdir()
        jobs = [mac]
        if "--no-web" not in sys.argv:
            jobs.append(web)
        if "--windows" in sys.argv:
            jobs.append(windows)
        with ThreadPoolExecutor(len(jobs)) as pool:
            names = [list(made) for made in pool.map(lambda job: job(game, out), jobs)]
        if not names[0]:
            print("sun_path: GPU が無いので飛ばした")
            return
        names = sum(names, [])
        if "--png-dir" in sys.argv:
            folder = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            folder.mkdir(parents=True, exist_ok=True)
            with ThreadPoolExecutor(4) as pool:
                list(pool.map(lambda raw: png(raw, folder), [raw for name in names for raw in (out / name).glob("*.raw")]))
        print(run(*node(), HERE / "check.mjs", out, *names), end="")


if __name__ == "__main__":
    main()
