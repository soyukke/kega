#!/usr/bin/env python3
"""tools/docs_growth.py: a branch may move and cut docs but not grow them, and main and a pinned submodule always pass."""

import subprocess
import sys
import tempfile
from pathlib import Path

TOOL = Path(__file__).resolve().parents[2] / "tools/docs_growth.py"


def main():
    with tempfile.TemporaryDirectory(prefix="kega-docs-growth-") as tmp:
        root = Path(tmp)

        def git(*args):
            subprocess.run(["git", "-C", tmp, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args], check=True, capture_output=True)

        def write(name, size):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("x" * size)

        def commit():
            git("add", "-A")
            git("commit", "-qm", "step")

        def expect(code, label):
            done = subprocess.run([sys.executable, str(TOOL), tmp], capture_output=True, text=True)
            if done.returncode != code:
                raise SystemExit(f"{label}: exit {done.returncode}, want {code}\n{done.stdout}{done.stderr}")
            return done.stderr

        git("init", "-q", "-b", "main")
        write("docs/notes.md", 100)
        write("docs/guide.md", 100)
        commit()
        expect(0, "main itself")
        git("switch", "-qc", "topic")
        write("docs/notes.md", 101)
        assert "docs/notes.md +1" in expect(1, "one more byte before the commit")
        commit()
        expect(1, "one more byte after the commit")
        write("docs/guide.md", 99)
        expect(0, "the same amount cut elsewhere")
        write("docs/説明.md", 10)
        assert "docs/説明.md +10 (新しいファイル)" in expect(1, "a new file")
        (root / "docs/説明.md").unlink()
        for name in ("README.md", "AGENTS.md", "docs/changes.md", "docs/tasks.md", "docs/adr/topic.md", "src/code.kizu"):
            write(name, 500)
        expect(0, "files that may grow")
        write("AGENTS.md", 16385)
        assert "16 KB" in expect(1, "AGENTS.md over its limit")
        write("AGENTS.md", 500)
        write("docs/notes.md", 500)
        commit()
        git("update-ref", "refs/remotes/origin/main", "HEAD")
        git("switch", "-q", "--detach")
        expect(0, "a submodule pinned to origin/main with an old local main")
        git("switch", "-q", "topic")
        git("switch", "-q", "main")
        git("merge", "-q", "topic")
        expect(0, "main after the merge")
    print("docs_growth: ok")


if __name__ == "__main__":
    main()
