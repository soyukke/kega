#!/usr/bin/env python3
"""でたらめな入力で落ちる回を探し、入力列を縮めて出す。

  python3 tools/shrink.py <headless> [回数]

ゲームの headless に次の命令があること (無ければ使えない):
  fuzz <種類> <回>        その回を流す。問題があれば broken の行を出す。落ちても良い
  fuzz <種類> <回> keys   その回の開始点と入力の列を 2 行で出す
  keys <種類> <開始点> <入力の列>  その入力の列を流す
種類は world と app。落ちるか broken の行が出たら「壊れた」とする。縮めるのは入力の列の 1 文字ずつで、順は変えない。
"""

import subprocess
import sys

KINDS = ("world", "app")


def fails(command):
    done = subprocess.run(command, capture_output=True, text=True)
    return done.returncode != 0 or "broken" in done.stdout.split("\n"), done


def shrink(headless, kind, setup, keys):
    def bad(candidate):
        return fails([headless, "keys", kind, setup, candidate])[0]

    low, high = 0, len(keys)
    while low + 1 < high:
        middle = (low + high) // 2
        if bad(keys[:middle]):
            high = middle
        else:
            low = middle
    keys = keys[:high]
    pieces = 2
    while len(keys) >= 2:
        size = max(1, len(keys) // pieces)
        for at in range(0, len(keys), size):
            candidate = keys[:at] + keys[at + size:]
            if candidate and bad(candidate):
                keys = candidate
                pieces = max(pieces - 1, 2)
                break
        else:
            if size == 1:
                break
            pieces = min(len(keys), pieces * 2)
    return keys


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    headless = sys.argv[1]
    runs = int(sys.argv[2]) if len(sys.argv) == 3 else 300
    found = 0
    for kind in KINDS:
        for run in range(runs):
            failed, done = fails([headless, "fuzz", kind, str(run)])
            if not failed:
                continue
            found += 1
            lines = subprocess.run([headless, "fuzz", kind, str(run), "keys"], capture_output=True, text=True, check=True).stdout.split("\n")
            setup, keys = lines[0], lines[1]
            if not fails([headless, "keys", kind, setup, keys])[0]:
                print(f"{kind} 回 {run}: 壊れたが keys では再現しない (入力の間か時間の違い)。終了コード {done.returncode}")
                continue
            small = shrink(headless, kind, setup, keys)
            _, last = fails([headless, "keys", kind, setup, small])
            why = " ".join(last.stdout.split("\n")[1:2]) or f"終了コード {last.returncode}"
            print(f"{kind} 回 {run}: {why}")
            print(f"  {headless} keys {kind} '{setup}' '{small}'")
            break
    print(f"shrink: {found} 件")
    return 1 if found else 0


sys.exit(main())
