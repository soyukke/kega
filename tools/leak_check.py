#!/usr/bin/env python3
"""公開する kega の git に、非公開の語が入っていないかを確かめる (./kega verify のルール engine/rules/leak-check.json)。

語の一覧は非公開の側に置く: docs/knowhow/kega/leak-words.txt (1 行 1 語、大文字小文字を区別しない)。.git/info/exclude に書いたゲームの名前も足す。
一覧が無い時 (公開側だけを clone した時) は飛ばす。見るのは git で管理するファイル、まだ足していないファイル、全部の commit メッセージ。
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORDS = ROOT / "docs" / "knowhow" / "kega" / "leak-words.txt"
EXCLUDE = ROOT / ".git" / "info" / "exclude"


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def words():
    found = {line.strip() for line in WORDS.read_text().splitlines() if line.strip()}
    if EXCLUDE.exists():
        found |= set(re.findall(r"^/games/([^/]+)/$", EXCLUDE.read_text(), re.M))
    return found


def main():
    if not WORDS.exists():
        print("leak: 語の一覧が無いので飛ばす")
        return 0
    pattern = re.compile(r"(?<![A-Za-z0-9])(" + "|".join(re.escape(word) for word in sorted(words(), key=len, reverse=True)) + r")(?![A-Za-z0-9])", re.I)
    bad = []
    files = git("ls-files", "-z").split("\0") + git("ls-files", "-z", "--others", "--exclude-standard").split("\0")
    for name in sorted(set(filter(None, files))):
        path = ROOT / name
        if not path.is_file() or path.is_symlink():
            continue
        try:
            text = path.read_text()
        except UnicodeDecodeError:
            continue
        for number, line in enumerate(text.splitlines(), 1):
            hit = pattern.search(line)
            if hit:
                bad.append(f"{name}:{number}: {hit.group(1)}")
    for commit in git("log", "--all", "--format=%h %B%x00").split("\0"):
        hit = pattern.search(commit)
        if hit:
            bad.append(f"commit {commit.strip().split(' ')[0]}: {hit.group(1)}")
    for line in bad:
        print(line)
    return 1 if bad else 0


sys.exit(main())
