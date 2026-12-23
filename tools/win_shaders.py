#!/usr/bin/env python3
"""Precompile and verify kega's built-in D3D11 SM5.0 HLSL shaders (KGDXBC01).

Usage:
  win_shaders.py check [dxbc_path]
  win_shaders.py bake  [dxbc_path]   (compiles on Windows or via ssh KEGA_WIN_HOST=mywin)
"""

import hashlib
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIN_GPU = ROOT / "engine" / "kizu" / "engine" / "win_gpu.kizu"
DEFAULT_DXBC = ROOT / "engine" / "shaders" / "win_sm50.dxbc"

MAGIC = b"KGDXBC01"
VERSION = 1
HEADER_SIZE = 56
ENTRY_SIZE = 24
FNV_OFFSET = 14695981039346656037
FNV_PRIME = 1099511628211

SHADERS = (
    ("shape_vertex", 0, 0),
    ("shadow_vertex", 0, 0),
    ("sky_vertex", 0, 0),
    ("mesh_vertex", 0, 0),
    ("mesh_shadow_vertex", 0, 0),
    ("aura_vertex", 0, 0),
    ("puff_vertex", 0, 0),
    ("water_vertex", 0, 0),
    ("shaft_vertex", 0, 0),
    ("shape_fragment", 1, 0),
    ("sky_fragment", 1, 0),
    ("overlay_fragment", 1, 0),
    ("pano_fragment", 1, 0),
    ("mesh_shadow_fragment", 1, 0),
    ("mesh_fragment", 1, 0),
    ("glass_fragment", 1, 0),
    ("leaf_fragment", 1, 0),
    ("relief_fragment", 1, 0),
    ("leaf_shadow_fragment", 1, 0),
    ("aura_fragment", 1, 0),
    ("puff_fragment", 1, 0),
    ("water_fragment", 1, 0),
    ("shaft_fragment", 1, 0),
    ("optics_fragment", 1, 0),
    ("dim_fragment", 1, 0),
    ("blur_fragment", 1, 0),
    ("chain_fragment", 1, 0),
    ("join_fragment", 1, 0),
    ("photo_fragment", 1, 0),
    ("game_post", 1, 0),
    ("game_motion", 1, 0),
    ("shape_fragment", 1, 1),
    ("sky_fragment", 1, 1),
    ("mesh_fragment", 1, 1),
    ("glass_fragment", 1, 1),
    ("leaf_fragment", 1, 1),
    ("relief_fragment", 1, 1),
    ("aura_fragment", 1, 1),
    ("puff_fragment", 1, 1),
    ("water_fragment", 1, 1),
    ("join_fragment", 1, 1),
    ("compat_filter_fragment", 1, 1),
    ("compat_down_fragment", 1, 1),
    ("compat_up_fragment", 1, 1),
)


class ShaderError(Exception):
    pass


def fnv1a_64(data):
    h = FNV_OFFSET
    for b in data:
        h = ((h ^ b) * FNV_PRIME) & 0xFFFFFFFFFFFFFFFF
    return h


def extract_hlsl(win_gpu_path=WIN_GPU):
    text = Path(win_gpu_path).read_text(encoding="utf-8")
    m = re.search(r"fn win_shader_source\(\) -> \[\]u8 \{\s*return\n(.*?)\n\s*;\s*\}", text, re.S)
    if not m:
        raise ShaderError(f"win_shader_source() が見つからない: {win_gpu_path}")
    lines = []
    for raw in m.group(1).splitlines():
        stripped = raw.lstrip()
        if not stripped.startswith(r"\\"):
            raise ShaderError(f"想定外の行: {raw!r}")
        lines.append(stripped[2:])
    return "\n".join(lines).encode("utf-8")


def build_archive(source_bytes, blobs):
    if len(blobs) != len(SHADERS):
        raise ShaderError(f"シェーダー数が一致しない: {len(blobs)} != {len(SHADERS)}")
    sha = hashlib.sha256(source_bytes).digest()
    fnv = fnv1a_64(source_bytes)
    header = struct.pack("<8sII32sQ", MAGIC, VERSION, len(SHADERS), sha, fnv)
    assert len(header) == HEADER_SIZE
    offset = HEADER_SIZE + len(SHADERS) * ENTRY_SIZE
    table = bytearray()
    payload = bytearray()
    for (entry, stage, post), blob in zip(SHADERS, blobs):
        if len(blob) < 32 or blob[:4] != b"DXBC":
            raise ShaderError(f"DXBC ヘッダ不正: {entry} (post={post})")
        ehash = fnv1a_64(entry.encode("ascii"))
        table.extend(struct.pack("<QBBHIII", ehash, stage, post, 0, offset, len(blob), 0))
        payload.extend(blob)
        offset += len(blob)
    return header + bytes(table) + bytes(payload)


def verify_archive_bytes(data, source_bytes=None):
    if source_bytes is None:
        source_bytes = extract_hlsl()
    if len(data) < HEADER_SIZE:
        raise ShaderError("win_sm50.dxbc が小さすぎる")
    magic, ver, count, sha, fnv = struct.unpack_from("<8sII32sQ", data, 0)
    if magic != MAGIC:
        raise ShaderError(f"マジック不正: {magic!r}")
    if ver != VERSION:
        raise ShaderError(f"バージョン不正: {ver} != {VERSION}")
    if count != len(SHADERS):
        raise ShaderError(f"エントリ数不正: {count} != {len(SHADERS)}")
    want_sha = hashlib.sha256(source_bytes).digest()
    want_fnv = fnv1a_64(source_bytes)
    if sha != want_sha:
        raise ShaderError("win_sm50.dxbc が win_shader_source() と不一致。python3 tools/win_shaders.py bake で再生成する")
    if fnv != want_fnv:
        raise ShaderError("win_sm50.dxbc の FNV-1a ハッシュが不一致")
    table_end = HEADER_SIZE + count * ENTRY_SIZE
    if table_end > len(data):
        raise ShaderError("エントリ表がファイル末尾を超えている")
    found = set()
    for i in range(count):
        ehash, stage, post, reserved, off, size, pad = struct.unpack_from("<QBBHIII", data, HEADER_SIZE + i * ENTRY_SIZE)
        if reserved != 0 or pad != 0:
            raise ShaderError(f"reserved != 0 at entry {i}")
        if off < table_end or size < 32 or off + size > len(data):
            raise ShaderError(f"エントリ {i} の範囲不正: off={off}, size={size}")
        if data[off:off + 4] != b"DXBC":
            raise ShaderError(f"エントリ {i} が DXBC ではない")
        found.add((ehash, stage, post))
    for entry, stage, post in SHADERS:
        key = (fnv1a_64(entry.encode("ascii")), stage, post)
        if key not in found:
            raise ShaderError(f"エントリ欠落: {entry} (stage={stage}, post={post})")


def check(dxbc_path=DEFAULT_DXBC):
    p = Path(dxbc_path)
    if not p.is_file():
        raise ShaderError(f"見つからない: {p}")
    verify_archive_bytes(p.read_bytes())


WIN_COMPILER_PY = r"""
import ctypes, json, sys
from pathlib import Path

d3d = ctypes.WinDLL("d3dcompiler_47.dll")

class D3D_SHADER_MACRO(ctypes.Structure):
    _fields_ = [("Name", ctypes.c_char_p), ("Definition", ctypes.c_char_p)]

d3d.D3DCompile.argtypes = [
    ctypes.c_void_p, ctypes.c_size_t, ctypes.c_char_p,
    ctypes.c_void_p, ctypes.c_void_p,
    ctypes.c_char_p, ctypes.c_char_p,
    ctypes.c_uint32, ctypes.c_uint32,
    ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_void_p),
]
d3d.D3DCompile.restype = ctypes.c_int32

def blob_bytes(ptr):
    vtbl = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
    get_ptr = ctypes.WINFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p)(vtbl[3])
    get_size = ctypes.WINFUNCTYPE(ctypes.c_size_t, ctypes.c_void_p)(vtbl[4])
    release = ctypes.WINFUNCTYPE(ctypes.c_uint32, ctypes.c_void_p)(vtbl[2])
    buf = get_ptr(ptr)
    sz = get_size(ptr)
    out = ctypes.string_at(buf, sz)
    release(ptr)
    return out

def release_blob(ptr):
    if ptr:
        vtbl = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p)))[0]
        ctypes.WINFUNCTYPE(ctypes.c_uint32, ctypes.c_void_p)(vtbl[2])(ptr)

work = Path(sys.argv[1])
src = (work / "shader.hlsl").read_bytes()
spec = json.loads((work / "spec.json").read_text(encoding="utf-8"))
post_defs = (D3D_SHADER_MACRO * 2)(D3D_SHADER_MACRO(b"POST", b"1"), D3D_SHADER_MACRO(None, None))

out = bytearray()
sizes = []
for entry, stage, post in spec:
    target = b"vs_5_0" if stage == 0 else b"ps_5_0"
    code = ctypes.c_void_p(0)
    errs = ctypes.c_void_p(0)
    defs = ctypes.byref(post_defs) if post else None
    hr = d3d.D3DCompile(src, len(src), None, defs, None, entry.encode("ascii"), target, 32768, 0, ctypes.byref(code), ctypes.byref(errs))
    if hr < 0 or not code.value:
        msg = blob_bytes(errs.value).decode("utf-8", errors="replace") if errs.value else f"hr=0x{hr & 0xFFFFFFFF:08x}"
        release_blob(code.value)
        raise SystemExit(f"D3DCompile failed for {entry} (post={post}): {msg}")
    release_blob(errs.value)
    blob = blob_bytes(code.value)
    sizes.append(len(blob))
    out.extend(blob)

(work / "blobs.bin").write_bytes(bytes(out))
(work / "sizes.json").write_text(json.dumps(sizes), encoding="utf-8")
"""


def bake(dxbc_path=DEFAULT_DXBC):
    source_bytes = extract_hlsl()
    spec = [[e, s, p] for e, s, p in SHADERS]
    import json

    if sys.platform == "win32":
        with tempfile.TemporaryDirectory(prefix="kega_dxbc_") as td:
            work = Path(td)
            (work / "shader.hlsl").write_bytes(source_bytes)
            (work / "spec.json").write_text(json.dumps(spec), encoding="utf-8")
            (work / "compile.py").write_text(WIN_COMPILER_PY, encoding="utf-8")
            subprocess.run([sys.executable, str(work / "compile.py"), str(work)], check=True)
            sizes = json.loads((work / "sizes.json").read_text(encoding="utf-8"))
            raw = (work / "blobs.bin").read_bytes()
    else:
        host = os.environ.get("KEGA_WIN_HOST", "mywin")
        tag = f"kega_dxbc_{uuid.uuid4().hex[:12]}"
        remote_dir = f"%TEMP%\\{tag}"
        with tempfile.TemporaryDirectory(prefix="kega_dxbc_") as td:
            work = Path(td)
            (work / "shader.hlsl").write_bytes(source_bytes)
            (work / "spec.json").write_text(json.dumps(spec), encoding="utf-8")
            (work / "compile.py").write_text(WIN_COMPILER_PY, encoding="utf-8")
            resolved = subprocess.run(
                ["ssh", host, f"mkdir \"{remote_dir}\" && echo {remote_dir}"],
                check=True,
                capture_output=True,
                text=True,
            ).stdout.strip().splitlines()[-1].strip()
            try:
                scp_dir = resolved.replace("\\", "/")
                subprocess.run(
                    ["scp", "-q", str(work / "shader.hlsl"), str(work / "spec.json"), str(work / "compile.py"), f"{host}:{scp_dir}/"],
                    check=True,
                )
                subprocess.run(
                    ["ssh", host, f"python \"{resolved}\\compile.py\" \"{resolved}\""],
                    check=True,
                )
                subprocess.run(
                    ["scp", "-q", f"{host}:{scp_dir}/blobs.bin", f"{host}:{scp_dir}/sizes.json", str(work)],
                    check=True,
                )
                sizes = json.loads((work / "sizes.json").read_text(encoding="utf-8"))
                raw = (work / "blobs.bin").read_bytes()
            finally:
                subprocess.run(["ssh", host, f"rmdir /s /q \"{resolved}\""], check=False)

    blobs = []
    pos = 0
    for sz in sizes:
        blobs.append(raw[pos:pos + sz])
        pos += sz
    if pos != len(raw):
        raise ShaderError("blobs.bin サイズ不一致")
    archive = build_archive(source_bytes, blobs)
    verify_archive_bytes(archive, source_bytes=source_bytes)
    out_path = Path(dxbc_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(archive)
    print(f"win_shaders: baked {len(blobs)} shaders into {out_path} ({len(archive)} bytes)", file=sys.stderr)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    target = Path(sys.argv[2]) if len(sys.argv) >= 3 else DEFAULT_DXBC
    try:
        if cmd == "check":
            check(target)
        elif cmd == "bake":
            bake(target)
        else:
            sys.exit(__doc__)
    except ShaderError as exc:
        print(f"win_shaders: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
