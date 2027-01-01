#!/usr/bin/env python3
"""wasm (kizu の wasm32-browser) の shadow stack を、関数ごとの frame と export から最も深い呼び出しの経路で出す。

  python3 tools/wasm_stack.py <app.wat> [export...]   export ごとの最も深い経路と、frame の大きい関数を出す
  python3 tools/wasm_stack.py check <app.wat> <上限 KB> [export...]   最も深い経路が上限を超えたら経路つきで落とす

wat は `kizu build --target wasm32-browser --emit wat --opt -o <app.wat> <ゲーム>` で作る (--opt の時は呼んだ関数が呼ぶ側に
入って frame が足される)。frame は各関数が最初に取る `$__stack_pointer` の幅、経路は直の `call` だけをたどる
(関数の値を通した `call_indirect` と再帰はたどらない)。kizu の stack の上限は wat の `$__stack_alloc` が比べる数から読む。
export を渡さなければ全部の export を見る。
"""

import re
import sys
from functools import lru_cache

FUNC = re.compile(r"^  \(func \$(\S+)(?: \(export \"([^\"]+)\"\))?")
FRAME = re.compile(r"\(global\.set \$__stack_pointer \(i32\.(?:add|sub) \(local\.get \$__kizu_frame\) \(i32\.const (\d+)\)\)\)")
CALL = re.compile(r"\(call \$([^\s()]+)")
START = re.compile(r"\(global \$__stack_pointer \(mut i32\) \(i32\.const (\d+)\)\)")
LIMIT_UP = re.compile(r"\(if \(i32\.gt_u \(local\.get \$end\) \(i32\.const (\d+)\)\) \(then \(unreachable\)\)\)")
LIMIT_DOWN = re.compile(r"\(if \(i32\.gt_u \(local\.get \$size\) \(i32\.sub \(global\.get \$__stack_pointer\) \(i32\.const (\d+)\)\)\)")


def parse(path):
    frames, calls, exports = {}, {}, {}
    start = limit = floor = None
    current = None
    for line in open(path, encoding="utf-8"):
        found = FUNC.match(line)
        if found:
            current = found.group(1)
            frames.setdefault(current, 0)
            calls.setdefault(current, set())
            if found.group(2):
                exports[found.group(2)] = current
            continue
        if start is None and (found := START.search(line)):
            start = int(found.group(1))
        if current is None:
            continue
        if current == "__stack_alloc":
            if (found := LIMIT_UP.search(line)):
                limit = int(found.group(1))
            elif (found := LIMIT_DOWN.search(line)):
                floor = int(found.group(1))
        if (found := FRAME.search(line)) and frames[current] == 0:
            frames[current] = int(found.group(1))
        for callee in CALL.findall(line):
            calls[current].add(callee)
    if start is not None and limit is not None:
        room = limit - start
    elif start is not None and floor is not None:
        room = start - floor
    else:
        room = None
    return frames, calls, exports, room


def deepest(frames, calls):
    visiting = set()

    @lru_cache(maxsize=None)
    def walk(name):
        visiting.add(name)
        best = (0, ())
        for callee in sorted(calls.get(name, ())):
            if callee in visiting or callee not in frames:
                continue
            depth, path = walk(callee)
            if depth > best[0]:
                best = (depth, path)
        visiting.discard(name)
        return frames.get(name, 0) + best[0], (name,) + best[1]

    return walk


def kb(n):
    return f"{n / 1024:,.0f}KB"


def show_path(frames, path):
    return "\n".join(f"    {kb(frames[name]):>9}  {name}" for name in path)


def report(path, wanted):
    frames, calls, exports, room = parse(path)
    walk = deepest(frames, calls)
    names = wanted or sorted(exports)
    missing = [name for name in names if name not in exports]
    if missing:
        raise SystemExit(f"wasm_stack: export が無い: {', '.join(missing)}")
    results = sorted(((*walk(exports[name]), name) for name in names), reverse=True)
    return frames, room, results


def main(args):
    if args[:1] == ["check"]:
        if len(args) < 3:
            raise SystemExit(__doc__)
        frames, room, results = report(args[1], args[3:])
        limit = int(args[2]) * 1024
        depth, path, name = results[0]
        room_text = f" (kizu の上限 {kb(room)})" if room else ""
        fits = depth <= limit
        print(f"wasm stack: 最も深いのは {name} の {kb(depth)} / {kb(limit)}{room_text}")
        if not fits:
            print(show_path(frames, path))
            print("  大きな App や Frame を値で返さず、init_app / reset_frame でその場初期化する。browser.kizu は heap_zeroed + heap_box + mem::leak で借りて渡す (見本: games/hello/src/browser/browser.kizu)")
        return 0 if fits else 1
    if not args:
        raise SystemExit(__doc__)
    frames, room, results = report(args[0], args[1:])
    if room:
        print(f"kizu の stack の上限: {kb(room)}")
    for depth, path, name in results[:5]:
        print(f"{name}: {kb(depth)}")
        print(show_path(frames, path))
    print("frame の大きい関数:")
    for name, size in sorted(frames.items(), key=lambda item: -item[1])[:10]:
        print(f"    {kb(size):>9}  {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
