"""Draw the numbered pictures of a small game through the real hosts (Mac, Chrome, WebKit, --windows for D3D11) and hand
the raw files to the game's check.mjs. pages lists, for every browser page, the [file name, picture] pairs drawn on it."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "engine/tests/reflect")]
import reflect


def run(*args, excuse=None, **more):
    done = subprocess.run([str(a) for a in args], cwd=ROOT, text=True, capture_output=True, **more)
    if excuse and excuse in done.stdout:
        return None
    if done.returncode:
        raise SystemExit(f"{' '.join(str(a) for a in args[:4])}\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")
    return done.stdout


def prepare(here, work):
    game = work / here.name
    shutil.copytree(here, game, ignore=shutil.ignore_patterns("*.py", "*.cjs", "*.mjs", "__pycache__"))
    (game / "engine_kizu").symlink_to((ROOT / "engine/kizu").resolve())
    (game / "kizu.toml").write_text((here / "kizu.toml").read_text().replace("../../kizu", "engine_kizu"))
    return game


def files(pages):
    return [f"{name}.raw" for name in sorted((name for page in pages for name, _ in page), key=lambda name: (not name.isdigit(), len(name), name))]


def mac(game, out, pages):
    run(ROOT / "kega", "build", game, "native")
    (out / "mac").mkdir()
    done = run(ROOT / "build" / game.name, *(out / "mac" / name for name in files(pages)), excuse="no Metal device")
    return [] if done is None else ["mac"]


def windows(game, out, pages):
    shutil.copy(ROOT / "engine/assets/default_icon.png", game / "web/icon.png")
    run(ROOT / "kega", "build", game, "win")
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-{game.name}-{uuid.uuid4().hex}"
    run("ssh", host, f'mkdir "{remote}"')
    try:
        run("scp", "-q", ROOT / f"build/{game.name}-win-cli.exe", ROOT / f"build/{game.name}-win/{game.name}.pak", f"{host}:{remote}/")
        for label, setup in (("win-warp", ""), ("win-hardware", "set KEGA_TEST_HARDWARE=1&& ")):
            run("ssh", host, f'cd /d "{remote}" && {setup}{game.name}-win-cli.exe {" ".join(files(pages))}')
            (out / label).mkdir()
            run("scp", "-q", f"{host}:{remote}/*.raw", out / label)
    finally:
        run("ssh", host, f'rmdir /s /q "{remote}"')
    return ["win-warp", "win-hardware"]


def node():
    return ["kugi", "exec", "--", "node"] if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi") else ["node"]


def web(game, out, pages):
    if subprocess.run([*node(), "-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode:
        print(f"{game.name}: playwright-core が無いので Web は飛ばした")
        return []
    run(ROOT / "kega", "_verify-build", game, "web-fast")
    run(*node(), Path(__file__).with_name("browser.cjs"), game / "web", out, json.dumps(pages), timeout=240)
    return [name for name in ("chrome", "webkit") if (out / name).is_dir()]


def png(raw, folder):
    data = bytearray(raw.read_bytes())
    data[0::4], data[2::4] = data[2::4], data[0::4]
    del data[3::4]
    rows = b"".join(b"\0" + bytes(data[y * 1920:(y + 1) * 1920]) for y in range(360))
    (folder / f"{raw.parent.name}-{raw.stem}.png").write_bytes(reflect.png(640, 360, rows))


def main(here, pages, dress):
    name = here.name
    if sys.platform != "darwin":
        print(f"{name}: 基準の Mac の絵が撮れないので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix=f"kega-{name}-") as tmp:
        work = Path(tmp).resolve()
        game = prepare(here, work)
        dress(work, game)
        out = work / "pictures"
        out.mkdir()
        jobs = [mac]
        if "--no-web" not in sys.argv:
            jobs.append(web)
        if "--windows" in sys.argv:
            jobs.append(windows)
        with ThreadPoolExecutor(len(jobs)) as pool:
            hosts = [list(made) for made in pool.map(lambda job: job(game, out, pages), jobs)]
        if not hosts[0]:
            print(f"{name}: GPU が無いので飛ばした")
            return
        hosts = sum(hosts, [])
        if "--png-dir" in sys.argv:
            folder = Path(sys.argv[sys.argv.index("--png-dir") + 1]).resolve()
            folder.mkdir(parents=True, exist_ok=True)
            with ThreadPoolExecutor(4) as pool:
                list(pool.map(lambda raw: png(raw, folder), [raw for host in hosts for raw in (out / host).glob("*.raw")]))
        print(run(*node(), here / "check.mjs", out, *hosts), end="")
