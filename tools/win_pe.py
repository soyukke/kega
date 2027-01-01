#!/usr/bin/env python3
"""Windows PE resource, GPU DATA export, linker overlay, and PE verification gate.

Usage:
  win_pe.py prepare <game_dir> <work_dir> [--subsystem windows|console]
  win_pe.py check <gui_exe> [--cli <cli_exe>] [--require-pak] [--allow-custom-icon-sizes] [--require-custom-icon]
"""

import array
import fnmatch
import hashlib
import json
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import icon  # noqa: E402
import win_shaders  # noqa: E402

DEFAULT_STACK_MB = 32
REQUIRED_DLL_CHARS = 0x0160  # HIGH_ENTROPY_VA | DYNAMIC_BASE | NX_COMPAT
REQUIRED_GPU_EXPORTS = (
    "NvOptimusEnablement",
    "AmdPowerXpressRequestHighPerformance",
)
FORBIDDEN_IMPORTS = (
    "mfplat.dll",
    "mfreadwrite.dll",
    "mf.dll",
    "evr.dll",
    "d3dcompiler_*.dll",
    "vcruntime140*.dll",
    "msvcp140*.dll",
    "d3dx*.dll",
)

MANIFEST_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/PM</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
"""


class PeError(Exception):
    pass


def read_game_meta(game_dir):
    game = Path(game_dir)
    toml_text = (game / "kizu.toml").read_text(encoding="utf-8")
    name_m = re.search(r'(?m)^\s*name\s*=\s*"([^"]+)"', toml_text)
    ver_m = re.search(r'(?m)^\s*version\s*=\s*"([^"]+)"', toml_text)
    name = name_m.group(1) if name_m else game.name
    version = ver_m.group(1) if ver_m else "0.1.0"
    cfg_path = game / "kega.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.is_file() else {}
    title = str(cfg.get("title") or name)
    company = str(cfg.get("company") or "")
    copyright_text = str(cfg.get("copyright") or "")
    stack_mb = int(cfg.get("stack_mb") or DEFAULT_STACK_MB)
    if stack_mb < DEFAULT_STACK_MB:
        stack_mb = DEFAULT_STACK_MB
    return {
        "name": name,
        "version": version,
        "title": title,
        "company": company,
        "copyright": copyright_text,
        "stack_bytes": stack_mb * 1024 * 1024,
    }


def parse_version_tuple(version_str):
    nums = [int(p) for p in re.findall(r"\d+", version_str)[:4]]
    while len(nums) < 4:
        nums.append(0)
    return tuple(min(65535, max(0, n)) for n in nums)


def rc_escape_utf16(text):
    out = []
    for ch in text:
        code = ord(ch)
        if ch == '"':
            out.append('""')
        elif ch == "\\":
            out.append("\\\\")
        elif 0x20 <= code <= 0x7E:
            out.append(ch)
        else:
            raw = ch.encode("utf-16-le")
            for i in range(0, len(raw), 2):
                unit = struct.unpack_from("<H", raw, i)[0]
                out.append(f"\\x{unit:04x}")
    return "".join(out)


def find_win_icon(game_dir, allow_default=False):
    game = Path(game_dir)
    candidates = [
        game / "assets" / "icon.ico",
        game / "web" / "icon.ico",
        game / "web" / "icon.png",
    ]
    if allow_default:
        candidates.append(ROOT / "engine" / "assets" / "default_icon.png")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    if allow_default:
        raise PeError("default_icon.png が見つからない")
    raise PeError(f"{game}: アプリアイコンが無い (web/icon.png か web/icon.ico を用意する)")


def build_gpu_exports_coff():
    rdata = struct.pack("<II", 1, 1)
    drectve = (
        b" /EXPORT:NvOptimusEnablement,DATA"
        b" /EXPORT:AmdPowerXpressRequestHighPerformance,DATA "
    )
    rdata_off = 20 + 2 * 40
    drectve_off = rdata_off + len(rdata)
    sym_off = drectve_off + len(drectve)

    header = struct.pack("<HHIIIHH", 0x8664, 2, 0, sym_off, 2, 0, 0)
    sec_rdata = struct.pack(
        "<8sIIIIIIHHI",
        b".rdata\x00\x00",
        0,
        0,
        len(rdata),
        rdata_off,
        0,
        0,
        0,
        0,
        0x40300040,
    )
    sec_drectve = struct.pack(
        "<8sIIIIIIHHI",
        b".drectve",
        0,
        0,
        len(drectve),
        drectve_off,
        0,
        0,
        0,
        0,
        0x00100A00,
    )
    s0 = b"NvOptimusEnablement\x00"
    s1 = b"AmdPowerXpressRequestHighPerformance\x00"
    strtab = struct.pack("<I", 4 + len(s0) + len(s1)) + s0 + s1
    sym0 = struct.pack("<IIIhhBB", 0, 4, 0, 1, 0, 2, 0)
    sym1 = struct.pack("<IIIhhBB", 0, 4 + len(s0), 4, 1, 0, 2, 0)
    return header + sec_rdata + sec_drectve + rdata + drectve + sym0 + sym1 + strtab


def build_rc_text(meta):
    v = parse_version_tuple(meta["version"])
    ver_csv = f"{v[0]},{v[1]},{v[2]},{v[3]}"
    ver_dot = f"{v[0]}.{v[1]}.{v[2]}.{v[3]}"
    exe_name = f"{meta['name']}.exe"
    fields = [
        ("CompanyName", meta["company"]),
        ("FileDescription", meta["title"]),
        ("FileVersion", ver_dot),
        ("InternalName", meta["name"]),
        ("LegalCopyright", meta["copyright"]),
        ("OriginalFilename", exe_name),
        ("ProductName", meta["title"]),
        ("ProductVersion", ver_dot),
    ]
    lines = [
        "LANGUAGE 0, 0",
        '1 24 "app.manifest"',
        '1 ICON "icon.ico"',
        "1 VERSIONINFO",
        f"FILEVERSION {ver_csv}",
        f"PRODUCTVERSION {ver_csv}",
        "FILEFLAGSMASK 0x3fL",
        "FILEFLAGS 0x0L",
        "FILEOS 0x40004L",
        "FILETYPE 0x1L",
        "FILESUBTYPE 0x0L",
        "BEGIN",
        '  BLOCK "StringFileInfo"',
        "  BEGIN",
        '    BLOCK "040904B0"',
        "    BEGIN",
    ]
    for key, val in fields:
        lines.append(f'      VALUE "{key}", L"{rc_escape_utf16(val)}"')
    lines.extend([
        "    END",
        "  END",
        '  BLOCK "VarFileInfo"',
        "  BEGIN",
        '    VALUE "Translation", 0x0409, 1200',
        "  END",
        "END",
        "",
    ])
    return "\n".join(lines)


def prepare(game_dir, work_dir, subsystem="windows"):
    if subsystem not in ("windows", "console"):
        raise PeError(f"不正な subsystem: {subsystem}")
    root = icon.mingw_root()
    work = Path(work_dir).resolve()
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    try:
        meta = read_game_meta(game_dir)
        ico_src = find_win_icon(game_dir, allow_default=(subsystem == "console"))
        ico_path = work / "icon.ico"
        if ico_src.suffix == ".ico":
            data = ico_src.read_bytes()
            icon.validate_ico(data)
            ico_path.write_bytes(data)
        else:
            icon.png_to_ico(ico_src, ico_path)

        (work / "app.manifest").write_text(MANIFEST_XML, encoding="utf-8")
        rc_path = work / "app.rc"
        rc_path.write_text(build_rc_text(meta), encoding="utf-8")

        windres = root / "bin" / "x86_64-w64-mingw32-windres"
        if not windres.is_file():
            raise PeError(f"{windres.name} が見つからない (LLVM_MINGW を確認)")
        res_obj = work / "resources.res.o"
        done = subprocess.run(
            [
                str(windres),
                "--input-format=rc",
                "--output-format=coff",
                "--codepage=65001",
                "-I",
                str(work),
                "-i",
                str(rc_path),
                "-o",
                str(res_obj),
            ],
            cwd=work,
            capture_output=True,
            text=True,
        )
        if done.returncode != 0:
            raise PeError(f"windres に失敗: {(done.stdout + done.stderr).strip()}")

        gpu_obj = work / "gpu_exports.o"
        gpu_obj.write_bytes(build_gpu_exports_coff())

        real_linker = root / "bin" / "lld-link"
        link_cmd = [str(real_linker)]
        if not real_linker.is_file():
            real_linker = root / "bin" / "ld.lld"
            link_cmd = [str(real_linker), "-flavor", "link"]
        if not real_linker.is_file():
            raise PeError("llvm-mingw の lld-link / ld.lld が見つからない")

        h = hashlib.sha256()
        h.update(os.fsencode(root) + b"\0")
        h.update(f"{subsystem}:{meta['stack_bytes']}".encode() + b"\0")
        h.update(res_obj.read_bytes() + b"\0")
        h.update(gpu_obj.read_bytes())
        overlay = work / h.hexdigest()
        bin_dir = overlay / "bin"
        bin_dir.mkdir(parents=True)
        for name in ("lib", "x86_64-w64-mingw32"):
            (overlay / name).symlink_to(root / name, target_is_directory=True)

        extra_flags = [
            f"/subsystem:{subsystem}",
            f"/stack:{meta['stack_bytes']}",
            "/release",
            "/Brepro",
            "/dynamicbase",
            "/nxcompat",
            "/highentropyva",
            str(res_obj),
            str(gpu_obj),
        ]
        wrapper = bin_dir / "lld-link"
        wrapper.write_text(
            "#!/bin/sh\n"
            'for a in "$@"; do\n'
            '  case "$a" in\n'
            "    /subsystem:*|-subsystem:*|/SUBSYSTEM:*|/stack:*|-stack:*|/STACK:*|/timestamp:*|-timestamp:*|/TIMESTAMP:*) ;;\n"
            '    *) set -- "$@" "$a" ;;\n'
            "  esac\n"
            "  shift\n"
            "done\n"
            f'exec {shlex.join(link_cmd)} "$@" {shlex.join(extra_flags)}\n',
            encoding="utf-8",
        )
        wrapper.chmod(0o755)
        return overlay
    except Exception:
        shutil.rmtree(work, ignore_errors=True)
        raise


def compute_pe_checksum(data, checksum_offset):
    n = len(data)
    padded = data + (b"\x00" if n & 1 else b"")
    words = array.array("H")
    words.frombytes(padded)
    if sys.byteorder != "little":
        words.byteswap()
    idx = checksum_offset // 2
    words[idx] = 0
    words[idx + 1] = 0
    total = sum(words)
    while total >> 16:
        total = (total & 0xFFFF) + (total >> 16)
    return (total + n) & 0xFFFFFFFF


def parse_pe(exe_path):
    data = Path(exe_path).read_bytes()
    if len(data) < 0x40 or data[:2] != b"MZ":
        raise PeError(f"{exe_path}: PE (MZ) 形式ではない")
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    if pe_off + 24 > len(data) or data[pe_off:pe_off + 4] != b"PE\x00\x00":
        raise PeError(f"{exe_path}: PE シグネチャ不正")
    machine, num_sections = struct.unpack_from("<HH", data, pe_off + 4)
    opt_size = struct.unpack_from("<H", data, pe_off + 20)[0]
    opt_off = pe_off + 24
    magic = struct.unpack_from("<H", data, opt_off)[0]
    if magic != 0x020B:
        raise PeError(f"{exe_path}: PE32+ ではない (0x{magic:04x})")
    checksum_offset = opt_off + 64
    checksum = struct.unpack_from("<I", data, checksum_offset)[0]
    subsystem, dll_chars = struct.unpack_from("<HH", data, opt_off + 68)
    stack_reserve = struct.unpack_from("<Q", data, opt_off + 72)[0]
    num_rvas = struct.unpack_from("<I", data, opt_off + 108)[0]
    dd_off = opt_off + 112
    data_dirs = []
    for i in range(min(num_rvas, 16)):
        rva, size = struct.unpack_from("<II", data, dd_off + i * 8)
        data_dirs.append((rva, size))

    sec_off = opt_off + opt_size
    sections = []
    sections_end = 0
    for i in range(num_sections):
        base = sec_off + i * 40
        sec_name = data[base:base + 8].rstrip(b"\x00").decode("ascii", errors="replace")
        vsize, va, rsize, rptr = struct.unpack_from("<IIII", data, base + 8)
        chars = struct.unpack_from("<I", data, base + 36)[0]
        sections.append((sec_name, va, max(vsize, rsize), rptr, rsize, chars))
        if rsize > 0:
            sections_end = max(sections_end, rptr + rsize)

    def rva_to_info(rva):
        for sec_name, va, span, rptr, rsize, chars in sections:
            if va <= rva < va + span:
                off = rptr + (rva - va)
                return off, sec_name, chars
        return None, None, 0

    def rva_to_off(rva):
        off, _, _ = rva_to_info(rva)
        return off

    def read_cstr(off):
        end = data.index(0, off)
        return data[off:end].decode("ascii", errors="replace")

    imports = []
    if len(data_dirs) > 1 and data_dirs[1][0] and data_dirs[1][1]:
        imp_off = rva_to_off(data_dirs[1][0])
        if imp_off is not None:
            pos = imp_off
            while pos + 20 <= len(data):
                orig_thunk, ts, fwd, name_rva, first_thunk = struct.unpack_from("<IIIII", data, pos)
                if orig_thunk == 0 and ts == 0 and fwd == 0 and name_rva == 0 and first_thunk == 0:
                    break
                name_off = rva_to_off(name_rva)
                if name_off is not None:
                    imports.append(read_cstr(name_off))
                pos += 20

    exports = {}
    if len(data_dirs) > 0 and data_dirs[0][0] and data_dirs[0][1]:
        exp_rva, exp_size = data_dirs[0]
        exp_off = rva_to_off(exp_rva)
        if exp_off is not None:
            _, _, _, _, _, _, num_funcs, num_names, funcs_rva, names_rva, ords_rva = struct.unpack_from(
                "<IIIIHHIIIII", data, exp_off
            )
            funcs_off = rva_to_off(funcs_rva)
            names_off = rva_to_off(names_rva)
            ords_off = rva_to_off(ords_rva)
            if funcs_off is not None and names_off is not None and ords_off is not None:
                for i in range(num_names):
                    name_rva = struct.unpack_from("<I", data, names_off + i * 4)[0]
                    ord_idx = struct.unpack_from("<H", data, ords_off + i * 2)[0]
                    sym_rva = struct.unpack_from("<I", data, funcs_off + ord_idx * 4)[0]
                    name_off = rva_to_off(name_rva)
                    if name_off is None:
                        continue
                    sym_name = read_cstr(name_off)
                    forwarded = exp_rva <= sym_rva < exp_rva + exp_size
                    sym_off, sec_name, sec_chars = rva_to_info(sym_rva)
                    exports[sym_name] = {
                        "rva": sym_rva,
                        "forwarded": forwarded,
                        "offset": sym_off,
                        "section": sec_name,
                        "chars": sec_chars,
                    }

    resources = {}
    if len(data_dirs) > 2 and data_dirs[2][0] and data_dirs[2][1]:
        res_root_off = rva_to_off(data_dirs[2][0])
        if res_root_off is not None:
            def walk_dir(dir_off, path_ids):
                named_n, id_n = struct.unpack_from("<HH", data, dir_off + 12)
                for i in range(named_n + id_n):
                    eid, child = struct.unpack_from("<II", data, dir_off + 16 + i * 8)
                    key = path_ids + (eid,)
                    if child & 0x80000000:
                        walk_dir(res_root_off + (child & 0x7FFFFFFF), key)
                    else:
                        entry_off = res_root_off + child
                        data_rva, data_size = struct.unpack_from("<II", data, entry_off)
                        raw_off = rva_to_off(data_rva)
                        if raw_off is not None:
                            resources[key] = data[raw_off:raw_off + data_size]
            walk_dir(res_root_off, ())

    return {
        "data": data,
        "machine": machine,
        "checksum_offset": checksum_offset,
        "checksum": checksum,
        "subsystem": subsystem,
        "dll_chars": dll_chars,
        "stack_reserve": stack_reserve,
        "sections_end": sections_end,
        "data_dirs": data_dirs,
        "imports": imports,
        "exports": exports,
        "resources": resources,
    }


def check_common_pe(pe, path, expected_subsystem):
    if pe["machine"] != 0x8664:
        raise PeError(f"{path}: AMD64 ではない (0x{pe['machine']:04x})")
    if pe["subsystem"] != expected_subsystem:
        raise PeError(f"{path}: Subsystem {pe['subsystem']} != {expected_subsystem}")
    if pe["stack_reserve"] < DEFAULT_STACK_MB * 1024 * 1024:
        raise PeError(f"{path}: SizeOfStackReserve {pe['stack_reserve']} < {DEFAULT_STACK_MB * 1024 * 1024}")
    if (pe["dll_chars"] & REQUIRED_DLL_CHARS) != REQUIRED_DLL_CHARS:
        raise PeError(f"{path}: DllCharacteristics 0x{pe['dll_chars']:04x} missing 0x{REQUIRED_DLL_CHARS:04x}")
    if pe["checksum"] == 0:
        raise PeError(f"{path}: PE CheckSum が 0 (/release が効いていない)")
    want_sum = compute_pe_checksum(pe["data"], pe["checksum_offset"])
    if pe["checksum"] != want_sum:
        raise PeError(f"{path}: PE CheckSum 不一致 (header=0x{pe['checksum']:08x}, calc=0x{want_sum:08x})")
    if len(pe["data"]) != pe["sections_end"]:
        raise PeError(f"{path}: PE 末尾にオーバーレイがある (size={len(pe['data'])}, end={pe['sections_end']})")

    for dll in pe["imports"]:
        low = dll.lower()
        for pat in FORBIDDEN_IMPORTS:
            if fnmatch.fnmatch(low, pat):
                raise PeError(f"{path}: 禁止 DLL を静的インポートしている: {dll}")


def default_icon_blobs():
    default_png = ROOT / "engine" / "assets" / "default_icon.png"
    if not default_png.is_file():
        raise PeError("default_icon.png が見つからない")
    with tempfile.TemporaryDirectory(prefix="kega_deficon_") as tmp:
        ico_path = Path(tmp) / "default.ico"
        icon.png_to_ico(default_png, ico_path)
        data = ico_path.read_bytes()
    _, _, count = struct.unpack_from("<HHH", data, 0)
    blobs = set()
    for i in range(count):
        _, _, _, _, _, _, size, offset = struct.unpack_from("<BBBBHHII", data, 6 + i * 16)
        blobs.add(data[offset:offset + size])
    return blobs


def check_pe(gui_exe, cli_exe=None, require_pak=False, allow_custom_icon_sizes=False, require_custom_icon=False, game_dir=None):
    gui_path = Path(gui_exe)
    pe = parse_pe(gui_path)
    check_common_pe(pe, gui_path, expected_subsystem=2)

    if pe["data_dirs"][0][1] == 0:
        raise PeError(f"{gui_path}: ExportTableSize == 0")
    for sym in REQUIRED_GPU_EXPORTS:
        info = pe["exports"].get(sym)
        if not info:
            raise PeError(f"{gui_path}: GPU エクスポート欠落: {sym}")
        if info["forwarded"]:
            raise PeError(f"{gui_path}: GPU エクスポートが forwarder になっている: {sym}")
        if info["chars"] & 0x20000000:
            raise PeError(f"{gui_path}: GPU エクスポートが実行可能セクションにある: {sym} ({info['section']})")
        if info["offset"] is None or info["offset"] + 4 > len(pe["data"]):
            raise PeError(f"{gui_path}: GPU エクスポートのオフセット不正: {sym}")
        val = struct.unpack_from("<I", pe["data"], info["offset"])[0]
        if val != 1:
            raise PeError(f"{gui_path}: GPU エクスポート値が 1 ではない: {sym}={val}")

    if pe["data_dirs"][2][1] == 0:
        raise PeError(f"{gui_path}: ResourceTableSize == 0")

    manifests = [v for k, v in pe["resources"].items() if len(k) >= 2 and k[0] == 24 and k[1] == 1]
    if not manifests:
        raise PeError(f"{gui_path}: RT_MANIFEST (24/1) が無い")
    manifest_text = manifests[0].decode("utf-8", errors="replace")
    for needle in ("PerMonitorV2", 'level="asInvoker"', "{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}", "longPathAware", "UTF-8"):
        if needle not in manifest_text:
            raise PeError(f"{gui_path}: RT_MANIFEST に {needle} が無い")

    versions = [v for k, v in pe["resources"].items() if len(k) >= 2 and k[0] == 16 and k[1] == 1]
    if not versions:
        raise PeError(f"{gui_path}: RT_VERSION (16/1) が無い")
    ver_blob = versions[0]
    for key in ("FileVersion", "ProductName"):
        marker = (key + "\x00").encode("utf-16-le")
        pos = ver_blob.find(marker)
        if pos < 0:
            raise PeError(f"{gui_path}: RT_VERSION に {key} が無い")
        val_pos = (pos + len(marker) + 3) & ~3
        if val_pos + 2 > len(ver_blob) or ver_blob[val_pos:val_pos + 2] == b"\x00\x00":
            raise PeError(f"{gui_path}: RT_VERSION の {key} が空")

    icon_entries, icon_blobs = icon.parse_pe_icons(gui_path)
    if not icon_entries:
        raise PeError(f"{gui_path}: RT_GROUP_ICON (14/1) が無い")
    if not allow_custom_icon_sizes:
        sizes = [e[0] for e in icon_entries]
        if 256 not in sizes:
            raise PeError(f"{gui_path}: RT_GROUP_ICON に 256px が無い: {sizes}")
    if require_custom_icon:
        defaults = default_icon_blobs()
        if icon_blobs and set(icon_blobs.values()).issubset(defaults):
            raise PeError(f"{gui_path}: 既定アイコンのまま (web/icon.png か web/icon.ico を用意する)")

    if require_pak:
        pak_path = gui_path.with_suffix(".pak")
        if not pak_path.is_file():
            raise PeError(f"{pak_path}: 外部 .pak が無い")
        pak_bytes = pak_path.read_bytes()
        if len(pak_bytes) < 16 or pak_bytes[-16:-8] != b"KEGAPAK1":
            raise PeError(f"{pak_path}: KEGAPAK1 マジック不正")
        idx_off = struct.unpack("<Q", pak_bytes[-8:])[0]
        if idx_off > len(pak_bytes) - 20:
            raise PeError(f"{pak_path}: KEGAPAK1 index オフセット不正")
        pos = idx_off
        count = struct.unpack_from("<I", pak_bytes, pos)[0]
        pos += 4
        dxbc_blob = None
        game_dxbc_blob = None
        for _ in range(count):
            klen = struct.unpack_from("<I", pak_bytes, pos)[0]
            pos += 4
            key = pak_bytes[pos:pos + klen].decode("utf-8", errors="replace")
            pos += klen
            off, sz = struct.unpack_from("<QQ", pak_bytes, pos)
            pos += 16
            if key == "shaders/win_sm50.dxbc":
                dxbc_blob = pak_bytes[off:off + sz]
            elif key == "shaders/win_game_sm50.dxbc":
                game_dxbc_blob = pak_bytes[off:off + sz]
        if dxbc_blob is None:
            raise PeError(f"{pak_path}: shaders/win_sm50.dxbc が .pak に含まれていない")
        try:
            win_shaders.verify_archive_bytes(dxbc_blob)
        except win_shaders.ShaderError as exc:
            raise PeError(f"{pak_path}: {exc}") from exc
        if game_dir is not None and os.environ.get("KEGA_SKIP_GAME_DXBC") != "1":
            game_hlsl, game_spec = win_shaders.game_hlsl_and_spec(game_dir)
            if game_spec:
                if game_dxbc_blob is None:
                    raise PeError(f"{pak_path}: shaders/win_game_sm50.dxbc が .pak に含まれていない")
                try:
                    win_shaders.verify_archive_bytes(game_dxbc_blob, source_bytes=game_hlsl, shaders=game_spec)
                except win_shaders.ShaderError as exc:
                    raise PeError(f"{pak_path}: win_game_sm50.dxbc: {exc}") from exc
        elif game_dxbc_blob is not None:
            try:
                win_shaders.verify_archive_structure(game_dxbc_blob)
            except win_shaders.ShaderError as exc:
                raise PeError(f"{pak_path}: win_game_sm50.dxbc: {exc}") from exc

    if cli_exe is not None:
        cli_path = Path(cli_exe)
        cli_pe = parse_pe(cli_path)
        check_common_pe(cli_pe, cli_path, expected_subsystem=3)

    return pe


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    try:
        if cmd == "prepare":
            if len(sys.argv) < 4:
                sys.exit(__doc__)
            subsystem = "windows"
            args = sys.argv[4:]
            i = 0
            while i < len(args):
                if args[i] == "--subsystem" and i + 1 < len(args):
                    subsystem = args[i + 1]
                    i += 2
                else:
                    raise PeError(f"不明な引数: {args[i]}")
            overlay = prepare(sys.argv[2], sys.argv[3], subsystem=subsystem)
            print(overlay)
        elif cmd == "check":
            if len(sys.argv) < 3:
                sys.exit(__doc__)
            gui_exe = sys.argv[2]
            cli_exe = None
            require_pak = False
            allow_custom = False
            require_custom_icon = False
            game_dir = None
            args = sys.argv[3:]
            i = 0
            while i < len(args):
                if args[i] == "--cli" and i + 1 < len(args):
                    cli_exe = args[i + 1]
                    i += 2
                elif args[i] == "--require-pak":
                    require_pak = True
                    i += 1
                elif args[i] == "--allow-custom-icon-sizes":
                    allow_custom = True
                    i += 1
                elif args[i] == "--require-custom-icon":
                    require_custom_icon = True
                    i += 1
                elif args[i] == "--game" and i + 1 < len(args):
                    game_dir = args[i + 1]
                    i += 2
                else:
                    raise PeError(f"不明な引数: {args[i]}")
            check_pe(gui_exe, cli_exe=cli_exe, require_pak=require_pak, allow_custom_icon_sizes=allow_custom, require_custom_icon=require_custom_icon, game_dir=game_dir)
        else:
            sys.exit(__doc__)
    except (PeError, icon.IconError) as exc:
        print(f"win_pe: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
