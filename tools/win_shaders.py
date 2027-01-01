#!/usr/bin/env python3
"""Precompile and verify kega's built-in D3D11 SM5.0 HLSL shaders (KGDXBC01).

Usage:
  win_shaders.py check [dxbc_path]
  win_shaders.py bake  [dxbc_path]   (compiles on Windows or via ssh KEGA_WIN_HOST)
  win_shaders.py bake-game  <game_dir> <out_dxbc> [--cache <dir>]
  win_shaders.py check-game <game_dir> <dxbc_path>
"""

import hashlib
import json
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
sys.path.insert(0, str(ROOT / "tools"))
import shaders as shaders_tool  # noqa: E402

WIN_GPU = ROOT / "engine" / "kizu" / "engine" / "win_gpu.kizu"
DEFAULT_DXBC = ROOT / "engine" / "shaders" / "win_sm50.dxbc"

MAGIC = b"KGDXBC01"
VERSION = 1
HEADER_SIZE = 56
ENTRY_SIZE = 24
FNV_OFFSET = 14695981039346656037
FNV_PRIME = 1099511628211

POST = 1
REFLECT = 2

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
    ("ov_shape_vertex", 0, 0),
    ("ov_quad_vertex", 0, 0),
    ("shape_fragment", 1, 0),
    ("sky_fragment", 1, 0),
    ("overlay_fragment", 1, 0),
    ("ov_shape_fragment", 1, 0),
    ("ov_quad_fragment", 1, 0),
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
    ("shape_fragment", 1, REFLECT),
    ("mesh_fragment", 1, REFLECT),
    ("glass_fragment", 1, REFLECT),
    ("leaf_fragment", 1, REFLECT),
    ("relief_fragment", 1, REFLECT),
    ("shape_fragment", 1, REFLECT + POST),
    ("mesh_fragment", 1, REFLECT + POST),
    ("glass_fragment", 1, REFLECT + POST),
    ("leaf_fragment", 1, REFLECT + POST),
    ("relief_fragment", 1, REFLECT + POST),
)

GAME_SURFACE_SHADERS = (
    ("mesh_fragment", 1, 0),
    ("leaf_fragment", 1, 0),
    ("relief_fragment", 1, 0),
    ("glass_fragment", 1, 0),
    ("mesh_fragment", 1, 1),
    ("leaf_fragment", 1, 1),
    ("relief_fragment", 1, 1),
    ("glass_fragment", 1, 1),
)

GAME_REFLECT_SHADERS = (
    ("mesh_fragment", 1, REFLECT),
    ("leaf_fragment", 1, REFLECT),
    ("relief_fragment", 1, REFLECT),
    ("glass_fragment", 1, REFLECT),
    ("mesh_fragment", 1, REFLECT + POST),
    ("leaf_fragment", 1, REFLECT + POST),
    ("relief_fragment", 1, REFLECT + POST),
    ("glass_fragment", 1, REFLECT + POST),
)

GAME_POST_SHADERS = (
    ("game_post", 1, 0),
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


def reflects(game):
    return any("reflect_image" in path.read_text(encoding="utf-8") for path in sorted((game / "src").rglob("*.kizu")))


def game_hlsl_and_spec(game_dir, win_gpu_path=WIN_GPU):
    game = Path(game_dir)
    if not (game / "shaders").is_dir():
        return None, ()
    blocks = shaders_tool.read_blocks(game)
    if not blocks["surface"] and not blocks["post"]:
        return None, ()
    source = Path(win_gpu_path).read_text(encoding="utf-8")
    source = shaders_tool.inject_blocks(source, blocks, "win")
    hlsl = shaders_tool.extract_win_hlsl(source)
    spec = ()
    if blocks["surface"]:
        spec += GAME_SURFACE_SHADERS
        if reflects(game):
            spec += GAME_REFLECT_SHADERS
    if blocks["post"]:
        spec += GAME_POST_SHADERS
    return hlsl, spec


def build_archive(source_bytes, blobs, shaders=SHADERS):
    if len(blobs) != len(shaders):
        raise ShaderError(f"シェーダー数が一致しない: {len(blobs)} != {len(shaders)}")
    sha = hashlib.sha256(source_bytes).digest()
    fnv = fnv1a_64(source_bytes)
    header = struct.pack("<8sII32sQ", MAGIC, VERSION, len(shaders), sha, fnv)
    assert len(header) == HEADER_SIZE
    offset = HEADER_SIZE + len(shaders) * ENTRY_SIZE
    table = bytearray()
    payload = bytearray()
    for (entry, stage, variant), blob in zip(shaders, blobs):
        if len(blob) < 32 or blob[:4] != b"DXBC":
            raise ShaderError(f"DXBC ヘッダ不正: {entry} (variant={variant})")
        ehash = fnv1a_64(entry.encode("ascii"))
        table.extend(struct.pack("<QBBHIII", ehash, stage, variant, 0, offset, len(blob), 0))
        payload.extend(blob)
        offset += len(blob)
    return header + bytes(table) + bytes(payload)


_UNSET = object()


def verify_archive_bytes(data, source_bytes=_UNSET, shaders=SHADERS):
    if source_bytes is _UNSET:
        source_bytes = extract_hlsl()
    if len(data) < HEADER_SIZE:
        raise ShaderError("dxbc アーカイブが小さすぎる")
    magic, ver, count, sha, fnv = struct.unpack_from("<8sII32sQ", data, 0)
    if magic != MAGIC:
        raise ShaderError(f"マジック不正: {magic!r}")
    if ver != VERSION:
        raise ShaderError(f"バージョン不正: {ver} != {VERSION}")
    if shaders is not None and count != len(shaders):
        raise ShaderError(f"エントリ数不正: {count} != {len(shaders)}")
    if count <= 0:
        raise ShaderError(f"エントリ数不正: {count}")
    if source_bytes is not None:
        want_sha = hashlib.sha256(source_bytes).digest()
        want_fnv = fnv1a_64(source_bytes)
        if sha != want_sha:
            raise ShaderError("dxbc が win_shader_source() と不一致。python3 tools/win_shaders.py bake で再生成する")
        if fnv != want_fnv:
            raise ShaderError("dxbc の FNV-1a ハッシュが不一致")
    table_end = HEADER_SIZE + count * ENTRY_SIZE
    if table_end > len(data):
        raise ShaderError("エントリ表がファイル末尾を超えている")
    found = set()
    for i in range(count):
        ehash, stage, variant, reserved, off, size, pad = struct.unpack_from("<QBBHIII", data, HEADER_SIZE + i * ENTRY_SIZE)
        if reserved != 0 or pad != 0:
            raise ShaderError(f"reserved != 0 at entry {i}")
        if off < table_end or size < 32 or off + size > len(data):
            raise ShaderError(f"エントリ {i} の範囲不正: off={off}, size={size}")
        if data[off:off + 4] != b"DXBC":
            raise ShaderError(f"エントリ {i} が DXBC ではない")
        found.add((ehash, stage, variant))
    if shaders is not None:
        for entry, stage, variant in shaders:
            key = (fnv1a_64(entry.encode("ascii")), stage, variant)
            if key not in found:
                raise ShaderError(f"エントリ欠落: {entry} (stage={stage}, variant={variant})")


def verify_archive_structure(data):
    verify_archive_bytes(data, source_bytes=None, shaders=None)


def check(dxbc_path=DEFAULT_DXBC):
    p = Path(dxbc_path)
    if not p.is_file():
        raise ShaderError(f"見つからない: {p}")
    verify_archive_bytes(p.read_bytes())


WIN_COMPILER_PY = r"""
import ctypes, json, sys
from concurrent.futures import ThreadPoolExecutor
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
options = json.loads((work / "spec.json").read_text(encoding="utf-8"))
D3DCOMPILE_OPTIMIZATION_LEVEL3 = 0x8000
D3DCOMPILE_WARNINGS_ARE_ERRORS = 0x40000
flags = D3DCOMPILE_OPTIMIZATION_LEVEL3
if options["warnings_as_errors"]:
    flags |= D3DCOMPILE_WARNINGS_ARE_ERRORS
defines = []
for variant in range(4):
    names = [name for bit, name in ((1, b"POST"), (2, b"REFLECT")) if variant & bit]
    defines.append((D3D_SHADER_MACRO * (len(names) + 1))(*(D3D_SHADER_MACRO(name, b"1") for name in names), D3D_SHADER_MACRO(None, None)))

def build(row):
    entry, stage, variant = row
    target = b"vs_5_0" if stage == 0 else b"ps_5_0"
    code = ctypes.c_void_p(0)
    errs = ctypes.c_void_p(0)
    defs = ctypes.byref(defines[variant]) if variant else None
    hr = d3d.D3DCompile(src, len(src), None, defs, None, entry.encode("ascii"), target, flags, 0, ctypes.byref(code), ctypes.byref(errs))
    if hr < 0 or not code.value:
        msg = blob_bytes(errs.value).decode("utf-8", errors="replace") if errs.value else f"hr=0x{hr & 0xFFFFFFFF:08x}"
        release_blob(code.value)
        return None, f"D3DCompile failed for {entry} (variant={variant}): {msg}"
    release_blob(errs.value)
    return blob_bytes(code.value), None

with ThreadPoolExecutor(4) as pool:
    built = list(pool.map(build, options["shaders"]))
failures = [failure for _, failure in built if failure]
if failures:
    raise SystemExit("\n".join(failures))
(work / "blobs.bin").write_bytes(b"".join(blob for blob, _ in built))
(work / "sizes.json").write_text(json.dumps([len(blob) for blob, _ in built]), encoding="utf-8")
"""


def _compile_blobs(source_bytes, shaders, *, warnings_as_errors=False):
    spec = {"shaders": shaders, "warnings_as_errors": warnings_as_errors}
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
        try:
            for fname, payload in (
                ("shader.hlsl", source_bytes),
                ("spec.json", json.dumps(spec).encode("utf-8")),
                ("compile.py", WIN_COMPILER_PY.encode("utf-8")),
            ):
                subprocess.run(
                    [
                        "ssh",
                        host,
                        "python -c \"import pathlib,sys,tempfile;"
                        "d=pathlib.Path(tempfile.gettempdir())/sys.argv[1];"
                        "d.mkdir(parents=True,exist_ok=True);"
                        "(d/sys.argv[2]).write_bytes(sys.stdin.buffer.read())\" "
                        f"{tag} {fname}",
                    ],
                    input=payload,
                    check=True,
                )
            subprocess.run(
                [
                    "ssh",
                    host,
                    "python -c \"import pathlib,runpy,sys,tempfile;"
                    "d=pathlib.Path(tempfile.gettempdir())/sys.argv[1];"
                    "sys.argv=[str(d/'compile.py'),str(d)];"
                    "runpy.run_path(str(d/'compile.py'),run_name='__main__')\" "
                    f"{tag}",
                ],
                check=True,
            )
            sizes_bytes = subprocess.run(
                [
                    "ssh",
                    host,
                    "python -c \"import pathlib,sys,tempfile;"
                    "d=pathlib.Path(tempfile.gettempdir())/sys.argv[1];"
                    "sys.stdout.buffer.write((d/sys.argv[2]).read_bytes())\" "
                    f"{tag} sizes.json",
                ],
                capture_output=True,
                check=True,
            ).stdout
            raw = subprocess.run(
                [
                    "ssh",
                    host,
                    "python -c \"import pathlib,sys,tempfile;"
                    "d=pathlib.Path(tempfile.gettempdir())/sys.argv[1];"
                    "sys.stdout.buffer.write((d/sys.argv[2]).read_bytes())\" "
                    f"{tag} blobs.bin",
                ],
                capture_output=True,
                check=True,
            ).stdout
            sizes = json.loads(sizes_bytes.decode("utf-8"))
        finally:
            subprocess.run(
                [
                    "ssh",
                    host,
                    "python -c \"import pathlib,shutil,sys,tempfile;"
                    "shutil.rmtree(pathlib.Path(tempfile.gettempdir())/sys.argv[1],ignore_errors=True)\" "
                    f"{tag}",
                ],
                check=False,
            )

    blobs = []
    pos = 0
    for sz in sizes:
        blobs.append(raw[pos:pos + sz])
        pos += sz
    if pos != len(raw):
        raise ShaderError("blobs.bin サイズ不一致")
    return blobs


def bake(dxbc_path=DEFAULT_DXBC):
    source_bytes = extract_hlsl()
    blobs = _compile_blobs(source_bytes, SHADERS, warnings_as_errors=True)
    archive = build_archive(source_bytes, blobs, shaders=SHADERS)
    verify_archive_bytes(archive, source_bytes=source_bytes, shaders=SHADERS)
    out_path = Path(dxbc_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(archive)
    print(f"win_shaders: baked {len(blobs)} shaders into {out_path} ({len(archive)} bytes)", file=sys.stderr)


def bake_game(game_dir, dxbc_path, cache_dir=None):
    out_path = Path(dxbc_path)
    if os.environ.get("KEGA_SKIP_GAME_DXBC") == "1":
        if out_path.exists():
            out_path.unlink()
        return
    source_bytes, shaders = game_hlsl_and_spec(game_dir)
    if not shaders:
        if out_path.exists():
            out_path.unlink()
        return
    key = hashlib.sha256(source_bytes + repr(shaders).encode("ascii")).hexdigest()[:24]
    cached_file = Path(cache_dir) / f"{key}.dxbc" if cache_dir else None
    if cached_file and cached_file.is_file():
        data = cached_file.read_bytes()
        try:
            verify_archive_bytes(data, source_bytes=source_bytes, shaders=shaders)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(data)
            print(f"win_shaders: reused cached {len(shaders)} game shaders ({len(data)} bytes)", file=sys.stderr)
            return
        except ShaderError:
            pass
    blobs = _compile_blobs(source_bytes, shaders)
    archive = build_archive(source_bytes, blobs, shaders=shaders)
    verify_archive_bytes(archive, source_bytes=source_bytes, shaders=shaders)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(archive)
    if cached_file:
        cached_file.parent.mkdir(parents=True, exist_ok=True)
        cached_file.write_bytes(archive)
    print(f"win_shaders: baked {len(blobs)} game shaders into {out_path} ({len(archive)} bytes)", file=sys.stderr)


def check_game(game_dir, dxbc_path):
    source_bytes, shaders = game_hlsl_and_spec(game_dir)
    if not shaders:
        return
    p = Path(dxbc_path)
    if not p.is_file():
        raise ShaderError(f"ゲームシェーダー DXBC が見つからない: {p}")
    verify_archive_bytes(p.read_bytes(), source_bytes=source_bytes, shaders=shaders)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    try:
        if cmd == "check":
            target = Path(sys.argv[2]) if len(sys.argv) >= 3 else DEFAULT_DXBC
            check(target)
        elif cmd == "bake":
            target = Path(sys.argv[2]) if len(sys.argv) >= 3 else DEFAULT_DXBC
            bake(target)
        elif cmd == "bake-game":
            if len(sys.argv) < 4:
                sys.exit(__doc__)
            cache = None
            rest = sys.argv[4:]
            i = 0
            while i < len(rest):
                if rest[i] == "--cache" and i + 1 < len(rest):
                    cache = rest[i + 1]
                    i += 2
                else:
                    raise ShaderError(f"不明な引数: {rest[i]}")
            bake_game(sys.argv[2], sys.argv[3], cache_dir=cache)
        elif cmd == "check-game":
            if len(sys.argv) < 4:
                sys.exit(__doc__)
            check_game(sys.argv[2], sys.argv[3])
        else:
            sys.exit(__doc__)
    except ShaderError as exc:
        print(f"win_shaders: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
