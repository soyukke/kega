#!/usr/bin/env python3
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import ci


def _git(cwd: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main() -> int:
    with mock.patch.dict(os.environ, {}, clear=True):
        assert ci.workers() == 4
    with mock.patch.dict(os.environ, {"KEGA_JOBS": "12"}, clear=True):
        assert ci.workers() == 4
    with mock.patch.dict(os.environ, {"SIM_WORKERS": "2"}, clear=True):
        assert ci.workers() == 2
    with mock.patch.dict(os.environ, {"KEGA_JOBS": "0"}, clear=True):
        assert ci.workers() == 1

    with tempfile.TemporaryDirectory(prefix="ci-runner-test-") as td, mock.patch.dict(os.environ, {"KEGA_JOBS": "2", "SIM_WORKERS": "4"}):
        repo = Path(td) / "repo"
        wt = Path(td) / "wt"
        repo.mkdir()
        _git(repo, "init")
        _git(repo, "config", "user.email", "test@example.com")
        _git(repo, "config", "user.name", "Test")

        (repo / "src").mkdir()
        (repo / "src" / "main.txt").write_text("v1\n", encoding="utf-8")
        (repo / "tools").mkdir()
        (repo / "tools" / "check_fast.py").write_text(
            "import os, pathlib\n"
            "assert os.environ['KEGA_JOBS'] == os.environ['SIM_WORKERS'] == '2'\n"
            "p = pathlib.Path('build/fast.count')\n"
            "p.parent.mkdir(parents=True, exist_ok=True)\n"
            "p.write_text(str(int(p.read_text()) + 1) if p.exists() else '1')\n",
            encoding="utf-8",
        )
        (repo / "tools" / "check_burn.py").write_text(
            "print('done')\n",
            encoding="utf-8",
        )
        (repo / "ci.toml").write_text(
            "[tiers]\n"
            "commit = 30\n"
            "sim = 60\n"
            "merge = 60\n"
            "exhaustive = 120\n"
            "\n"
            "[inputs]\n"
            "app = [\"src\"]\n"
            "\n"
            "[steps]\n"
            "fast = { tier = \"commit\", budget = 10, reads = [\"app\"], scripts = [\"tools/check_fast.py\"], command = [\"python3\", \"tools/check_fast.py\"] }\n"
            "sim-step = { tier = \"sim\", budget = 10, reads = [\"app\"], command = [\"python3\", \"-c\", \"print('sim')\"] }\n"
            "burn = { tier = \"exhaustive\", budget = 0.01, reads = [\"app\"], scripts = [\"tools/check_burn.py\"], command = [\"python3\", \"tools/check_burn.py\"] }\n",
            encoding="utf-8",
        )
        _git(repo, "add", "-A")
        _git(repo, "commit", "-m", "init")
        _git(repo, "worktree", "add", str(wt), "-b", "wt-branch")

        assert ci.run_ci(repo, "commit", [])
        assert (repo / "build" / "fast.count").read_text() == "1"

        assert ci.run_ci(repo, "commit", [])
        assert (repo / "build" / "fast.count").read_text() == "1"

        assert ci.run_ci(wt, "commit", [])
        assert not (wt / "build" / "fast.count").exists()

        (repo / "src" / "main.txt").write_text("v2\n", encoding="utf-8")
        assert ci.run_ci(repo, "commit", [])
        assert (repo / "build" / "fast.count").read_text() == "2"

        assert ci.run_ci(repo, "sim", [])

        with mock.patch.object(ci, "_spent", side_effect=[0.0, 0.1]):
            assert not ci.run_ci(repo, "exhaustive", ["burn"])

    print("ci_runner: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
