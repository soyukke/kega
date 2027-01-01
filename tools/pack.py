#!/usr/bin/env python3
"""Write a game's assets to a .pak beside its Windows exe.

usage: pack.py <output.pak> <dir> <kind>...

Each <dir>/<kind> folder is packed under the key "<kind>/<relative path>" and removed.
Effect mp3s are skipped (XAudio2 plays wav); BGM (audio/bgm_*) mp3s are kept (Media Foundation decodes them).
A .webp beside the .png of the same name is skipped (only the Web reads it).
Layout (little endian):
  file bytes ... | index | "KEGAPAK1" | index offset (u64)
  index = count (u32), then per file: key length (u32), key, offset (u64), size (u64)
The host reads the last 16 bytes of the .pak (engine/kizu/engine/win_assets.kizu).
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
            if name.endswith(".webp") and name[:-5] + ".png" in names:
                continue
            path = os.path.join(folder, name)
            yield kind + "/" + os.path.relpath(path, base).replace(os.sep, "/"), path


def main():
    if len(sys.argv) < 3 or not sys.argv[1].endswith(".pak"):
        sys.exit(__doc__)
    pak, root, kinds = sys.argv[1], sys.argv[2], sys.argv[3:]
    entries = []
    tmp = f"{pak}.tmp.{os.getpid()}"
    try:
        with open(tmp, "wb") as out:
            for kind in kinds:
                if not os.path.isdir(os.path.join(root, kind)):
                    continue
                for key, path in files(root, kind):
                    offset = out.tell()
                    with open(path, "rb") as f:
                        shutil.copyfileobj(f, out)
                    entries.append((key.encode(), offset, out.tell() - offset))
            index = out.tell()
            out.write(struct.pack("<I", len(entries)))
            for key, offset, size in entries:
                out.write(struct.pack("<I", len(key)) + key + struct.pack("<QQ", offset, size))
            out.write(b"KEGAPAK1" + struct.pack("<Q", index))
        os.replace(tmp, pak)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    for kind in kinds:
        shutil.rmtree(os.path.join(root, kind), ignore_errors=True)
    print(f"pack: {len(entries)} files into {pak}", file=sys.stderr)


if __name__ == "__main__":
    main()
