#!/usr/bin/env python3
"""ゲームの中に submodule で置いた kega が、安全な版かを確かめる (ルール kega-pin。./kega verify の rules の段)。

  - 中の kega に未 commit の変更が無い (ゲームの中で engine を直に編集しない。直すのは kega 本体の worktree)
  - 固定した commit が kega の main に入っている (まだ main に無い枝の版でゲームを commit しない)

kega 本体とその worktree では何もしない (submodule の時だけ確かめる)。
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True)


def main():
    if not git("rev-parse", "--show-superproject-working-tree").stdout.strip():
        return 0
    bad = []
    dirty = git("status", "--porcelain").stdout.strip()
    if dirty:
        bad.append("中の kega に未 commit の変更がある。ここでは編集せず、kega 本体で worktree を切って直す:\n" + dirty)
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    if git("merge-base", "--is-ancestor", "HEAD", "origin/main").returncode != 0:
        bad.append(f"固定した版 {head} が kega の main (origin/main) に無い。試している間はこのままでよいが、ゲームを commit する前に、main に入れて push してから `git -C kega fetch origin && git -C kega checkout --detach origin/main` で main の版にする")
    for line in bad:
        print(line, file=sys.stderr)
    return 1 if bad else 0


sys.exit(main())
