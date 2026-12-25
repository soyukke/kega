#!/usr/bin/env python3
"""Mac の実行ファイルの main thread の stack (LC_MAIN の stacksize) を、Windows と同じ kega.json の stack_mb (16 MB から) にする。

  python3 tools/mac_stack.py <ゲームの dir> <実行ファイル>

中身が変わって署名が無効になるので、署名の前に呼ぶ。0 (書かない時) は OS の既定の 8 MB で、大きな App は起動の時に落ちる。
"""

import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import win_pe  # noqa: E402

MAGIC_64 = 0xFEEDFACF
HEADER_BYTES = 32
LC_MAIN = 0x80000028
STACK_FIELD = 16


class MachError(Exception):
    pass


def stack_offset(data, name):
    if len(data) < HEADER_BYTES or struct.unpack_from("<I", data)[0] != MAGIC_64:
        raise MachError(f"{name}: 64 bit の Mach-O ではない")
    count, size = struct.unpack_from("<II", data, 16)
    at = HEADER_BYTES
    end = min(HEADER_BYTES + size, len(data))
    for _ in range(count):
        if at + 8 > end:
            break
        command, length = struct.unpack_from("<II", data, at)
        if length < 8 or at + length > end:
            break
        if command == LC_MAIN and length >= STACK_FIELD + 8:
            return at + STACK_FIELD
        at += length
    raise MachError(f"{name}: LC_MAIN が無い")


def read_stack(path):
    data = Path(path).read_bytes()
    return struct.unpack_from("<Q", data, stack_offset(data, path))[0]


def write_stack(path, stack_bytes):
    at = stack_offset(Path(path).read_bytes(), path)
    with open(path, "r+b") as f:
        f.seek(at)
        f.write(struct.pack("<Q", stack_bytes))


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        write_stack(sys.argv[2], win_pe.read_game_meta(sys.argv[1])["stack_bytes"])
    except (MachError, OSError) as error:
        print(f"mac_stack: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
