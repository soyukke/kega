#!/usr/bin/env python3
"""Verify Mac (.app Info.plist + .icns) and Windows (PE icon resource + KEGAPAK1) app icon bundling."""

import binascii
import json
import os
import plistlib
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import icon  # noqa: E402
import win_pe  # noqa: E402


def make_rgba_png(size):
    buf = bytearray(size * size * 4)
    margin = max(1, size // 8)
    for y in range(size):
        for x in range(size):
            i = (y * size + x) * 4
            if margin <= x < size - margin and margin <= y < size - margin:
                buf[i] = 220
                buf[i + 1] = 80
                buf[i + 2] = 40
                buf[i + 3] = 255
    return icon.encode_png(size, size, bytes(buf))


def make_rgb_png(size):
    def chunk(ctype, cdata):
        return struct.pack(">I", len(cdata)) + ctype + cdata + struct.pack(">I", binascii.crc32(ctype + cdata) & 0xFFFFFFFF)

    rows = b"".join(b"\x00" + bytes((30, 140, 210)) * size for _ in range(size))
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return icon.PNG_SIG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def make_indexed_png(size):
    def chunk(ctype, cdata):
        return struct.pack(">I", len(cdata)) + ctype + cdata + struct.pack(">I", binascii.crc32(ctype + cdata) & 0xFFFFFFFF)

    plte = bytes((0, 0, 0, 20, 180, 90))
    trns = bytes((0, 255))
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            rows.append(1 if 1 <= x < size - 1 and 1 <= y < size - 1 else 0)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 3, 0, 0, 0)
    return (
        icon.PNG_SIG
        + chunk(b"IHDR", ihdr)
        + chunk(b"PLTE", plte)
        + chunk(b"tRNS", trns)
        + chunk(b"IDAT", zlib.compress(bytes(rows)))
        + chunk(b"IEND", b"")
    )


def make_custom_ico():
    sizes = (16, 32)
    blobs = []
    for s in sizes:
        rgba = bytearray(s * s * 4)
        for p in range(s * s):
            rgba[p * 4:p * 4 + 4] = bytes((10, 200, 120, 255))
        blobs.append((s, icon.encode_ico_dib(s, bytes(rgba))))
    offset = 6 + 16 * len(blobs)
    entries = bytearray()
    body = bytearray()
    for s, blob in blobs:
        entries.extend(struct.pack("<BBBBHHII", s, s, 0, 0, 1, 32, len(blob), offset))
        body.extend(blob)
        offset += len(blob)
    return struct.pack("<HHH", 0, 1, len(blobs)) + bytes(entries) + bytes(body)


def make_custom_icns():
    png32 = make_rgba_png(32)
    chunk = b"icp5" + struct.pack(">I", 8 + len(png32)) + png32
    return b"icns" + struct.pack(">I", 8 + len(chunk)) + chunk


def read_kegapak(pak_path):
    data = pak_path.read_bytes()
    assert len(data) >= 20, "pak too small for KEGAPAK1"
    magic = data[-16:-8]
    assert magic == b"KEGAPAK1", f"missing KEGAPAK1 magic: {magic!r}"
    index_offset = struct.unpack("<Q", data[-8:])[0]
    assert index_offset <= len(data) - 20, f"bad index offset: {index_offset}"
    index = data[index_offset:len(data) - 16]
    count = struct.unpack_from("<I", index, 0)[0]
    pos = 4
    files = {}
    first_offset = None
    for _ in range(count):
        klen = struct.unpack_from("<I", index, pos)[0]
        pos += 4
        key = index[pos:pos + klen].decode("utf-8")
        pos += klen
        offset, size = struct.unpack_from("<QQ", index, pos)
        pos += 16
        assert offset + size <= index_offset, f"entry {key} overflows index"
        if first_offset is None or offset < first_offset:
            first_offset = offset
        files[key] = data[offset:offset + size]
    assert pos == len(index), "trailing bytes in KEGAPAK1 index"
    return files, first_offset


def pe_sections_end(exe_path):
    data = Path(exe_path).read_bytes()
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    num_sections = struct.unpack_from("<H", data, pe_off + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe_off + 20)[0]
    sec_off = pe_off + 24 + opt_size
    end = 0
    for i in range(num_sections):
        rsize, rptr = struct.unpack_from("<II", data, sec_off + i * 40 + 16)
        end = max(end, rptr + rsize)
    return end


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    candidates = sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"))
    return str(candidates[-1]) if candidates else None


def find_llvm_mingw():
    env = os.environ.get("KIZU_MINGW_ROOT") or os.environ.get("LLVM_MINGW")
    if env and (Path(env) / "bin/x86_64-w64-mingw32-windres").is_file():
        return env
    candidates = sorted(p for p in (ROOT / "build/toolchain").glob("llvm-mingw-*") if p.is_dir())
    if candidates and (candidates[-1] / "bin/x86_64-w64-mingw32-ld").is_file():
        return str(candidates[-1])
    found = shutil.which("x86_64-w64-mingw32-ld")
    return str(Path(found).absolute().parents[1]) if found else None


def test_unit(tmp):
    # PNG decoders (RGBA, RGB, indexed with tRNS)
    for label, png_bytes, expect_alpha_corner in [
        ("rgba", make_rgba_png(32), 0),
        ("rgb", make_rgb_png(32), 255),
        ("indexed", make_indexed_png(32), 0),
    ]:
        w, h, rgba = icon.decode_png(png_bytes)
        assert (w, h) == (32, 32), f"{label}: bad size {w}x{h}"
        assert rgba[3] == expect_alpha_corner, f"{label}: corner alpha {rgba[3]} != {expect_alpha_corner}"
        center = ((16 * 32) + 16) * 4
        assert rgba[center + 3] == 255, f"{label}: center alpha {rgba[center + 3]}"

    # Generation via both native (macOS sips/iconutil) and pure-Python fallback
    src_png = tmp / "sample.png"
    src_png.write_bytes(make_rgba_png(64))
    for mode, use_native in [("native", True), ("pure", False)]:
        out_icns = tmp / f"out_{mode}.icns"
        icon.png_to_icns(src_png, out_icns, use_native=use_native)
        chunks = icon.validate_icns(out_icns.read_bytes())
        assert len(chunks) >= 5, f"icns ({mode}) too few chunks: {chunks}"

        out_ico = tmp / f"out_{mode}.ico"
        icon.png_to_ico(src_png, out_ico, use_native=use_native)
        entries = icon.validate_ico(out_ico.read_bytes())
        sizes = [e[0] for e in entries]
        assert sizes == list(icon.ICO_SIZES), f"ico ({mode}) sizes mismatch: {sizes}"
        assert entries[-1][4] == "png", f"ico ({mode}) 256 entry should be PNG"
        assert all(e[4] == "dib" for e in entries[:-1]), f"ico ({mode}) <256 entries should be DIB"

    # Precedence & missing behavior
    empty_game = tmp / "empty_game"
    (empty_game / "web").mkdir(parents=True)
    assert not icon.prepare_mac(empty_game, tmp / "none.icns")
    assert not (tmp / "none.icns").exists()
    assert not icon.prepare_win(empty_game, tmp / "none_win")
    assert not (tmp / "none_win").exists()

    # Override precedence: icon.icns / icon.ico win over icon.png
    override_game = tmp / "override_game"
    (override_game / "web").mkdir(parents=True)
    (override_game / "web/icon.png").write_bytes(make_rgba_png(64))
    custom_icns = make_custom_icns()
    (override_game / "web/icon.icns").write_bytes(custom_icns)
    out_override_icns = tmp / "override.icns"
    assert icon.prepare_mac(override_game, out_override_icns)
    assert out_override_icns.read_bytes() == custom_icns

    # Reject invalid & non-square inputs
    bad_png = tmp / "rect.png"
    bad_png.write_bytes(icon.encode_png(32, 16, bytes(32 * 16 * 4)))
    for fn, arg in [
        (icon.validate_square_png, bad_png),
        (icon.validate_icns, b"not-icns"),
        (icon.validate_ico, b"not-ico"),
    ]:
        try:
            fn(arg)
        except icon.IconError:
            pass
        else:
            raise AssertionError(f"{fn.__name__} should reject invalid input")

    print("icon_test: unit ok")


def create_probe_game(base, pkg):
    game = base / pkg
    (game / "src").mkdir(parents=True)
    (game / "web/images").mkdir(parents=True)
    (game / "web/texts").mkdir(parents=True)
    os.symlink((ROOT / "engine/kizu").resolve(), game / "engine_kizu")
    (game / "kizu.toml").write_text(
        f'[package]\nname = "{pkg}"\nversion = "0.1.0"\n\n[modules]\npaths = ["src", "engine_kizu"]\n',
        encoding="utf-8",
    )
    (game / "kega.json").write_text(
        json.dumps({
            "title": "Icon Probe",
            "company": "Probe Co.",
            "copyright": "Copyright (c) Probe Co.",
            "stack_mb": 16,
            "port": 8799,
            "luau_roots": [],
            "tests": [],
            "targets": ["mac", "win"],
        }),
        encoding="utf-8",
    )
    (game / "src/main.kizu").write_text(
        f"import {pkg}::engine;\n"
        "import std;\n"
        "\n"
        "fn no_text(id: i64) -> []u8 {\n"
        '    return "";\n'
        "}\n"
        "\n"
        "pub fn main() -> void {\n"
        "    comptime if std::target::is_windows() {\n"
        "        if std::process::arg_count() == 999 {\n"
        '            let _ = engine::open_win("Icon Probe", no_text);\n'
        "        }\n"
        "    }\n"
        "    return;\n"
        "}\n",
        encoding="utf-8",
    )
    sample_png = make_rgba_png(16)
    sample_txt = b"title=Icon Probe\n"
    (game / "web/images/sample.png").write_bytes(sample_png)
    (game / "web/texts/en.txt").write_bytes(sample_txt)
    dxbc_bytes = (ROOT / "engine/shaders/win_sm50.dxbc").read_bytes()
    return game, {"images/sample.png": sample_png, "texts/en.txt": sample_txt, "shaders/win_sm50.dxbc": dxbc_bytes}


def run_kega(kizu, *args, env_extra=None):
    env = {**os.environ, "KIZU": kizu}
    if env_extra:
        env.update(env_extra)
    done = subprocess.run([str(ROOT / "kega"), *args], cwd=ROOT, env=env, capture_output=True, text=True)
    if done.returncode != 0:
        raise AssertionError(f"kega {' '.join(args)} failed:\n{done.stdout}\n{done.stderr}")
    return done


def verify_mac_app(app_path, expect_icon_bytes=None, expect_icon=False):
    plist_path = app_path / "Contents/Info.plist"
    plist = plistlib.loads(plist_path.read_bytes())
    icns_path = app_path / "Contents/Resources/icon.icns"
    if expect_icon:
        assert plist.get("CFBundleIconFile") == "icon", f"missing CFBundleIconFile: {plist}"
        assert icns_path.is_file(), "missing Contents/Resources/icon.icns"
        data = icns_path.read_bytes()
        icon.validate_icns(data)
        if expect_icon_bytes is not None:
            assert data == expect_icon_bytes, "icon.icns does not match web/icon.icns override"
    else:
        assert "CFBundleIconFile" not in plist, f"unexpected CFBundleIconFile: {plist}"
        assert not icns_path.exists(), "unexpected Contents/Resources/icon.icns"
    signed = subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app_path)], capture_output=True, text=True)
    assert signed.returncode == 0, f"codesign verify failed:\n{signed.stdout}\n{signed.stderr}"


def verify_win_exe(win_dir, pkg, expected_assets, expect_sizes=None, mingw=None, allow_custom_icon_sizes=False):
    exe = win_dir / f"{pkg}.exe"
    cli = win_dir.parent / f"{pkg}-win-cli.exe"
    assert exe.is_file(), f"missing {exe}"
    assert cli.is_file(), f"missing {cli}"
    assert not (win_dir / ".pe-gui").exists(), ".pe-gui temp directory was not cleaned up"
    assert not (win_dir / ".pe-cli").exists(), ".pe-cli temp directory was not cleaned up"
    pe = win_pe.check_pe(exe, cli_exe=cli, require_pak=True, allow_custom_icon_sizes=allow_custom_icon_sizes)
    ver_blob = [v for k, v in pe["resources"].items() if len(k) >= 2 and k[0] == 16 and k[1] == 1][0]
    assert "Probe Co.".encode("utf-16-le") in ver_blob, "RT_VERSION missing company metadata"
    assert "Copyright (c) Probe Co.".encode("utf-16-le") in ver_blob, "RT_VERSION missing copyright metadata"
    entries, _ = icon.parse_pe_icons(exe)
    got_sizes = [e[0] for e in entries]
    assert got_sizes == list(expect_sizes), f"PE icon sizes {got_sizes} != {list(expect_sizes)}"
    if mingw:
        readobj = Path(mingw) / "bin/llvm-readobj"
        if readobj.is_file():
            out = subprocess.run(
                [str(readobj), "--coff-resources", "--coff-imports", "--coff-exports", str(exe)],
                capture_output=True,
                text=True,
                check=True,
            ).stdout
            assert "Type: GROUP_ICON (ID 14)" in out, "llvm-readobj missing GROUP_ICON"
            assert "Type: ICON (ID 3)" in out, "llvm-readobj missing ICON"
            assert "Type: VERSIONINFO (ID 16)" in out, "llvm-readobj missing VERSIONINFO"
            assert "Type: MANIFEST (ID 24)" in out, "llvm-readobj missing MANIFEST"
            assert "NvOptimusEnablement" in out, "llvm-readobj missing NvOptimusEnablement"
            assert "AmdPowerXpressRequestHighPerformance" in out, "llvm-readobj missing AmdPowerXpressRequestHighPerformance"
            assert "LoadImageW" in out, "win_window.kizu missing LoadImageW import"
            assert "GetSystemMetrics" in out, "win_window.kizu missing GetSystemMetrics import"
            assert "SendMessageW" in out, "win_window.kizu missing SendMessageW import"
    assert exe.stat().st_size == pe_sections_end(exe), "unexpected data appended to the PE"
    packed, first_offset = read_kegapak(exe.with_suffix(".pak"))
    assert packed == expected_assets, f"KEGAPAK1 contents mismatch: {set(packed)} != {set(expected_assets)}"
    assert first_offset == 0, f"unexpected KEGAPAK1 data offset: {first_offset}"


def main():
    require_win = "--require-win" in sys.argv
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        test_unit(tmp)
        kizu = find_kizu()
        if not kizu:
            raise AssertionError("kizu が見つからない (KIZU を設定)")
        pkg = f"icon_probe_{os.getpid()}"
        app_path = ROOT / "build" / f"{pkg}.app"
        win_dir = ROOT / "build" / f"{pkg}-win"
        mingw = find_llvm_mingw()
        if require_win and not mingw:
            raise AssertionError("llvm-mingw が見つからない (LLVM_MINGW を設定)")
        try:
            game, expected_assets = create_probe_game(tmp, pkg)

            # 1. No icon files: Mac untouched, Windows GUI build fails loudly (no silent default_icon fallback)
            if sys.platform == "darwin":
                run_kega(kizu, "build", str(game), "mac")
                verify_mac_app(app_path, expect_icon=False)
            if mingw:
                env = os.environ.copy()
                env["KIZU"] = kizu
                env["LLVM_MINGW"] = mingw
                res = subprocess.run([str(ROOT / "kega"), "build", str(game), "win"], cwd=ROOT, env=env, capture_output=True, text=True)
                assert res.returncode != 0, "expected win build without icon to fail"
                assert "アプリアイコンが無い" in res.stderr, f"unexpected error without icon: {res.stderr}"

            # 1b. Template default_icon.png builds, but --require-custom-icon rejects it
            if mingw:
                shutil.copy(ROOT / "engine/assets/default_icon.png", game / "web/icon.png")
                run_kega(kizu, "build", str(game), "win", env_extra={"LLVM_MINGW": mingw})
                verify_win_exe(win_dir, pkg, expected_assets, expect_sizes=icon.ICO_SIZES, mingw=mingw)
                try:
                    win_pe.check_pe(win_dir / f"{pkg}.exe", require_pak=True, require_custom_icon=True)
                    raise AssertionError("expected --require-custom-icon to reject default_icon.png")
                except win_pe.PeError as exc:
                    assert "既定アイコンのまま" in str(exc), f"unexpected PeError: {exc}"

            # 2. Single web/icon.png -> Mac .icns + Info.plist, Win PE icons + KEGAPAK1 (passes --require-custom-icon)
            (game / "web/icon.png").write_bytes(make_rgba_png(256))
            if sys.platform == "darwin":
                run_kega(kizu, "build", str(game), "mac")
                verify_mac_app(app_path, expect_icon=True)
            if mingw:
                run_kega(kizu, "build", str(game), "win", env_extra={"LLVM_MINGW": mingw})
                verify_win_exe(win_dir, pkg, expected_assets, expect_sizes=icon.ICO_SIZES, mingw=mingw)
                win_pe.check_pe(win_dir / f"{pkg}.exe", require_pak=True, require_custom_icon=True)

            # 3. Explicit web/icon.icns & web/icon.ico overrides take precedence over web/icon.png
            custom_icns = make_custom_icns()
            custom_ico = make_custom_ico()
            (game / "web/icon.icns").write_bytes(custom_icns)
            (game / "web/icon.ico").write_bytes(custom_ico)
            if sys.platform == "darwin":
                run_kega(kizu, "build", str(game), "mac")
                verify_mac_app(app_path, expect_icon_bytes=custom_icns, expect_icon=True)
            if mingw:
                run_kega(kizu, "build", str(game), "win", env_extra={"LLVM_MINGW": mingw})
                verify_win_exe(win_dir, pkg, expected_assets, expect_sizes=(16, 32), mingw=mingw, allow_custom_icon_sizes=True)
            else:
                print("icon_test: llvm-mingw が無いので win build の検査を飛ばす")
            print("icon_test: e2e ok")
        finally:
            shutil.rmtree(app_path, ignore_errors=True)
            shutil.rmtree(win_dir, ignore_errors=True)
            (ROOT / "build" / f"{pkg}-win-cli.exe").unlink(missing_ok=True)


if __name__ == "__main__":
    main()
