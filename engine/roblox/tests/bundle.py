"""engine/roblox のテストを luau CLI で回せる 1 つのファイルにする。

    python3 engine/roblox/tests/bundle.py <テスト.luau>   (結果は標準出力)

luau CLI の require は呼んだ側の global を渡さず、偽物の Roblox API を見せられないので、
テストの `local X = require("../src/X")` の行をモジュールの中身に置き換える (偽物は upvalue として見える)。
"""

import re
import sys
from pathlib import Path

test = Path(sys.argv[1])


def inline(match):
    name, module = match.group(1), match.group(2)
    source = (test.parent / ".." / "src" / f"{module}.luau").read_text().replace("export type", "type")
    return f"local {name} = (function()\n{source}\nend)()"


print(re.sub(r'local (\w+) = require\("\.\./src/(\w+)"\)', inline, test.read_text()))
