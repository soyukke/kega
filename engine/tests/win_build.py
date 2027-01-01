"""Build a small test game for Windows. That build wants an app icon, so a game without one borrows the engine's for the time it takes.
Run alone, this names the tests that build for Windows without it."""

import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIRECT = re.compile(r'"build",\s*[^"\n]+,\s*"win"')
ALLOWED = ("icon_test.py", "win_build.py")


def build(game):
    icon = Path(game) / "web/icon.png"
    borrowed = not icon.exists()
    if borrowed:
        shutil.copy(ROOT / "engine/assets/default_icon.png", icon)
    try:
        done = subprocess.run([str(ROOT / "kega"), "build", str(game), "win"], cwd=ROOT, text=True, capture_output=True)
    finally:
        if borrowed:
            icon.unlink()
    if done.returncode:
        raise SystemExit(f"kega build {game} win\n{done.stdout[-2000:]}\n{done.stderr[-4000:]}")


def main():
    assert DIRECT.search('run(ROOT / "kega", "build", game, "win")')
    found = [f"{path.relative_to(ROOT)}:{number}: {line.strip()}" for path in sorted((ROOT / "engine/tests").rglob("*.py")) if path.name not in ALLOWED
             for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1) if DIRECT.search(line)]
    if found:
        raise SystemExit("\n".join(found))
    print("win_build: ok")


if __name__ == "__main__":
    main()
