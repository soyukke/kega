#!/usr/bin/env python3
"""Run many native builds of one tiny package at once with the kizu the tests use (KIZU) and check that every build that
succeeds and leaves its executable. kizu's native builds share their temporary directory and the build cache with
builds that start in the same millisecond (kizu-lang/kizu#2132): one links to another's output and returns 0 without
its own, or fails with std::fs::Error::NotFound. ./kega points KIZU at tools/kizu, which keeps them apart.

  python3 engine/tests/kizu_parallel.py [builds at once] [rounds]
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def main():
    kizu = find_kizu()
    width = int(sys.argv[1]) if len(sys.argv) > 1 else 16
    rounds = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    with tempfile.TemporaryDirectory(prefix="kega-kizu-parallel-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        (package / "src").mkdir(parents=True)
        (package / "src/main.kizu").write_text("fn main() -> void {\n    return;\n}\n")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        subprocess.run([kizu, "build", "--target", "native", "-o", str(work / "warm/probe"), str(package)], check=True, capture_output=True)
        lost = []
        failed = []
        for round_index in range(rounds):
            builds = []
            for index in range(width):
                exe = work / f"out-{round_index}-{index}" / "probe"
                command = [kizu, "build", "--target", "native", "-o", str(exe), str(package)]
                builds.append((exe, subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)))
            for exe, build in builds:
                output = build.communicate()[0]
                if build.returncode != 0:
                    failed.append(f"{exe}: exit {build.returncode}: {output.strip()[-300:]}")
                elif not exe.is_file():
                    lost.append(str(exe))
        total = width * rounds
        print(f"kizu-parallel: {total} builds, {width} at once: {len(failed)} failed, {len(lost)} succeeded without the executable ({kizu})")
        for line in failed + lost:
            print(f"  {line}")
        if failed or lost:
            sys.exit(1)


if __name__ == "__main__":
    main()
