#!/usr/bin/env python3
"""Draw balls of many materials under a 360 degree picture (Look.reflect_image) through the real hosts and compare them.
Use --windows for D3D11, --no-web for Mac only and --png-dir <dir> to keep the pictures."""

import os
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fixture

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path[:0] = [str(ROOT / "tools"), str(HERE.parent)]
import reflect
import win_build

LOOKS = 12
UNUSABLE = ["10", "11"]
NAMES = [f"{k}.raw" for k in range(LOOKS)]
TOLD = "look: reflect_image"


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def told_once(label, output):
    assert output.count(TOLD) == len(UNUSABLE), f"{label}: a picture that can not be used must be told once per look\n{output}"


def chunks(data):
    at, kinds = 8, []
    while at < len(data):
        size, kind = struct.unpack_from(">I4s", data, at)
        kinds.append(kind)
        at += size + 12
    return kinds


def bake(work, folder):
    flat, runs = work / "flat.hdr", work / "runs.hdr"
    fixture.photo(flat, runs)
    with ThreadPoolExecutor(2) as pool:
        made = list(pool.map(lambda job: reflect.bake(*job), [(flat, work / "flat.png", 512), (runs, folder / "sky.png", 512)]))
    data = (folder / "sky.png").read_bytes()
    assert data == (work / "flat.png").read_bytes(), "a run length encoded photo and a plain one give different pictures"
    assert struct.unpack_from(">2I5B", data, 16) == (512, 384, 8, 2, 0, 0, 0), "the picture must be 4:3, 8 bit RGB"
    assert set(chunks(data)) == {b"IHDR", b"IDAT", b"IEND"}, "the picture must carry no colour information"
    assert all(abs(told["elevation"] - fixture.SUN[1]) < 0.5 and told["held"] > 0 for told in made), made
    (folder / "wrong.png").write_bytes(reflect.png(64, 32, (b"\0" + bytes([200, 60, 60]) * 64) * 32))


def prepare(work):
    game = work / "reflect"
    shutil.copytree(HERE, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((HERE / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    fixture.models(game / "web/models")
    (game / "web/images").mkdir()
    bake(work, game / "web/images")
    return game


def mac(game, out):
    run(ROOT / "kega", "build", game, "native")
    out.mkdir()
    output = run(ROOT / "build/reflect", "360", *(out / name for name in NAMES), excuse="no Metal device")
    if output is None:
        return False
    told_once("mac", output)
    return True


def windows(game, out):
    win_build.build(game)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-reflect-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / "build/reflect-win-cli.exe", ROOT / "build/reflect-win/reflect.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            told_once(label, run("ssh", host, f'cd /d "{remote}" && {setup}reflect-win-cli.exe 360 {" ".join(NAMES)}'))
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def web(game, out):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print("reflect: playwright-core が無いので Web は飛ばした")
        return []
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    run(*node(), HERE / "browser.cjs", game / "web", out, LOOKS, *UNUSABLE, timeout=240)
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def keep(out, names, folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name in names:
        for raw in (out / name).glob("*.raw"):
            run("ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "bgra", "-video_size", "640x360", "-i", raw,
                "-frames:v", "1", "-update", "1", folder / f"{name}-{raw.stem}.png")


def main():
    if sys.platform != "darwin":
        print("reflect: 基準の Mac の絵が撮れないので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-reflect-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(work)
        out = work / "pictures"
        out.mkdir()
        if not mac(game, out / "mac"):
            print("reflect: GPU が無いので飛ばした")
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
