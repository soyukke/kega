#!/usr/bin/env python3
"""画面に重ねる絵の .png の隣に同じ名前の .webp があると、Web だけがそれを読むかを、共有の絵と言語ごとの絵で見る。
Chrome・WebKit: 取りに行くファイル・絵の色・四角の位置を、言語を替える前と後、.webp を 2 つ消した後で比べる。
Mac と --windows: 資産の検査が、隣に .png の無い .webp と表に無い絵だけを断り、.app と .pak に隣の .webp を入れない。"""

import base64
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
sys.path[:0] = [str(HERE.parent), str(HERE.parent / "mesh_pbr_maps"), str(ROOT / "tools")]
import look_shots  # noqa: E402
import pack  # noqa: E402
import win_build  # noqa: E402
from fixture import png_rgba  # noqa: E402

PNG = {"star.png": (220, 40, 40), "title.png": (40, 80, 220), "ja/title.png": (200, 40, 200)}
WEBP = {
    "star.webp": ((40, 200, 60), "UklGRh4AAABXRUJQVlA4TBEAAAAvJ8AEAAdQ5KKUp/+BiOh/AAA="),
    "title.webp": ((230, 200, 40), "UklGRh4AAABXRUJQVlA4TBEAAAAvJ8AEAAdQ5JoXpf+BiOh/AAA="),
    "ja/title.webp": ((40, 200, 220), "UklGRh4AAABXRUJQVlA4TBEAAAAvJ8AEAAdQ5KKUu/+BiOh/AAA="),
}
COLORS = {**PNG, **{name: color for name, (color, _) in WEBP.items()}}
UNLISTED = ["ja/lone.webp", "ja/star.webp", "ja/extra.png", "ja/extra.webp"]
SHIPPED = sorted([*PNG, *UNLISTED[:3]])


def drawn(name):
    return png_rgba(40, 20, lambda *_: (*PNG[name], 255)) if name in PNG else base64.b64decode(WEBP[name][1])


def put(folder, names, like=None):
    for name in names:
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(drawn(like or name))


def kept(folder):
    return sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*") if path.is_file())


def same(found, wanted, what):
    if found != wanted:
        raise SystemExit(f"webp pictures: {what}\n  {found}\n  {wanted}")


def told(done, wanted, what):
    lines = [line.replace("\\", "/") for line in (done.stdout + done.stderr).splitlines() if ".png" in line or ".webp" in line]
    missed = [name for name in wanted if not any(line.rstrip().endswith("/" + name) for line in lines)]
    if missed or len(lines) != len(wanted) or (done.returncode != 0) != bool(wanted):
        raise SystemExit(f"webp pictures: {what}: exit {done.returncode}, {lines}, {wanted}")


def web(game, images):
    for gone in ([], ["star.webp", "ja/title.webp"]):
        for name in gone:
            (images / name).unlink()
        if not look_shots.built_web(game):
            return
        there = kept(images)
        same((game / "web/engine/images.txt").read_text().split(), there, "the list the build tells the host")
        star, title, local = (name + (".webp" if name + ".webp" in there else ".png") for name in ("star", "title", "ja/title"))
        wanted = {"en": {"files": [star, title], "colors": [COLORS[star], COLORS[title]]}, "ja": {"files": [local], "colors": [COLORS[star], COLORS[local]]}}
        print(look_shots.run(*look_shots.node(), HERE / "browser.cjs", game / "web", json.dumps(wanted), timeout=120), end="")


def pak(game, images):
    put(images, UNLISTED, "star.webp")
    same(sorted(key.removeprefix("images/") for key, _ in pack.files(str(game / "web"), "images")), SHIPPED, "the pictures in the .pak")


def mac(game, images):
    look_shots.run(ROOT / "kega", "build", game, "native")
    check = [ROOT / "build" / game.name]
    told(subprocess.run(check, text=True, capture_output=True), [], "Mac with a .webp beside every .png")
    put(images, UNLISTED, "star.webp")
    told(subprocess.run(check, text=True, capture_output=True), UNLISTED, "Mac with pictures the table does not name")
    look_shots.run(ROOT / "kega", "build", game, "mac")
    same(kept(ROOT / f"build/{game.name}.app/Contents/Resources/images"), SHIPPED, "the pictures in the .app")
    print("webp pictures: mac ok")


def windows(game, images):
    win_build.build(game)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    temp = look_shots.run("ssh", host, "echo %TEMP%").strip().replace("\\", "/")
    remote = f"{temp}/kega-{game.name}-{uuid.uuid4().hex}"
    look_shots.run("ssh", host, f'mkdir "{remote}"')
    try:
        look_shots.run("scp", "-q", ROOT / f"build/{game.name}-win-cli.exe", f"{host}:{remote}/")
        for more in ([], UNLISTED):
            put(images, more, "star.webp")
            look_shots.run("scp", "-q", "-r", images, f"{host}:{remote}/")
            told(subprocess.run(["ssh", host, f'cd /d "{remote}" && {game.name}-win-cli.exe'], text=True, capture_output=True), more, f"Windows with {more}")
    finally:
        look_shots.run("ssh", host, f'rmdir /s /q "{remote}"')
    print("webp pictures: windows ok")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-webp-pictures-") as tmp:
        game = look_shots.prepare(HERE, Path(tmp).resolve())
        images = game / "web/images"
        for wanted, check in ((True, pak), (sys.platform == "darwin", mac), ("--windows" in sys.argv, windows), ("--no-web" not in sys.argv, web)):
            if wanted:
                shutil.rmtree(images, ignore_errors=True)
                put(images, [*PNG, *WEBP])
                check(game, images)


if __name__ == "__main__":
    main()
