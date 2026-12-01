#!/usr/bin/env python3
"""公開する kega の git に、非公開の語が入っていないかを確かめる (./kega verify のルール engine/rules/leak-check.json)。

語の一覧は非公開の側に置く: docs/knowhow/kega/leak-words.txt または ../game-knowhow/kega/leak-words.txt (1 行 1 語、大文字小文字を区別しない)。
.git/info/exclude に書いたゲームの名前も足す。一覧が無い時 (公開側だけを clone した時) は飛ばす。
見るのは git で管理するファイル、まだ足していないファイル、全部の commit メッセージ。
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def common_git_dir():
    try:
        out = git("rev-parse", "--git-common-dir").strip()
    except subprocess.CalledProcessError:
        return None
    if not out:
        return None
    path = Path(out)
    return path if path.is_absolute() else (ROOT / path).resolve()


def find_words(common):
    candidates = [
        ROOT / "docs" / "knowhow" / "kega" / "leak-words.txt",
        ROOT.parent / "game-knowhow" / "kega" / "leak-words.txt",
    ]
    if common is not None:
        main_root = common.parent
        candidates.extend([
            main_root / "docs" / "knowhow" / "kega" / "leak-words.txt",
            main_root.parent / "game-knowhow" / "kega" / "leak-words.txt",
        ])
    for path in candidates:
        if path.is_file():
            return path
    return None


def words(words_path, common):
    found = {line.strip() for line in words_path.read_text().splitlines() if line.strip()}
    exclude = (common / "info" / "exclude") if common is not None else (ROOT / ".git" / "info" / "exclude")
    if exclude.is_file():
        found |= set(re.findall(r"^/games/([^/]+)/$", exclude.read_text(), re.M))
    return found


def main():
    common = common_git_dir()
    words_path = find_words(common)
    if words_path is None:
        print("leak: 語の一覧が無いので飛ばす")
        return 0
    if common is None:
        print("leak: git リポジトリではないので飛ばす")
        return 0
    word_set = words(words_path, common)
    if not word_set:
        return 0
    pattern = re.compile(
        r"(?<![A-Za-z0-9])(" + "|".join(re.escape(word) for word in sorted(word_set, key=len, reverse=True)) + r")(?![A-Za-z0-9])",
        re.I,
    )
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
