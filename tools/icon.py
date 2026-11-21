#!/usr/bin/env python3
"""Prepare and validate macOS (.icns) and Windows (.ico / PE resource) app icons.

usage:
  icon.py mac <game_dir> <out_icns>
  icon.py win <game_dir> <work_dir> <target_exe>
  icon.py win-link <real_clang> <res_obj> <target_exe> [args...]
  icon.py check-pe <exe>
"""

import binascii
import os
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

PNG_SIG = b"\x89PNG\r\n\x1a\n"
ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)
ICNS_ICONSET = (
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
)
ICNS_CHUNKS = (
    (b"icp4", 16),
    (b"icp5", 32),
    (b"ic11", 32),
    (b"icp6", 64),
    (b"ic12", 64),
    (b"ic07", 128),
    (b"ic08", 256),
    (b"ic13", 256),
    (b"ic09", 512),
    (b"ic14", 512),
    (b"ic10", 1024),
)
ICNS_META_TAGS = {b"TOC ", b"icnV", b"info", b"name"}
ADAM7 = (
    (0, 0, 8, 8),
    (4, 0, 8, 8),
    (0, 4, 4, 8),
    (2, 0, 4, 4),
    (0, 2, 2, 4),
    (1, 0, 2, 2),
    (0, 1, 1, 2),
)


class IconError(Exception):
    pass


def _paeth(a, b, c):
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _unfilter_rows(raw, width, height, bpp, row_bytes):
    out = bytearray(height * row_bytes)
    prev = bytes(row_bytes)
    pos = 0
    for y in range(height):
        if pos + 1 + row_bytes > len(raw):
            raise IconError("PNG の画像データが途中で切れている")
        filt = raw[pos]
        pos += 1
        src = raw[pos:pos + row_bytes]
        pos += row_bytes
        cur = bytearray(row_bytes)
        if filt == 0:
            cur[:] = src
        elif filt == 1:
            for i in range(row_bytes):
                left = cur[i - bpp] if i >= bpp else 0
                cur[i] = (src[i] + left) & 0xFF
        elif filt == 2:
            for i in range(row_bytes):
                cur[i] = (src[i] + prev[i]) & 0xFF
        elif filt == 3:
            for i in range(row_bytes):
                left = cur[i - bpp] if i >= bpp else 0
                cur[i] = (src[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(row_bytes):
                left = cur[i - bpp] if i >= bpp else 0
                up = prev[i]
                up_left = prev[i - bpp] if i >= bpp else 0
                cur[i] = (src[i] + _paeth(left, up, up_left)) & 0xFF
        else:
            raise IconError(f"PNG の未対応フィルタ: {filt}")
        out[y * row_bytes:(y + 1) * row_bytes] = cur
        prev = bytes(cur)
    return out, pos


def _unpack_samples(row, count, channels, bit_depth):
    if bit_depth == 8:
        return list(row[:count * channels])
    if bit_depth == 16:
        total = count * channels
        return list(struct.unpack(f">{total}H", row[:total * 2]))
    mask = (1 << bit_depth) - 1
    per_byte = 8 // bit_depth
    vals = []
    for byte in row:
        for shift in range(8 - bit_depth, -1, -bit_depth):
            vals.append((byte >> shift) & mask)
            if len(vals) == count * channels:
                return vals
    return vals[:count * channels]


def _samples_to_rgba(samples, count, color_type, bit_depth, palette, trns):
    out = bytearray(count * 4)
    max_val = (1 << bit_depth) - 1
    trns_gray = struct.unpack(">H", trns[:2])[0] if color_type == 0 and trns and len(trns) >= 2 else None
    trns_rgb = struct.unpack(">HHH", trns[:6]) if color_type == 2 and trns and len(trns) >= 6 else None
    if color_type == 6:
        shift = 8 if bit_depth == 16 else 0
        for i in range(count):
            j = i * 4
            out[j] = samples[j] >> shift
            out[j + 1] = samples[j + 1] >> shift
            out[j + 2] = samples[j + 2] >> shift
            out[j + 3] = samples[j + 3] >> shift
    elif color_type == 2:
        shift = 8 if bit_depth == 16 else 0
        for i in range(count):
            r, g, b = samples[i * 3], samples[i * 3 + 1], samples[i * 3 + 2]
            a = 0 if trns_rgb is not None and (r, g, b) == trns_rgb else 255
            j = i * 4
            out[j] = r >> shift
            out[j + 1] = g >> shift
            out[j + 2] = b >> shift
            out[j + 3] = a
    elif color_type == 0:
        for i in range(count):
            v = samples[i]
            g = (v >> 8) if bit_depth == 16 else (v if bit_depth == 8 else (v * 255) // max_val)
            a = 0 if trns_gray is not None and v == trns_gray else 255
            j = i * 4
            out[j] = g
            out[j + 1] = g
            out[j + 2] = g
            out[j + 3] = a
    elif color_type == 4:
        shift = 8 if bit_depth == 16 else 0
        for i in range(count):
            g = samples[i * 2] >> shift
            a = samples[i * 2 + 1] >> shift
            j = i * 4
            out[j] = g
            out[j + 1] = g
            out[j + 2] = g
            out[j + 3] = a
    elif color_type == 3:
        if palette is None:
            raise IconError("PNG のパレット (PLTE) が無い")
        n_pal = len(palette) // 3
        for i in range(count):
            idx = samples[i]
            if idx >= n_pal:
                raise IconError(f"PNG のパレット番号が範囲外: {idx}")
            j = i * 4
            out[j] = palette[idx * 3]
            out[j + 1] = palette[idx * 3 + 1]
            out[j + 2] = palette[idx * 3 + 2]
            out[j + 3] = trns[idx] if trns is not None and idx < len(trns) else 255
    else:
        raise IconError(f"PNG の未対応カラー形式: {color_type}")
    return out


def parse_png_header(data):
    if len(data) < 33 or data[:8] != PNG_SIG:
        raise IconError("PNG 形式ではない")
    length, ctype = struct.unpack(">I4s", data[8:16])
    if ctype != b"IHDR" or length != 13:
        raise IconError("PNG の IHDR が不正")
    ihdr = data[16:29]
    crc = struct.unpack(">I", data[29:33])[0]
    if (binascii.crc32(b"IHDR" + ihdr) & 0xFFFFFFFF) != crc:
        raise IconError("PNG の IHDR CRC が一致しない")
    w, h, bit_depth, color_type, comp, filt, interlace = struct.unpack(">IIBBBBB", ihdr)
    valid_depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
    if w <= 0 or h <= 0 or comp != 0 or filt != 0 or interlace not in (0, 1):
        raise IconError("PNG のヘッダが不正")
    if color_type not in valid_depths or bit_depth not in valid_depths[color_type]:
        raise IconError(f"PNG の未対応ビット深度・カラー形式: depth={bit_depth}, type={color_type}")
    return w, h, bit_depth, color_type, interlace


def decode_png(data):
    w, h, bit_depth, color_type, interlace = parse_png_header(data)
    pos = 8
    palette = None
    trns = None
    idat = bytearray()
    seen_iend = False
    while pos + 12 <= len(data):
        length, ctype = struct.unpack(">I4s", data[pos:pos + 8])
        end = pos + 8 + length
        if end + 4 > len(data):
            raise IconError("PNG のチャンクが途中で切れている")
        cdata = data[pos + 8:end]
        crc = struct.unpack(">I", data[end:end + 4])[0]
        if (binascii.crc32(ctype + cdata) & 0xFFFFFFFF) != crc:
            raise IconError(f"PNG のチャンク CRC が一致しない: {ctype!r}")
        if ctype == b"PLTE":
            if length % 3 != 0 or length == 0:
                raise IconError("PNG の PLTE が不正")
            palette = cdata
        elif ctype == b"tRNS":
            trns = cdata
        elif ctype == b"IDAT":
            idat.extend(cdata)
        elif ctype == b"IEND":
            seen_iend = True
            break
        pos = end + 4
    if not seen_iend or not idat:
        raise IconError("PNG の終端 (IEND) または画像データ (IDAT) が無い")
    try:
        raw = zlib.decompress(bytes(idat))
    except zlib.error as exc:
        raise IconError(f"PNG の伸長に失敗: {exc}") from exc

    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
    bpp = max(1, (channels * bit_depth + 7) // 8)
    if interlace == 0:
        row_bytes = (w * channels * bit_depth + 7) // 8
        unfiltered, _ = _unfilter_rows(raw, w, h, bpp, row_bytes)
        rgba = bytearray(w * h * 4)
        for y in range(h):
            row = unfiltered[y * row_bytes:(y + 1) * row_bytes]
            samples = _unpack_samples(row, w, channels, bit_depth)
            rgba[y * w * 4:(y + 1) * w * 4] = _samples_to_rgba(samples, w, color_type, bit_depth, palette, trns)
        return w, h, bytes(rgba)

    rgba = bytearray(w * h * 4)
    offset = 0
    for x0, y0, dx, dy in ADAM7:
        pw = (w - x0 + dx - 1) // dx
        ph = (h - y0 + dy - 1) // dy
        if pw <= 0 or ph <= 0:
            continue
        row_bytes = (pw * channels * bit_depth + 7) // 8
        unfiltered, used = _unfilter_rows(raw[offset:], pw, ph, bpp, row_bytes)
        offset += used
        for py in range(ph):
            row = unfiltered[py * row_bytes:(py + 1) * row_bytes]
            samples = _unpack_samples(row, pw, channels, bit_depth)
            line = _samples_to_rgba(samples, pw, color_type, bit_depth, palette, trns)
            dst_y = y0 + py * dy
            for px in range(pw):
                dst_x = x0 + px * dx
                di = (dst_y * w + dst_x) * 4
                si = px * 4
                rgba[di:di + 4] = line[si:si + 4]
    return w, h, bytes(rgba)


def encode_png(w, h, rgba):
    def chunk(ctype, cdata):
        return struct.pack(">I", len(cdata)) + ctype + cdata + struct.pack(">I", binascii.crc32(ctype + cdata) & 0xFFFFFFFF)

    rows = bytearray()
    stride = w * 4
    for y in range(h):
        rows.append(0)
        rows.extend(rgba[y * stride:(y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    return PNG_SIG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


def resize_rgba(src_w, src_h, rgba, dst_w, dst_h):
    if src_w == dst_w and src_h == dst_h:
        return rgba
    out = bytearray(dst_w * dst_h * 4)
    if src_w >= dst_w and src_h >= dst_h:
        sx_scale = src_w / dst_w
        sy_scale = src_h / dst_h
        for dy in range(dst_h):
            y0 = dy * sy_scale
            y1 = (dy + 1) * sy_scale
            iy0 = int(y0)
            iy1 = min(src_h, int(y1) + (1 if y1 > int(y1) else 0))
            for dx in range(dst_w):
                x0 = dx * sx_scale
                x1 = (dx + 1) * sx_scale
                ix0 = int(x0)
                ix1 = min(src_w, int(x1) + (1 if x1 > int(x1) else 0))
                sr = sg = sb = sa = sw = 0.0
                for sy in range(iy0, iy1):
                    wy = min(sy + 1.0, y1) - max(float(sy), y0)
                    row_off = sy * src_w * 4
                    for sx in range(ix0, ix1):
                        wx = min(sx + 1.0, x1) - max(float(sx), x0)
                        w_cell = wx * wy
                        i = row_off + sx * 4
                        a = rgba[i + 3] / 255.0
                        wa = w_cell * a
                        sr += rgba[i] * wa
                        sg += rgba[i + 1] * wa
                        sb += rgba[i + 2] * wa
                        sa += wa
                        sw += w_cell
                di = (dy * dst_w + dx) * 4
                if sa > 1e-9 and sw > 0.0:
                    out[di] = min(255, max(0, int(round(sr / sa))))
                    out[di + 1] = min(255, max(0, int(round(sg / sa))))
                    out[di + 2] = min(255, max(0, int(round(sb / sa))))
                    out[di + 3] = min(255, max(0, int(round((sa / sw) * 255.0))))
        return bytes(out)

    for dy in range(dst_h):
        fy = (dy + 0.5) * (src_h / dst_h) - 0.5
        y0 = max(0, min(src_h - 1, int(fy) if fy >= 0 else 0))
        y1 = min(src_h - 1, y0 + 1)
        ty = max(0.0, min(1.0, fy - y0))
        for dx in range(dst_w):
            fx = (dx + 0.5) * (src_w / dst_w) - 0.5
            x0 = max(0, min(src_w - 1, int(fx) if fx >= 0 else 0))
            x1 = min(src_w - 1, x0 + 1)
            tx = max(0.0, min(1.0, fx - x0))
            weights = (
                (x0, y0, (1.0 - tx) * (1.0 - ty)),
                (x1, y0, tx * (1.0 - ty)),
                (x0, y1, (1.0 - tx) * ty),
                (x1, y1, tx * ty),
            )
            sr = sg = sb = sa = 0.0
            for sx, sy, w_cell in weights:
                i = (sy * src_w + sx) * 4
                a = rgba[i + 3] / 255.0
                wa = w_cell * a
                sr += rgba[i] * wa
                sg += rgba[i + 1] * wa
                sb += rgba[i + 2] * wa
                sa += wa
            di = (dy * dst_w + dx) * 4
            if sa > 1e-9:
                out[di] = min(255, max(0, int(round(sr / sa))))
                out[di + 1] = min(255, max(0, int(round(sg / sa))))
                out[di + 2] = min(255, max(0, int(round(sb / sa))))
                out[di + 3] = min(255, max(0, int(round(sa * 255.0))))
    return bytes(out)


def validate_square_png(path):
    data = Path(path).read_bytes()
    w, h, _, _, _ = parse_png_header(data)
    if w != h:
        raise IconError(f"{path}: icon.png は正方形にする ({w}x{h})")
    return data, w


def validate_icns(data):
    if len(data) < 8 or data[:4] != b"icns":
        raise IconError("icns 形式ではない")
    total = struct.unpack(">I", data[4:8])[0]
    if total != len(data):
        raise IconError(f"icns のサイズ表記が一致しない ({total} != {len(data)})")
    pos = 8
    images = []
    while pos < total:
        if pos + 8 > total:
            raise IconError("icns のチャンクが途中で切れている")
        tag = data[pos:pos + 4]
        size = struct.unpack(">I", data[pos + 4:pos + 8])[0]
        if size < 8 or pos + size > total:
            raise IconError(f"icns のチャンクサイズが不正: {tag!r} ({size})")
        if tag not in ICNS_META_TAGS:
            images.append(tag)
        pos += size
    if not images:
        raise IconError("icns に画像チャンクが無い")
    return images


def validate_ico(data):
    if len(data) < 6:
        raise IconError("ico 形式ではない")
    reserved, kind, count = struct.unpack("<HHH", data[:6])
    if reserved != 0 or kind != 1 or count < 1:
        raise IconError("ico のヘッダが不正")
    header_end = 6 + 16 * count
    if len(data) < header_end:
        raise IconError("ico のエントリ表が途中で切れている")
    entries = []
    for i in range(count):
        w, h, colors, res, planes, bpp, size, offset = struct.unpack_from("<BBBBHHII", data, 6 + i * 16)
        if size == 0 or offset < header_end or offset + size > len(data):
            raise IconError(f"ico のエントリ {i} の範囲が不正")
        blob = data[offset:offset + size]
        is_png = blob[:8] == PNG_SIG
        is_dib = len(blob) >= 40 and struct.unpack_from("<I", blob, 0)[0] == 40
        if not (is_png or is_dib):
            raise IconError(f"ico のエントリ {i} が PNG でも DIB でもない")
        entries.append((256 if w == 0 else w, 256 if h == 0 else h, bpp, size, "png" if is_png else "dib"))
    return entries


def encode_ico_dib(size, rgba):
    and_stride = ((size + 31) // 32) * 4
    xor_rows = bytearray(size * size * 4)
    and_rows = bytearray(and_stride * size)
    for y in range(size):
        src_y = size - 1 - y
        src_row = src_y * size * 4
        dst_row = y * size * 4
        mask_row = y * and_stride
        for x in range(size):
            si = src_row + x * 4
            di = dst_row + x * 4
            r, g, b, a = rgba[si], rgba[si + 1], rgba[si + 2], rgba[si + 3]
            if a == 0:
                and_rows[mask_row + (x >> 3)] |= 0x80 >> (x & 7)
            else:
                xor_rows[di] = b
                xor_rows[di + 1] = g
                xor_rows[di + 2] = r
                xor_rows[di + 3] = a
    header = struct.pack("<IIIHHIIIIII", 40, size, size * 2, 1, 32, 0, len(xor_rows) + len(and_rows), 0, 0, 0, 0)
    return header + bytes(xor_rows) + bytes(and_rows)


def _sips_resize_png(src_png, size, dst_png):
    done = subprocess.run(
        ["sips", "-s", "format", "png", "-z", str(size), str(size), str(src_png), "--out", str(dst_png)],
        capture_output=True,
        text=True,
    )
    if done.returncode != 0:
        raise IconError(f"sips に失敗 ({size}x{size}): {(done.stdout + done.stderr).strip()}")


def png_to_icns(src_png, out_icns, use_native=True):
    src_data, _ = validate_square_png(src_png)
    out_path = Path(out_icns)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if use_native and shutil.which("sips") and shutil.which("iconutil"):
        with tempfile.TemporaryDirectory() as tmp:
            iconset = Path(tmp) / "icon.iconset"
            iconset.mkdir()
            cache = {}
            for filename, size in ICNS_ICONSET:
                dst = iconset / filename
                if size in cache:
                    shutil.copyfile(cache[size], dst)
                else:
                    _sips_resize_png(src_png, size, dst)
                    cache[size] = dst
            done = subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out_path)], capture_output=True, text=True)
            if done.returncode != 0:
                raise IconError(f"iconutil に失敗: {(done.stdout + done.stderr).strip()}")
        validate_icns(out_path.read_bytes())
        return

    src_w, src_h, src_rgba = decode_png(src_data)
    png_by_size = {}
    chunks = bytearray()
    for tag, size in ICNS_CHUNKS:
        if size not in png_by_size:
            scaled = resize_rgba(src_w, src_h, src_rgba, size, size)
            png_by_size[size] = encode_png(size, size, scaled)
        payload = png_by_size[size]
        chunks.extend(tag + struct.pack(">I", 8 + len(payload)) + payload)
    icns = b"icns" + struct.pack(">I", 8 + len(chunks)) + bytes(chunks)
    validate_icns(icns)
    out_path.write_bytes(icns)


def png_to_ico(src_png, out_ico, use_native=True):
    src_data, _ = validate_square_png(src_png)
    out_path = Path(out_ico)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    blobs = []
    if use_native and shutil.which("sips"):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            for size in ICO_SIZES:
                resized = tmp_dir / f"{size}.png"
                _sips_resize_png(src_png, size, resized)
                png_bytes = resized.read_bytes()
                if size == 256:
                    _, _, bd, ct, interlace = parse_png_header(png_bytes)
                    if bd != 8 or ct not in (2, 6) or interlace != 0:
                        rw, rh, r_rgba = decode_png(png_bytes)
                        png_bytes = encode_png(rw, rh, r_rgba)
                    blobs.append((size, png_bytes))
                else:
                    rw, rh, r_rgba = decode_png(png_bytes)
                    if rw != size or rh != size:
                        raise IconError(f"縮小後の大きさが一致しない: {rw}x{rh} != {size}x{size}")
                    blobs.append((size, encode_ico_dib(size, r_rgba)))
    else:
        src_w, src_h, src_rgba = decode_png(src_data)
        for size in ICO_SIZES:
            scaled = resize_rgba(src_w, src_h, src_rgba, size, size)
            if size == 256:
                blobs.append((size, encode_png(size, size, scaled)))
            else:
                blobs.append((size, encode_ico_dib(size, scaled)))

    offset = 6 + 16 * len(blobs)
    entries = bytearray()
    body = bytearray()
    for size, blob in blobs:
        dim = 0 if size >= 256 else size
        entries.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        body.extend(blob)
        offset += len(blob)
    ico = struct.pack("<HHH", 0, 1, len(blobs)) + bytes(entries) + bytes(body)
    validate_ico(ico)
    out_path.write_bytes(ico)


def find_icon(game_dir, target):
    web = Path(game_dir) / "web"
    preferred = web / ("icon.icns" if target == "mac" else "icon.ico")
    if preferred.is_file():
        return preferred
    png = web / "icon.png"
    if png.is_file():
        return png
    return None


def prepare_mac(game_dir, out_icns):
    source = find_icon(game_dir, "mac")
    if source is None:
        return False
    out_path = Path(out_icns)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if source.suffix == ".icns":
        data = source.read_bytes()
        validate_icns(data)
        out_path.write_bytes(data)
    else:
        png_to_icns(source, out_path)
    print(f"icon: {source} -> {out_path}", file=sys.stderr)
    return True


def _find_mingw_tool(name, sibling_of=None):
    found = shutil.which(name)
    if found:
        return found
    if sibling_of:
        candidate = Path(sibling_of).resolve().parent / name
        if candidate.is_file():
            return str(candidate)
    raise IconError(f"{name} が見つからない (LLVM_MINGW を確認)")


def prepare_win(game_dir, work_dir, target_exe):
    source = find_icon(game_dir, "win")
    work = Path(work_dir).resolve()
    shutil.rmtree(work, ignore_errors=True)
    if source is None:
        return False
    try:
        work.mkdir(parents=True, exist_ok=True)
        ico_path = work / "icon.ico"
        if source.suffix == ".ico":
            data = source.read_bytes()
            validate_ico(data)
            ico_path.write_bytes(data)
        else:
            png_to_ico(source, ico_path)

        rc_path = work / "icon.rc"
        rc_path.write_text('LANGUAGE 0, 0\n1 ICON "icon.ico"\n', encoding="utf-8")
        res_obj = work / "icon.res.o"
        real_clang = _find_mingw_tool("x86_64-w64-mingw32-clang")
        windres = _find_mingw_tool("x86_64-w64-mingw32-windres", sibling_of=real_clang)
        done = subprocess.run(
            [windres, "--input-format=rc", "--output-format=coff", "-I", str(work), "-i", str(rc_path), "-o", str(res_obj)],
            cwd=work,
            capture_output=True,
            text=True,
        )
        if done.returncode != 0:
            raise IconError(f"windres に失敗: {(done.stdout + done.stderr).strip()}")

        bin_dir = work / "bin"
        bin_dir.mkdir(parents=True, exist_ok=True)
        wrapper = bin_dir / "x86_64-w64-mingw32-clang"
        script_path = Path(__file__).resolve()
        target_real = os.path.realpath(target_exe)
        wrapper.write_text(
            "#!/bin/sh\n"
            f"exec {shlex.quote(sys.executable)} {shlex.quote(str(script_path))} win-link "
            f"{shlex.quote(real_clang)} {shlex.quote(str(res_obj.resolve()))} {shlex.quote(target_real)} \"$@\"\n",
            encoding="utf-8",
        )
        wrapper.chmod(0o755)
        print(f"icon: {source} -> {res_obj}", file=sys.stderr)
        return True
    except Exception:
        shutil.rmtree(work, ignore_errors=True)
        raise


def _expand_args(args):
    tokens = []
    for arg in args:
        if arg.startswith("@") and len(arg) > 1 and os.path.isfile(arg[1:]):
            tokens.extend(shlex.split(Path(arg[1:]).read_text(encoding="utf-8")))
        else:
            tokens.append(arg)
    return tokens


def should_inject_win_icon(args, target_exe):
    tokens = _expand_args(args)
    if "-c" in tokens or "--version" in tokens:
        return False
    want = os.path.realpath(target_exe)
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok == "-o" and i + 1 < len(tokens):
            if os.path.realpath(tokens[i + 1]) == want:
                return True
            i += 2
            continue
        if tok.startswith("-o") and len(tok) > 2:
            if os.path.realpath(tok[2:]) == want:
                return True
        i += 1
    return False


def run_win_link(real_clang, res_obj, target_exe, args):
    cmd = [real_clang, *args]
    if should_inject_win_icon(args, target_exe):
        cmd.append(res_obj)
    os.execv(real_clang, cmd)


def parse_pe_icons(exe_path):
    """Parse PE32/PE32+ resource directory and return (group_entries, icon_blobs)."""
    data = Path(exe_path).read_bytes()
    if len(data) < 0x40 or data[:2] != b"MZ":
        raise IconError("PE (MZ) 形式ではない")
    pe_off = struct.unpack_from("<I", data, 0x3C)[0]
    if pe_off + 24 > len(data) or data[pe_off:pe_off + 4] != b"PE\x00\x00":
        raise IconError("PE シグネチャが無い")
    num_sections = struct.unpack_from("<H", data, pe_off + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe_off + 20)[0]
    opt_off = pe_off + 24
    if opt_off + opt_size > len(data) or opt_size < 120:
        raise IconError("PE OptionalHeader が不正")
    magic = struct.unpack_from("<H", data, opt_off)[0]
    if magic == 0x20B:
        dd_off = opt_off + 112
    elif magic == 0x10B:
        dd_off = opt_off + 96
    else:
        raise IconError(f"PE OptionalHeader magic が不正: 0x{magic:x}")
    num_dd = struct.unpack_from("<I", data, dd_off - 4)[0]
    if num_dd <= 2:
        return [], {}
    rsrc_rva, rsrc_size = struct.unpack_from("<II", data, dd_off + 2 * 8)

    sections = []
    sec_off = opt_off + opt_size
    for i in range(num_sections):
        off = sec_off + i * 40
        if off + 40 > len(data):
            raise IconError("PE セクション表が途中で切れている")
        vsize, vaddr, rsize, rptr = struct.unpack_from("<IIII", data, off + 8)
        sections.append((vaddr, max(vsize, rsize), rptr, rsize))

    if rsrc_rva == 0 or rsrc_size == 0:
        return [], {}

    def rva_to_off(rva):
        for vaddr, span, rptr, rsize in sections:
            if vaddr <= rva < vaddr + span:
                delta = rva - vaddr
                if delta <= rsize:
                    return rptr + delta
        raise IconError(f"PE RVA 0x{rva:x} がセクションに対応しない")

    rsrc_base = rva_to_off(rsrc_rva)

    def read_dir(dir_rel):
        at = rsrc_base + dir_rel
        if at + 16 > len(data):
            raise IconError("PE リソースディレクトリが途中で切れている")
        named, by_id = struct.unpack_from("<HH", data, at + 12)
        items = []
        for idx in range(named + by_id):
            e_off = at + 16 + idx * 8
            if e_off + 8 > len(data):
                raise IconError("PE リソースエントリが途中で切れている")
            ident, target = struct.unpack_from("<II", data, e_off)
            is_dir = bool(target & 0x80000000)
            items.append((ident, is_dir, target & 0x7FFFFFFF))
        return items

    def read_leaf(entry_rel):
        at = rsrc_base + entry_rel
        if at + 16 > len(data):
            raise IconError("PE リソースデータエントリが途中で切れている")
        data_rva, size, _, _ = struct.unpack_from("<IIII", data, at)
        off = rva_to_off(data_rva)
        if off + size > len(data):
            raise IconError("PE リソースデータがファイル末尾を超えている")
        return data[off:off + size]

    rt_icons = {}
    rt_groups = {}
    for type_id, type_is_dir, type_rel in read_dir(0):
        if not type_is_dir or type_id not in (3, 14):
            continue
        for name_id, name_is_dir, name_rel in read_dir(type_rel):
            if not name_is_dir:
                continue
            for _, lang_is_dir, lang_rel in read_dir(name_rel):
                if lang_is_dir:
                    continue
                blob = read_leaf(lang_rel)
                if type_id == 3:
                    rt_icons[name_id] = blob
                else:
                    rt_groups[name_id] = blob
                break

    if 1 not in rt_groups:
        return [], rt_icons
    grp = rt_groups[1]
    if len(grp) < 6:
        raise IconError("RT_GROUP_ICON #1 が途中で切れている")
    reserved, kind, count = struct.unpack_from("<HHH", grp, 0)
    if reserved != 0 or kind != 1 or count < 1 or len(grp) < 6 + 14 * count:
        raise IconError("RT_GROUP_ICON #1 の形式が不正")
    entries = []
    for i in range(count):
        w, h, colors, res, planes, bpp, size, icon_id = struct.unpack_from("<BBBBHHIH", grp, 6 + i * 14)
        blob = rt_icons.get(icon_id)
        if blob is None:
            raise IconError(f"RT_GROUP_ICON #1 が参照する RT_ICON #{icon_id} が無い")
        if len(blob) != size:
            raise IconError(f"RT_ICON #{icon_id} のサイズが一致しない ({len(blob)} != {size})")
        is_png = blob[:8] == PNG_SIG
        is_dib = len(blob) >= 40 and struct.unpack_from("<I", blob, 0)[0] == 40
        if not (is_png or is_dib):
            raise IconError(f"RT_ICON #{icon_id} が PNG でも DIB でもない")
        entries.append((256 if w == 0 else w, 256 if h == 0 else h, bpp, size, icon_id))
    return entries, rt_icons


def check_pe(exe_path):
    entries, _ = parse_pe_icons(exe_path)
    if not entries:
        raise IconError(f"{exe_path}: PE にアイコンリソース (RT_GROUP_ICON #1) が無い")
    sizes = ",".join(f"{w}x{h}" for w, h, _, _, _ in entries)
    print(f"icon: PE verified ({len(entries)} entries: {sizes})", file=sys.stderr)
    return entries


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    try:
        if cmd == "mac" and len(sys.argv) == 4:
            prepare_mac(sys.argv[2], sys.argv[3])
        elif cmd == "win" and len(sys.argv) == 5:
            prepare_win(sys.argv[2], sys.argv[3], sys.argv[4])
        elif cmd == "win-link" and len(sys.argv) >= 5:
            run_win_link(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5:])
        elif cmd == "check-pe" and len(sys.argv) == 3:
            check_pe(sys.argv[2])
        else:
            sys.exit(__doc__)
    except IconError as exc:
        print(f"icon: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
