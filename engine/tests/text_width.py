#!/usr/bin/env python3
"""文字の幅の表 (font_widths.kizu・measure.kizu・engine/web/font-widths.js・engine/roblox/src/Widths.luau) が同じ数を出すか確かめる。

小さな書体を作り (cmap の format 4・12、ttc、hmtx の後ろの省いた送り幅、2048 の em)、同じ文言を kizu (native)・node・luau で測って比べる。
手元に Mac の書体があれば、それも kizu と node で比べる。
"""

import os
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

TEMPLATES = [
    "Hello",
    "Score: {0:,} pts",
    "{name} has {1} / {2:05}",
    "A {icon:star} B {icon:wide.png} {icon:9}",
    "two\nlines {0}",
    "あい 𠮷 xyz-",
    "{3} {0:e2} {nope} {0:",
    "",
    "Mixed {0}{1}{name}{0:,}{1:,}",
]

CHARS = [32] + list(range(44, 47)) + list(range(48, 58)) + list(range(65, 91)) + list(range(97, 123)) + [123, 125, 0x3042, 0x3044, 0x20BB7]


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


def table_dir(tables):
    tags = sorted(tables)
    head = struct.pack(">IHHHH", 0x00010000, len(tags), 0, 0, 0)
    offset = 12 + 16 * len(tags)
    records = b""
    body = b""
    for tag in tags:
        data = tables[tag]
        records += struct.pack(">4sIII", tag.encode(), 0, offset + len(body), len(data))
        body += data + b"\0" * (-len(data) % 4)
    return head + records + body


def cmap4(glyph_of):
    codes = sorted(c for c in glyph_of if c < 0x10000)
    ranged = [c for c in codes if 120 <= c <= 122]
    singles = [c for c in codes if c not in ranged]
    segments = [(c, c, (glyph_of[c] - c) % 65536, None) for c in singles if c < 120]
    segments.append((120, 122, 0, [glyph_of[c] for c in ranged]))
    segments += [(c, c, (glyph_of[c] - c) % 65536, None) for c in singles if c > 122]
    segments.append((0xFFFF, 0xFFFF, 1, None))
    n = len(segments)
    ends = b"".join(struct.pack(">H", s[1]) for s in segments)
    starts = b"".join(struct.pack(">H", s[0]) for s in segments)
    deltas = b"".join(struct.pack(">H", s[2]) for s in segments)
    offsets = b""
    glyphs = b""
    for k, s in enumerate(segments):
        if s[3] is None:
            offsets += struct.pack(">H", 0)
        else:
            offsets += struct.pack(">H", (n - k) * 2 + len(glyphs))
            glyphs += b"".join(struct.pack(">H", g) for g in s[3])
    body = struct.pack(">HHHH", n * 2, 0, 0, 0) + ends + b"\0\0" + starts + deltas + offsets + glyphs
    sub = struct.pack(">HHH", 4, 6 + len(body), 0) + body
    return struct.pack(">HHHHI", 0, 1, 3, 1, 12) + sub


def cmap12(glyph_of):
    groups = b"".join(struct.pack(">III", c, c, g) for c, g in sorted(glyph_of.items()))
    sub = struct.pack(">HHIII", 12, 0, 16 + len(groups), 0, len(glyph_of)) + groups
    return struct.pack(">HHHHI", 0, 1, 3, 10, 12) + sub


def make_font(format, units):
    glyph_of = {c: k + 1 for k, c in enumerate(CHARS)}
    if format == 4:
        del glyph_of[0x20BB7]
    count = len(CHARS) + 1
    long_metrics = count - 3
    advances = [0] + [100 + (k * 37) % 900 for k in range(count - 1)]
    hmtx = b"".join(struct.pack(">Hh", advances[k], 0) for k in range(long_metrics)) + b"".join(struct.pack(">h", 0) for _ in range(count - long_metrics))
    head = struct.pack(">IIIIHH", 0x00010000, 0, 0, 0x5F0F3CF5, 0, units) + b"\0" * 34
    hhea = b"\0" * 34 + struct.pack(">H", long_metrics)
    cmap = cmap4(glyph_of) if format == 4 else cmap12(glyph_of)
    return table_dir({"head": head, "hhea": hhea, "hmtx": hmtx, "cmap": cmap})


def make_ttc(font):
    head = struct.pack(">4sIII", b"ttcf", 0x00010000, 1, 16)
    shifted = bytearray(font)
    count = struct.unpack(">H", font[4:6])[0]
    for k in range(count):
        at = 12 + k * 16 + 8
        struct.pack_into(">I", shifted, at, struct.unpack(">I", font[at:at + 4])[0] + 16)
    return head + bytes(shifted)


def reference(template, units, no_supplementary):
    count = len(CHARS) + 1
    long_metrics = count - 3
    total = 0
    for ch in template:
        code = ord(ch)
        if code in CHARS and not (no_supplementary and code == 0x20BB7):
            glyph = min(CHARS.index(code) + 1, long_metrics - 1)
            total += (100 + ((glyph - 1) * 37) % 900) * 1000
        else:
            total += (300 if code == 32 else 600 if code < 2048 else 1000) * units
    return (total * 2 + units) // (units * 2)


def run(args, **kw):
    return subprocess.run(args, check=True, capture_output=True, text=True, **kw).stdout


def luau_lines(work, templates):
    quoted = ", ".join('"' + "".join(f"\\{b}" for b in t.encode()) + '"' for t in templates)
    test = work / "widths_test.luau"
    test.write_text(
        'local Widths = require("../src/Widths")\n'
        f"local templates = {{ {quoted} }}\n"
        "local byId = {}\n"
        "for k, t in templates do byId[k - 1] = t end\n"
        "local lines = {}\n"
        "Widths.send(function(kind, a, b, c)\n"
        "  if kind == Widths.EVENT_WIDTH and b < 0 then table.insert(lines, `char {-b} {c} 0`)\n"
        "  elseif kind == Widths.EVENT_WIDTH then table.insert(lines, `text {b} {c} 0`)\n"
        "  elseif a >= 0 then table.insert(lines, `shape {a} {b} {c}`) end\n"
        f"end, 2, byId, {len(templates)})\n"
        'print(table.concat(lines, "\\n"))\n'
    )
    tests = ROOT / "engine/roblox/tests"
    bundled = tests / "widths_bundle.luau"
    try:
        shutil.copy(test, tests / "widths_probe.luau")
        bundled.write_text(run(["python3", str(tests / "bundle.py"), str(tests / "widths_probe.luau")]))
        return run(["luau", str(bundled)]).split("\n")
    finally:
        (tests / "widths_probe.luau").unlink(missing_ok=True)
        bundled.unlink(missing_ok=True)


def same_everywhere(kizu, package, exe, work):
    native = run([str(exe), "probe"]).strip()
    dist = work / "dist"
    subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)], check=True)
    wasm = run(["node", "--input-type=module", "-e", f"import {{ loadWasm }} from {str(HERE / 'wasm.mjs')!r}; const w = await loadWasm({str(dist)!r}, {{}}); console.log(String(w.probe()));"]).strip()
    if native != wasm:
        raise SystemExit(f"text-width: measure_text が native ({native}) と wasm ({wasm}) で違う")
    if not shutil.which("luau"):
        print("text-width: luau が無いので Luau の measure_text は飛ばす")
        return
    ir = work / "probe.ir"
    ir.write_text(run([kizu, "ir", str(package)]))
    module = work / "probe.luau"
    subprocess.run(["python3", str(ROOT / "tools/luau/kizu2luau.py"), str(ir), "-o", str(module), "--root", "probe::measure_probe"], check=True)
    (work / "probe_main.luau").write_text('local m = require("./probe")\nprint(string.format("%d", m.measure_probe()))\n')
    luau = run(["luau", "probe_main.luau"], cwd=work).strip()
    if native != luau:
        raise SystemExit(f"text-width: measure_text が native ({native}) と Luau ({luau}) で違う")
    print(f"text-width measure_text native = wasm = luau ({native})")


def normalized(lines, drop_empty_text=False):
    out = [line.strip() for line in lines if line.strip()]
    if drop_empty_text:
        out = [line for line in out if not line.startswith("text ") or line.split()[2] != "0"]
    return sorted(out, key=lambda line: (line.split()[0], int(line.split()[1])))


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-text-width-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "text_width.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / "probe"
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        print(run([str(exe), "items"]).strip())
        same_everywhere(kizu, package, exe, work)

        templates = work / "templates.bin"
        templates.write_bytes(b"\0".join(t.encode() for t in TEMPLATES))
        fonts = {
            "format4": make_font(4, 2048),
            "format12": make_font(12, 1000),
            "ttc": make_ttc(make_font(12, 1000)),
        }
        system = Path("/System/Library/Fonts/ヒラギノ角ゴシック W9.ttc")
        for name, data in fonts.items():
            (work / f"{name}.ttf").write_bytes(data)
        paths = {name: work / f"{name}.ttf" for name in fonts}
        if system.is_file():
            paths["mac-system"] = system
        icons = '{"0": 1000, "1": 2500}'
        for name, path in paths.items():
            native = normalized(run([str(exe), "font", str(path), str(templates)]).split("\n"))
            web = normalized(run(["node", str(HERE / "text_width.mjs"), str(path), str(templates), icons]).split("\n"))
            if native != web:
                for a, b in zip(native, web):
                    if a != b:
                        print(f"text-width: {name}: kizu '{a}' != js '{b}'")
                        break
                raise SystemExit(f"text-width: kizu と js の幅が違う ({name})")
        for name, units in (("format4", 2048), ("format12", 1000)):
            got = {l.split()[1]: int(l.split()[2]) for l in run([str(exe), "font", str(paths[name]), str(templates)]).split("\n") if l.startswith("text ")}
            for id in (0, 5):
                want = reference(TEMPLATES[id], units, name == "format4")
                if got[str(id)] != want:
                    raise SystemExit(f"text-width: {name} の文言 {id} の幅が {got[str(id)]} (書体から数えると {want})")
        native = normalized(run([str(exe), "system", "-", str(templates)]).split("\n"), True)
        web = normalized(run(["node", str(HERE / "text_width.mjs"), "-", str(templates), icons]).split("\n"), True)
        if native != web:
            raise SystemExit("text-width: 見積もりの幅が kizu と js で違う")
        if shutil.which("luau"):
            no_icons = [t.replace("{icon:star}", "").replace("{icon:wide.png}", "") for t in TEMPLATES]
            plain = work / "plain.bin"
            plain.write_bytes(b"\0".join(t.encode() for t in no_icons))
            native = normalized(run([str(exe), "system", "-", str(plain)]).split("\n"), True)
            luau = normalized(luau_lines(work, no_icons), True)
            if native != luau:
                for a, b in zip(native, luau):
                    if a != b:
                        print(f"text-width: kizu '{a}' != luau '{b}'")
                        break
                raise SystemExit("text-width: 見積もりの幅が kizu と Luau で違う")
        else:
            print("text-width: luau が無いので Roblox の分は飛ばす")
        print(f"text-width ok ({', '.join(paths)})")


if __name__ == "__main__":
    main()
