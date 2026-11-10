#!/usr/bin/env python3
"""変更のあったゲームの ./kega verify を流す (Claude Code の Stop hook。.claude/settings.json)。

対象は verify.json のあるゲームだけ。ゲームの中 (別の git でも) が変わったらそのゲーム、engine・tools など共通の部分が変わったら全部。
kega の外に置いたゲームは、hook の引数にそのフォルダを書く (python3 <kega>/tools/verify_changed.py <フォルダ>)。その git に変更があればそのゲームだけを流す。
同じ変更で通ったら build/verify-changed.stamp に残して流し直さない。落ちたら理由を stderr に出して exit 2 で作業を続けさせる
(hook の入力の stop_hook_active が真なら、続けさせた後なので止めるのを邪魔しない)。
"""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

from games import game_dir, named

ROOT = Path(__file__).resolve().parent.parent
STAMP = ROOT / "build" / "verify-changed.stamp"


def git(directory, *args):
    return subprocess.run(["git", *args], cwd=directory, capture_output=True, text=True).stdout


def games():
    return sorted(path.parent.name for path in (ROOT / "games").glob("*/verify.json"))


def nested(game):
    return (game_dir(named(game)) / ".git").exists()


def changed():
    found = set()
    common = False
    for line in git(ROOT, "status", "--porcelain").splitlines():
        path = line[3:].split(" -> ")[-1]
        head = re.match(r"games/([^/]+)/", path)
        if head:
            found.add(head.group(1))
        elif path.startswith(("engine/", "tools/", "kega")):
            common = True
    for game in games():
        if nested(game) and git(game_dir(game), "status", "--porcelain"):
            found.add(game)
    return sorted(set(games()) if common else found & set(games()))


def fingerprint(targets):
    state = hashlib.sha256()
    state.update(git(ROOT, "status", "--porcelain").encode())
    state.update(git(ROOT, "diff").encode())
    for game in targets:
        if nested(game):
            state.update(git(game_dir(named(game)), "status", "--porcelain").encode())
            state.update(git(game_dir(named(game)), "diff").encode())
    return state.hexdigest()


def with_kizu():
    env = dict(os.environ)
    if "KIZU" not in env:
        version = re.search(r'fn kizu_version\(\) -> \[\]u8 \{\s*return "([^"]+)"', (ROOT / "engine/cli/src/main.kizu").read_text())
        pinned = sorted((ROOT / "build" / "kizu").glob(f"kizu-{version.group(1)}-*/bin/kizu")) if version else []
        if pinned:
            env["KIZU"] = str(pinned[0])
    return env


def main():
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        payload = {}
    if payload.get("stop_hook_active"):
        return 0
    folders = [str(Path(given).resolve()) for given in sys.argv[1:]]
    targets = [folder for folder in folders if git(folder, "status", "--porcelain")] if folders else changed()
    if not targets:
        return 0
    mark = fingerprint(targets)
    if STAMP.exists() and STAMP.read_text() == mark:
        return 0
    failed = []
    for game in targets:
        done = subprocess.run(["./kega", "verify", game], cwd=ROOT, env=with_kizu(), capture_output=True, text=True)
        if done.returncode != 0:
            lines = (done.stderr + done.stdout).splitlines()
            failed.append(f"./kega verify {game} が落ちた:\n" + "\n".join(lines[-40:]))
    if failed:
        print("\n\n".join(failed), file=sys.stderr)
        return 2
    STAMP.parent.mkdir(exist_ok=True)
    STAMP.write_text(mark)
    return 0


sys.exit(main())
