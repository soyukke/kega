#!/usr/bin/env python3
"""Append a game's assets to its Windows exe so the exe runs on its own.

usage: pack.py <exe> <dir> <kind>...

Each <dir>/<kind> folder is packed under the key "<kind>/<relative path>" and removed.
Effect mp3s are skipped (XAudio2 plays wav); BGM (audio/bgm_*) mp3s are kept (Media Foundation decodes them).
Layout appended to the exe (little endian):
  file bytes ... | index | "KEGAPAK1" | index offset (u64)
  index = count (u32), then per file: key length (u32), key, offset (u64), size (u64)
The host reads the last 16 bytes of its own exe (engine/kizu/engine/win_assets.kizu).
"""

import os
import shutil
import struct
import sys

SKIP = {"audio": (".mp3",)}
KEEP = {"audio": ("bgm_",)}


def files(root, kind):
    base = os.path.join(root, kind)
    for folder, dirs, names in os.walk(base):
        dirs.sort()
        for name in sorted(names):
            if name.startswith(".") or (name.endswith(SKIP.get(kind, ())) and not name.startswith(KEEP.get(kind, ()))):
                continue
            path = os.path.join(folder, name)
            yield kind + "/" + os.path.relpath(path, base).replace(os.sep, "/"), path


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    exe, root, kinds = sys.argv[1], sys.argv[2], sys.argv[3:]
    entries = []
    with open(exe, "r+b") as out:
        out.seek(0, os.SEEK_END)
        for kind in kinds:
            if not os.path.isdir(os.path.join(root, kind)):
                continue
            for key, path in files(root, kind):
                with open(path, "rb") as f:
                    data = f.read()
                entries.append((key.encode(), out.tell(), len(data)))
                out.write(data)
        index = out.tell()
        out.write(struct.pack("<I", len(entries)))
        for key, offset, size in entries:
            out.write(struct.pack("<I", len(key)) + key + struct.pack("<QQ", offset, size))
        out.write(b"KEGAPAK1" + struct.pack("<Q", index))
    for kind in kinds:
        shutil.rmtree(os.path.join(root, kind), ignore_errors=True)
    print(f"pack: {len(entries)} files into {exe}", file=sys.stderr)


if __name__ == "__main__":
    main()
