#!/usr/bin/env python3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import parallel_lint


def main() -> int:
    bad_cases = [
        "import os\nn = os.cpu_count()\n",
        "import os\nn = os.process_cpu_count()\n",
        "from os import cpu_count\nn = cpu_count()\n",
        "import multiprocessing as mp\nn = mp.cpu_count()\n",
        "from concurrent.futures import ThreadPoolExecutor\nThreadPoolExecutor()\n",
        "from concurrent.futures import ThreadPoolExecutor\nThreadPoolExecutor(max_workers=None)\n",
        "from concurrent.futures import ThreadPoolExecutor\nThreadPoolExecutor(max_workers=8)\n",
        "from concurrent.futures import ProcessPoolExecutor\nProcessPoolExecutor(6)\n",
        "from multiprocessing import Pool\nPool(10)\n",
        "from multiprocessing import Pool\nPool(processes=5)\n",
        "from multiprocessing import Pool\nPool()\n",
    ]
    for src in bad_cases:
        findings = parallel_lint.check_source(src, max_workers=4)
        assert findings, f"expected violation for:\n{src}"

    good_cases = [
        "from concurrent.futures import ThreadPoolExecutor\nThreadPoolExecutor(max_workers=4)\n",
        "from concurrent.futures import ProcessPoolExecutor\nProcessPoolExecutor(2)\n",
        "from multiprocessing import Pool\nPool(processes=workers())\n",
        "from concurrent.futures import ThreadPoolExecutor\nThreadPoolExecutor(max_workers=workers())\n",
        "x = 1 + 2\n",
    ]
    for src in good_cases:
        findings = parallel_lint.check_source(src, max_workers=4)
        assert not findings, f"unexpected violation {findings} for:\n{src}"

    print("parallel_lint: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
