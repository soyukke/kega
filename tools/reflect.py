#!/usr/bin/env python3
"""360° の風景写真 (.hdr) を、Look の reflect_image が読む映り込みの絵 (PNG) にする。

  python3 tools/reflect.py <写真.hdr> <ゲーム>/web/images/<名前>.png [--width 1024] [--cap 16]

写真は正距円筒 (横が縦の 2 倍) の Radiance .hdr。いちばん明るい所 (太陽) を絵の真ん中へ回し、明るさの平均を既定の空にそろえる。
--width は絵の幅 (128・256・512・1024・2048)。大きいほど鏡に近い面がくっきり映り、PNG も大きくなる。
--cap は明るさの上限 (既定の空の明るさの平均が 0.55)。下げるほど写真の太陽が弱くなり、場面の日の光と二重に照り返さない。
Web 用の .webp を隣に置くなら、可逆で作る (cwebp -lossless)。色ではなく光の強さの符号なので、少しでも変わると明るさが崩れる。
計算は tools/reflect.kizu (kizu が要る。kugi があれば固定の版を使う)。絵の中身の決まりは docs/code-notes.md の「映り込みの絵」。
"""
import argparse
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIDTHS = [128, 256, 512, 1024, 2048]


def kizu():
    if os.environ.get("KIZU"):
        return [os.environ["KIZU"]]
    if shutil.which("kugi"):
        return ["kugi", "exec", "--manifest", str(ROOT / "kugi.toml"), "--", str(ROOT / "tools/kizu")]
    return [str(ROOT / "tools/kizu")]


def png(width, height, rows):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    head = struct.pack(">2I5B", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


def bake(source, out, width=1024, cap=16.0):
    with tempfile.TemporaryDirectory(prefix="kega-reflect-") as tmp:
        rows = Path(tmp) / "rows"
        command = [*kizu(), "run", "--opt", str(ROOT / "tools/reflect.kizu"), "--", str(source), str(rows), str(width), str(cap)]
        done = subprocess.run(command, capture_output=True, text=True)
        if done.returncode or not rows.is_file():
            raise SystemExit(f"{source}: {(done.stdout + done.stderr).strip()}")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(png(width, width * 3 // 4, rows.read_bytes()))
    return {key: float(value) for key, value in (line.split("=") for line in done.stdout.split())}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--width", type=int, choices=WIDTHS, default=1024)
    parser.add_argument("--cap", type=float, default=16.0)
    args = parser.parse_args()
    if not args.source.is_file():
        raise SystemExit(f"{args.source}: 写真が無い")
    if not 1 <= args.cap <= 64:
        raise SystemExit("--cap は 1 から 64")
    told = bake(args.source.resolve(), args.out.resolve(), args.width, args.cap)
    print(f"{args.out}: {args.width}x{args.width * 3 // 4}, {args.out.stat().st_size / 1024:.0f} KB")
    print(f"いちばん明るい所の高さ {told['elevation']:.1f} 度 (sun_elevation を合わせると、日の光と映り込みがそろう)")
    print(f"上限 {args.cap:g} で抑えた面積 {told['held']:.3f}%")


if __name__ == "__main__":
    sys.exit(main())
