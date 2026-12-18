#!/usr/bin/env python3
"""Neutral micro-benchmark and pixel-parity test for 2D image/image_polygon blitting,
multi-part non-adjacent mesh instancing, view target pooling, and per-camera frustum culling."""

import binascii
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import uuid
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def make_png(width, height):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data))
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            dx = (x - width / 2.0) / (width / 2.0)
            dy = (y - height / 2.0) / (height / 2.0)
            dist = (dx * dx + dy * dy) ** 0.5
            a = max(0, min(255, int((1.05 - dist) * 510)))
            r = (x * 2 + (y // 8) * 17) % 256
            g = (y * 2 + (x // 8) * 19) % 256
            b = (220 - x + y) % 256
            row.extend((r, g, b, a))
        rows.append(bytes(row))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">2I5B", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"".join(rows)))
        + chunk(b"IEND", b"")
    )


def make_multipart_mesh(parts_count=5):
    verts = []
    indices = []
    parts = []
    faces = [
        ((0.5, -0.5, -0.5), (0.5, 0.5, -0.5), (0.5, 0.5, 0.5), (0.5, -0.5, 0.5), (1, 0, 0)),
        ((-0.5, -0.5, 0.5), (-0.5, 0.5, 0.5), (-0.5, 0.5, -0.5), (-0.5, -0.5, -0.5), (-1, 0, 0)),
        ((-0.5, 0.5, -0.5), (-0.5, 0.5, 0.5), (0.5, 0.5, 0.5), (0.5, 0.5, -0.5), (0, 1, 0)),
        ((-0.5, -0.5, 0.5), (-0.5, -0.5, -0.5), (0.5, -0.5, -0.5), (0.5, -0.5, 0.5), (0, -1, 0)),
        ((-0.5, -0.5, 0.5), (0.5, -0.5, 0.5), (0.5, 0.5, 0.5), (-0.5, 0.5, 0.5), (0, 0, 1)),
        ((0.5, -0.5, -0.5), (-0.5, -0.5, -0.5), (-0.5, 0.5, -0.5), (0.5, 0.5, -0.5), (0, 0, -1)),
    ]
    colors = [
        (0.9, 0.4, 0.3),
        (0.3, 0.7, 0.9),
        (0.8, 0.8, 0.3),
        (0.4, 0.8, 0.4),
        (0.7, 0.4, 0.8),
    ]
    for p in range(parts_count):
        start = len(indices)
        y_off = p * 0.22
        sx = 0.36 - p * 0.03
        sy = 0.20
        sz = 0.36 - p * 0.03
        for p0, p1, p2, p3, n in faces:
            base = len(verts)
            for pt in (p0, p1, p2, p3):
                verts.append((pt[0] * sx, pt[1] * sy + y_off, pt[2] * sz, float(n[0]), float(n[1]), float(n[2]), 0.0, 0.0))
            indices.extend((base, base + 1, base + 2, base, base + 2, base + 3))
        count = len(indices) - start
        c = colors[p % len(colors)]
        parts.append((start, count, 0, 0, c[0], c[1], c[2], 1.0, 0.0, 0.0, 0.0, 0.1, 0.45, 0.0))
    header = struct.pack("<6I", 1213418827, 1, parts_count, 0, len(verts), len(indices))
    part_bytes = bytearray()
    for start, count, pic, flags, r, g, b, a, er, eg, eb, met, rough, cut in parts:
        vals = [int(round(v * 1_000_000)) for v in (r, g, b, a, er, eg, eb, met, rough, cut)]
        part_bytes.extend(struct.pack("<4I10i2I", start, count, pic, flags, *vals, 0, 0))
    vert_bytes = b"".join(struct.pack("<8f", *v) for v in verts)
    idx_bytes = struct.pack(f"<{len(indices)}I", *indices)
    return header + bytes(part_bytes) + vert_bytes + idx_bytes


def populate_assets(base):
    (base / "images").mkdir(parents=True, exist_ok=True)
    (base / "meshes").mkdir(parents=True, exist_ok=True)
    (base / "images/sprite.png").write_bytes(make_png(128, 128))
    mesh_bytes = make_multipart_mesh(5)
    (base / "meshes/multi_a.mesh").write_bytes(mesh_bytes)
    (base / "meshes/multi_b.mesh").write_bytes(mesh_bytes)


def reserve_probe_stack(exe):
    data = bytearray(exe.read_bytes())
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    optional = pe + 24
    assert data[pe:pe + 4] == b"PE\0\0" and struct.unpack_from("<H", data, optional)[0] == 0x20B
    stack_reserve = optional + 72
    prior_bytes = struct.unpack_from("<Q", data, stack_reserve)[0]
    struct.pack_into("<Q", data, stack_reserve, max(prior_bytes, 32 * 1024 * 1024))
    exe.write_bytes(data)


def compare_raw(a_path, b_path, label, max_tol=2):
    a = a_path.read_bytes()
    b = b_path.read_bytes()
    assert len(a) == len(b) == 1280 * 720 * 4
    diffs = [abs(x - y) for x, y in zip(a, b)]
    bad = sum(1 for d in diffs if d > max_tol)
    max_d = max(diffs)
    mean_d = sum(diffs) / len(diffs)
    print(f"parity [{label}]: bad(>{max_tol})={bad}, max_diff={max_d}, mean_diff={mean_d:.4f}")
    assert bad < 25, (label, bad, max_d)


def check_shadow_caster(off_path, on_path, label):
    a = off_path.read_bytes()
    b = on_path.read_bytes()
    assert len(a) == len(b) == 1280 * 720 * 4
    darker = 0
    for i in range(0, len(a), 4):
        if (a[i] + a[i + 1] + a[i + 2]) - (b[i] + b[i + 1] + b[i + 2]) > 40:
            darker += 1
    print(f"shadow-caster [{label}]: shadowed_pixels={darker}")
    assert darker > 2000, (label, darker)


def check_view_pool(a_path, idle_path, reopen_path, label):
    def center_rgb(path):
        buf = path.read_bytes()
        idx = (360 * 1280 + 640) * 4
        return (buf[idx + 2], buf[idx + 1], buf[idx])
    ra, ga, ba = center_rgb(a_path)
    ri, gi, bi = center_rgb(idle_path)
    rr, gr, br = center_rgb(reopen_path)
    print(f"view-pool [{label}]: a=({ra},{ga},{ba}) idle=({ri},{gi},{bi}) reopen=({rr},{gr},{br})")
    assert ra > ba + 50, (label, "phase a should show red box", (ra, ga, ba))
    assert gi > ri + 50 and gi > bi + 50, (label, "idle phase should show green backdrop (no stale view)", (ri, gi, bi))
    assert br > rr + 50, (label, "reopen phase should show blue box", (rr, gr, br))


def main():
    kizu = find_kizu()
    keep_dir = None
    if "--keep" in sys.argv:
        keep_dir = Path(sys.argv[sys.argv.index("--keep") + 1]).resolve()
        keep_dir.mkdir(parents=True, exist_ok=True)
    ref_dir = None
    if "--compare" in sys.argv:
        ref_dir = Path(sys.argv[sys.argv.index("--compare") + 1]).resolve()

    with tempfile.TemporaryDirectory(prefix="kega-render-opt-") as tmp:
        work = Path(tmp).resolve()
        package = work / "pkg"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "probe.kizu", package / "src/engine/probe.kizu")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')

        if sys.platform == "darwin" and "--windows-only" not in sys.argv:
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
            populate_assets(work / "probe-assets")
            mac_dir = work / "mac"
            mac_dir.mkdir()
            res = subprocess.run([str(exe), str(mac_dir) + os.sep], check=True, capture_output=True, text=True)
            print("=== Mac ===")
            print(res.stdout.strip())
            compare_raw(mac_dir / "meshes_interleaved.raw", mac_dir / "meshes_batched.raw", "mac interleaved vs batched", 0)
            check_shadow_caster(mac_dir / "shadow_off.raw", mac_dir / "shadow_on.raw", "mac")
            check_view_pool(mac_dir / "pool_a.raw", mac_dir / "pool_idle.raw", mac_dir / "pool_reopen.raw", "mac")
            if keep_dir:
                for p in mac_dir.glob("*.raw"):
                    shutil.copy(p, keep_dir / f"mac_{p.name}")
            if ref_dir:
                for name in ("meshes_interleaved.raw", "cull.raw"):
                    if (ref_dir / f"mac_{name}").exists():
                        compare_raw(mac_dir / name, ref_dir / f"mac_{name}", f"mac vs ref {name}", 0)

        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next(
                (str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()),
                "",
            )
            if not mingw:
                cand = sorted(Path.home().glob(".local/opt/llvm-mingw-*"))
                if cand:
                    mingw = str(cand[-1])
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_dir = work / "win-pkg"
            populate_assets(win_dir)
            exe = win_dir / "bench.exe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            reserve_probe_stack(exe)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            remote = f"kega-render-opt-{uuid.uuid4().hex[:8]}"
            mode = "hardware" if "--warp" not in sys.argv else "warp"
            try:
                subprocess.run(["scp", "-q", "-r", str(win_dir), f"{host}:{remote}"], check=True)
                res = subprocess.run(["ssh", host, f"{remote}\\bench.exe {remote}\\ {mode}"], check=True, capture_output=True, text=True)
                print(f"=== Windows ({mode}) ===")
                print(res.stdout.strip())
                out = work / "win-out"
                out.mkdir()
                for name in ("images.raw", "poly.raw", "meshes_interleaved.raw", "meshes_batched.raw", "cull.raw", "shadow_off.raw", "shadow_on.raw", "pool_a.raw", "pool_idle.raw", "pool_reopen.raw"):
                    subprocess.run(["scp", "-q", f"{host}:{remote}/{name}", str(out / name)], check=True)
            finally:
                subprocess.run(["ssh", host, f"rmdir /s /q {remote} 2>nul & exit 0"], check=False)
            compare_raw(out / "meshes_interleaved.raw", out / "meshes_batched.raw", "win interleaved vs batched", 0)
            check_shadow_caster(out / "shadow_off.raw", out / "shadow_on.raw", "windows")
            check_view_pool(out / "pool_a.raw", out / "pool_idle.raw", out / "pool_reopen.raw", "windows")
            if keep_dir:
                for p in out.glob("*.raw"):
                    shutil.copy(p, keep_dir / f"win_{p.name}")
            if ref_dir:
                for name, tol in (("meshes_interleaved.raw", 0), ("cull.raw", 0), ("images.raw", 8), ("poly.raw", 8)):
                    if (ref_dir / f"win_{name}").exists():
                        a = (out / name).read_bytes()
                        b = (ref_dir / f"win_{name}").read_bytes()
                        diffs = [abs(x - y) for x, y in zip(a, b)]
                        mean_d = sum(diffs) / len(diffs)
                        max_d = max(diffs)
                        gt_tol = sum(1 for d in diffs if d > tol)
                        print(f"vs-ref [win {name}]: mean_diff={mean_d:.4f}, max_diff={max_d}, >{tol}={gt_tol}")


if __name__ == "__main__":
    main()
