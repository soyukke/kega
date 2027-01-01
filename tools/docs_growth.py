#!/usr/bin/env python3
"""docs の合計が main より増えていないかを確かめる (ルール docs-no-growth)。足すなら同じ量を削る。

AGENTS.md は AGENTS_LIMIT バイトまで。数えるのは git の *.md のうち EXEMPT に無い物。比べる相手は main か origin/main との分かれ目で、HEAD に近い方。
"""

import fnmatch
import subprocess
import sys
from pathlib import Path

EXEMPT = ("README.md", "AGENTS.md", ".github/*", "docs/adr/*", "docs/changes.md", "docs/tasks.md")

AGENTS_LIMIT = 16384


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), "-c", "core.quotePath=false", *args], capture_output=True, text=True)


def counted(name):
    return name.endswith(".md") and not any(fnmatch.fnmatch(name, pattern) for pattern in EXEMPT)


def fork_point(root):
    found = []
    for ref in ("refs/heads/main", "refs/remotes/origin/main"):
        base = git(root, "merge-base", "HEAD", ref).stdout.strip()
        if base:
            found.append((int(git(root, "rev-list", "--count", f"{base}..HEAD").stdout), base))
    return min(found)[1] if found else None


def before(root, base):
    rows = (line.split("\t", 1) for line in git(root, "ls-tree", "-r", "-l", base).stdout.splitlines())
    return {name: int(meta.split()[3]) for meta, name in rows if counted(name)}


def after(root):
    names = git(root, "ls-files", "--cached", "--others", "--exclude-standard").stdout.splitlines()
    return {name: (root / name).stat().st_size for name in names if counted(name) and (root / name).is_file()}


def main(root):
    agents = root / "AGENTS.md"
    size = agents.stat().st_size if agents.is_file() else 0
    if size > AGENTS_LIMIT:
        print(f"docs: AGENTS.md が上限の 16 KB を超えている ({size} バイト)。API 一覧や個別機能の説明は AGENTS.md に足さず、コード (engine/kizu/engine/*.kizu)・見本・./kega の usage・検査ルールの失敗文へ移して AGENTS.md を 16 KB 以下に削る", file=sys.stderr)
        return 1
    base = fork_point(root)
    if base is None:
        print("docs: main が無いので飛ばす")
        return 0
    old, new = before(root, base), after(root)
    grown = sum(new.values()) - sum(old.values())
    if grown <= 0:
        print(f"docs: 合計 {sum(new.values())} バイト ({grown:+d})")
        return 0
    print(f"docs: 合計が {grown} バイト増えた", file=sys.stderr)
    for name in sorted(old.keys() | new.keys()):
        change = new.get(name, 0) - old.get(name, 0)
        if change:
            print(f"  {name} {change:+d}{' (新しいファイル)' if name not in old else ''}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent))
