#!/usr/bin/env python3
"""文字の幅の表 (font_widths.kizu・measure.kizu・engine/web/font-widths.js・engine/roblox/src/Widths.luau) が同じ数を出すか確かめる。

小さな書体を作り (cmap の format 4・12、ttc、hmtx の後ろの省いた送り幅、2048 の em、GSUB の合字、GPOS の組の詰め (PairPos の
format 1・2、extension、2 つ目の字の値)、古い kern 表)、同じ文言を kizu (native)・node・luau で測って比べる。
手元に Mac の書体があれば、それも kizu と node で比べる。
文言が 2048 個より多い表 (2100 個・上限を超える 4100 個) を kizu と node で測り、event と後ろの文言の幅を比べる。
文言 2800 個・書体 3 つの表 (event が 1 フレームの Events (10240 個) に入らない) を、host と同じくフレームに分けて渡し、
埋める印の形まで届くか・一度に入れた表と同じ幅か・event が node と同じかを確かめる。
--windows なら同じ probe を llvm-mingw で作り、Windows 機 (KEGA_WIN_HOST、既定 mywin) で ssh から流して Mac と比べる (窓は出さない)。
"""

import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

TEMPLATES = [
    "Hello",
    "Score: {0:,} pts",
    "{name} has {1} / {2:05}",
    "A {icon:star} B {icon:wide.png} {icon:9} {icon:star:1.25}{icon:wide.png:0.333}{icon:star:x}{icon:1:2.}",
    "two\nlines {0}",
    "あい 𠮷 xyz-",
    "{3} {0:e2} {nope} {0:",
    "",
    "Mixed {0}{1}{name}{0:,}{1:,}",
    "AVATAR To We Ya",
    "LTTT office ffi fi ff",
    "A{0}V A{icon:star}V{icon:star:1.5} A\nV",
    "あいA あV",
    "{0}/{1:02}/{2:02} {3:02}:{4:02}",
    "{0}{1}{2}{3}{4}{0:,}{name}{1:05}{2:e2}{3}",
    "{ruby:冒険:ぼうけん}",
    "{ruby:志:こころざし}",
    "新しい{ruby:魔法:まほう}を使う",
    "{ruby:A:WWWWW} {ruby:AV:To} {ruby:壊れ} {ruby::なし} {ruby:なし:} {ruby:a:{b}}",
]

DRAWN = ["{0}/{1:02}/{2:02} {3:02}:{4:02}", "{4}-{3:,}-{2:05}-{1}-{0}-{1:03}-{name}", "{0}-{1:02}-{2:02} {3:02}.{4:02} {name}", "Now"]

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


def glyph(ch):
    return CHARS.index(ord(ch)) + 1


LIGATURES = [("ffi", "Z"), ("ff", "Q"), ("fi", "X")]
PAIRS = {("A", "V"): -80, ("T", "o"): -60, ("あ", "い"): -100, ("A", " "): -15}
CLASS_PAIRS = {("W", "a"): -40, ("W", "e"): -40, ("Y", "a"): -45, ("Y", "e"): -45}
SECOND_PAIRS = {("L", "T"): (-30, 10), ("T", "T"): (-5, 0)}
KERN_TABLE = {("A", "V"): -50, ("T", "o"): -20}


def coverage1(glyphs):
    return struct.pack(">HH", 1, len(glyphs)) + b"".join(struct.pack(">H", g) for g in glyphs)


def pair_format1(pairs, format2=0):
    firsts = sorted({glyph(a) for a, _ in pairs})
    size = 2 + 2 + (2 if format2 else 0)
    sets = []
    for first in firsts:
        rows = sorted((glyph(b), v) for (a, b), v in pairs.items() if glyph(a) == first)
        body = struct.pack(">H", len(rows))
        for second, v in rows:
            if format2:
                body += struct.pack(">Hhh", second, v[0], v[1])
            else:
                body += struct.pack(">Hh", second, v)
        sets.append(body)
    head = 10 + 2 * len(firsts)
    cov = coverage1(firsts)
    offsets = []
    at = head + len(cov)
    for body in sets:
        offsets.append(at)
        at += len(body)
    out = struct.pack(">HHHHH", 1, head, 4, 4 if format2 else 0, len(firsts)) + b"".join(struct.pack(">H", o) for o in offsets)
    return out + cov + b"".join(sets)


def pair_format2():
    lefts = sorted({glyph("W"), glyph("Y")})
    cov = struct.pack(">HHHHH", 2, 1, lefts[0], lefts[1], 0) if lefts[1] == lefts[0] + 2 else coverage1(lefts)
    class1 = struct.pack(">HHH", 1, lefts[0], lefts[1] - lefts[0] + 1) + b"".join(struct.pack(">H", 1 if g == glyph("W") else 2 if g == glyph("Y") else 0) for g in range(lefts[0], lefts[1] + 1))
    rights = sorted([(glyph("a"), 1), (glyph("e"), 2)])
    class2 = struct.pack(">HH", 2, len(rights)) + b"".join(struct.pack(">HHH", g, g, c) for g, c in rights)
    values = {(1, 1): -40, (1, 2): -40, (2, 1): -45, (2, 2): -45}
    records = b"".join(struct.pack(">hh", 7, values.get((c1, c2), 0)) for c1 in range(3) for c2 in range(3))
    head = 16
    at_cov = head + len(records)
    out = struct.pack(">HHHHHHHH", 2, at_cov, 5, 0, at_cov + len(cov), at_cov + len(cov) + len(class1), 3, 3)
    return out + records + cov + class1 + class2


def lookup(kind, subtables):
    head = 6 + 2 * len(subtables)
    offsets = []
    at = head
    for sub in subtables:
        offsets.append(at)
        at += len(sub)
    return struct.pack(">HHH", kind, 0, len(subtables)) + b"".join(struct.pack(">H", o) for o in offsets) + b"".join(subtables)


def extension(kind, sub):
    return struct.pack(">HHI", 1, kind, 8) + sub


def layout_table(features, lookups):
    scripts = struct.pack(">H4sH", 1, b"DFLT", 8) + struct.pack(">HHHH", 4, 0, 0xFFFF, len(features)) + b"".join(struct.pack(">H", k) for k in range(len(features)))
    feature_tables = []
    for _, indices in features:
        feature_tables.append(struct.pack(">HH", 0, len(indices)) + b"".join(struct.pack(">H", k) for k in indices))
    feature_list = struct.pack(">H", len(features))
    at = 2 + 6 * len(features)
    bodies = b""
    for (tag, _), body in zip(features, feature_tables):
        feature_list += struct.pack(">4sH", tag.encode(), at + len(bodies))
        bodies += body
    feature_list += bodies
    lookup_list = struct.pack(">H", len(lookups))
    at = 2 + 2 * len(lookups)
    bodies = b""
    for body in lookups:
        lookup_list += struct.pack(">H", at + len(bodies))
        bodies += body
    lookup_list += bodies
    head = 10
    return struct.pack(">HHHHH", 1, 0, head, head + len(scripts), head + len(scripts) + len(feature_list)) + scripts + feature_list + lookup_list


def gpos():
    lookups = [lookup(2, [pair_format1(PAIRS)]), lookup(9, [extension(2, pair_format2())]), lookup(2, [pair_format1(SECOND_PAIRS, True)])]
    return layout_table([("kern", [0, 1, 2]), ("mark", [0])], lookups)


def gsub():
    sets = {}
    for text, out in LIGATURES:
        sets.setdefault(glyph(text[0]), []).append(struct.pack(">HH", glyph(out), len(text)) + b"".join(struct.pack(">H", glyph(c)) for c in text[1:]))
    firsts = sorted(sets)
    cov = coverage1(firsts)
    head = 6 + 2 * len(firsts)
    set_bodies = []
    for first in firsts:
        ligs = sets[first]
        body = struct.pack(">H", len(ligs))
        at = 2 + 2 * len(ligs)
        offs = b""
        for lig in ligs:
            offs += struct.pack(">H", at)
            at += len(lig)
        set_bodies.append(body + offs + b"".join(ligs))
    offsets = []
    at = head + len(cov)
    for body in set_bodies:
        offsets.append(at)
        at += len(body)
    sub = struct.pack(">HHH", 1, head, len(firsts)) + b"".join(struct.pack(">H", o) for o in offsets) + cov + b"".join(set_bodies)
    return layout_table([("liga", [1]), ("smcp", [0])], [lookup(1, [struct.pack(">HHh", 1, 6, 1) + coverage1([glyph("a")])]), lookup(7, [extension(4, sub)])])


def kern_table():
    rows = sorted((glyph(a) * 65536 + glyph(b), v) for (a, b), v in KERN_TABLE.items())
    body = struct.pack(">HHHH", len(rows), 0, 0, 0) + b"".join(struct.pack(">Ih", key, v) for key, v in rows)
    sub = struct.pack(">HHH", 0, 6 + len(body), 1) + body
    ignored = struct.pack(">HHH", 0, 6 + len(body), 3) + body
    return struct.pack(">HH", 0, 2) + sub + ignored


def make_font(format, units, extra=None):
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
    return table_dir({"head": head, "hhea": hhea, "hmtx": hmtx, "cmap": cmap, **(extra or {})})


def advance_of(g):
    long_metrics = len(CHARS) + 1 - 3
    g = min(g, long_metrics - 1)
    return 100 + ((g - 1) * 37) % 900


def shaped(run, table_only):
    glyphs = [glyph(c) for c in run]
    codes = [ord(c) for c in run]
    if not table_only:
        at = 0
        while at < len(glyphs):
            for text, out in LIGATURES:
                if glyphs[at:at + len(text)] == [glyph(c) for c in text]:
                    glyphs[at:at + len(text)] = [glyph(out)]
                    codes[at + 1:at + len(text)] = []
                    break
            at += 1
    by_glyph = lambda table: {(glyph(a), glyph(b)): v for (a, b), v in table.items()}
    total = sum(advance_of(g) for g in glyphs)
    skips = 0
    for k in range(1, len(glyphs)):
        if codes[k - 1] >= 0x2E80 or codes[k] >= 0x2E80:
            skips = 0
            continue
        pair = (glyphs[k - 1], glyphs[k])
        if table_only:
            total += by_glyph(KERN_TABLE).get(pair, 0)
            continue
        total += by_glyph(PAIRS).get(pair, 0) + by_glyph(CLASS_PAIRS).get(pair, 0)
        if skips:
            skips = 0
        elif pair in by_glyph(SECOND_PAIRS):
            v1, v2 = by_glyph(SECOND_PAIRS)[pair]
            total += v1 + v2
            skips = 1
    return total


def kerned_reference(template, units, table_only):
    widest = 0
    for line in template.split("\n"):
        runs = re.split(r"\{[^}]*\}", line)
        stars = sum((1000 * (round(float(k) * 1000) if k else 1000) + 500) // 1000 for k in re.findall(r"\{icon:star(?::([0-9.]+))?\}", line))
        total = sum(shaped(run, table_only) for run in runs) * 1000 + stars * units
        widest = max(widest, total)
    return (widest * 2 + units) // (units * 2)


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


def check_drawn(exe, work, paths):
    drawn = work / "drawn.bin"
    drawn.write_bytes(b"\0".join(t.encode() for t in DRAWN))
    for name in ("format12", "layout"):
        native = [l.split() for l in run([str(exe), "drawn", str(paths[name]), str(drawn)]).split("\n") if l.strip()]
        web = {l.split()[1]: int(l.split()[2]) for l in run(["node", str(HERE / "text_width.mjs"), "drawn", str(paths[name]), str(drawn)]).split("\n") if l.strip()}
        measured = {}
        shaped = 0
        for head, id, first, second in native:
            if head == "lost" and id != "0":
                raise SystemExit(f"text-width: {name}: 埋める印を {id} 個落とした")
            if head == "drawn":
                measured[id] = int(first)
                if int(first) != int(second) or int(first) != web[id]:
                    raise SystemExit(f"text-width: {name}: 文言 {DRAWN[int(id)]!r} を測った幅 {first} と埋めた文の幅 (Mac・Windows {second}、Web {web[id]}) が違う")
            if head == "shaped" and int(first) >= 0:
                shaped += 1
                if int(first) != measured[id]:
                    raise SystemExit(f"text-width: {name}: 文言 {DRAWN[int(id)]!r} を測った幅 {measured[id]} と Windows が描く幅 {first} が違う")
        if shaped == 0:
            raise SystemExit(f"text-width: {name}: shaped_width で比べた文言が無い")
    print("text-width drawn: 埋める印 5 個以上の文言で測った幅 = 描く幅 (Mac・Windows・Web)")


MANY_COUNTS = (2100, 4100)


def many_events(lines):
    return sorted(line for line in lines if line.startswith("event "))


def check_many(exe, path, work):
    """文言が 2048 個より多い表: 2048 番より後ろの文言も幅を測り、上限を超えた数を数える (Mac・Windows の measure_words と Web の sendWidths が同じ event)。"""
    outputs = {}
    for count in MANY_COUNTS:
        given = work / f"many-{count}.txt"
        given.write_text(str(count))
        done = subprocess.run([str(exe), "many", str(path), str(given)], capture_output=True, text=True)
        native = done.stdout.split("\n")
        if done.returncode != 0:
            shown = [line for line in native if line.startswith(("width ", "lost "))]
            raise SystemExit(f"text-width: 文言 {count} 個で 2048 番より後ろの文言の幅が前と違う・落とした数が違う ({' / '.join(shown)})")
        web = run(["node", str(HERE / "text_width.mjs"), "many", str(path), str(count)]).split("\n")
        if many_events(native) != many_events(web):
            for a, b in zip(many_events(native), many_events(web)):
                if a != b:
                    print(f"text-width: many {count}: kizu '{a}' != js '{b}'")
                    break
            raise SystemExit(f"text-width: 文言 {count} 個の幅の event が kizu と js で違う")
        warned = any(line.startswith("warn measure_text: 文言が上限") for line in web)
        if warned != (count > 4096):
            raise SystemExit(f"text-width: 文言 {count} 個で Web の上限の警告が {'出た' if warned else '出ない'}")
        over = [line for line in native if line.startswith("layout texts-over")]
        if over != ([f"layout texts-over count={count} max=4096"] if count > 4096 else []):
            raise SystemExit(f"text-width: 文言 {count} 個で layout の検査が上限を超えたと {'言わない' if count > 4096 else '言う'} ({over})")
        width = next(line for line in native if line.startswith("width "))
        lost = next(line for line in native if line.startswith("lost "))
        print(f"text-width many {count}: 2048 番より後ろの幅 = 前の幅 ({width[6:]})、落とした数 {lost[5:]}")
        outputs[count] = [line for line in native if line.strip()]
    return outputs


CROWDED_COUNT = 2800
CROWDED_FONTS = ("layout", "format4", "format12")


def check_crowded(exe, paths, work):
    """文言 2800 個・書体 3 つ: event が Events に入らなくてもフレームに分けて全部届き、埋める印の形が引ける (#189)。"""
    given = work / "crowded.txt"
    given.write_text(str(CROWDED_COUNT))
    fonts = [str(paths[name]) for name in CROWDED_FONTS]
    done = subprocess.run([str(exe), "crowded", fonts[0], str(given), fonts[1], fonts[2]], capture_output=True, text=True)
    native = [line for line in done.stdout.split("\n") if line.strip()]
    shown = [line for line in native if not line.startswith("event ")]
    if done.returncode != 0:
        raise SystemExit(f"text-width: 文言 {CROWDED_COUNT} 個・書体 3 つで、分けて渡した幅が足りない・違う ({' / '.join(shown)})")
    web = [line for line in run(["node", str(HERE / "text_width.mjs"), "crowded", *fonts, str(CROWDED_COUNT)]).split("\n") if line.strip()]
    events = [line for line in native if line.startswith("event ")]
    if events != web:
        for a, b in zip(events, web):
            if a != b:
                print(f"text-width: crowded: kizu '{a}' != js '{b}'")
                break
        raise SystemExit(f"text-width: 文言 {CROWDED_COUNT} 個・書体 3 つの event が kizu と js で違う ({len(events)} と {len(web)} 個)")
    print(f"text-width crowded {CROWDED_COUNT}: {' / '.join(shown)}")
    return native


def check_crowded_windows(host, outputs):
    got = subprocess.run(["ssh", host, "kega-text-width.exe crowded kega-text-width.ttf kega-text-width-crowded.txt kega-text-width-2.ttf kega-text-width-3.ttf"], check=True, capture_output=True, text=True).stdout
    lines = [line.strip() for line in got.splitlines() if line.strip()]
    if lines != outputs:
        raise SystemExit(f"text-width: 文言 {CROWDED_COUNT} 個・書体 3 つの event と幅が Windows と Mac で違う")
    print(f"text-width crowded {CROWDED_COUNT}: Windows ({host}) の event と幅 = Mac")


def check_many_windows(kizu, package, work, path, outputs, crowded, paths):
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
    exe = work / "text-width.exe"
    subprocess.run([kizu, "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    names = ["kega-text-width.exe", "kega-text-width.ttf"] + [f"kega-text-width-{count}.txt" for count in MANY_COUNTS]
    names += ["kega-text-width-crowded.txt", "kega-text-width-2.ttf", "kega-text-width-3.ttf"]
    for count in MANY_COUNTS:
        (work / f"many-{count}.txt").write_text(str(count))
    sources = [exe, path] + [work / f"many-{count}.txt" for count in MANY_COUNTS]
    sources += [work / "crowded.txt", paths[CROWDED_FONTS[1]], paths[CROWDED_FONTS[2]]]
    try:
        for source, name in zip(sources, names):
            subprocess.run(["scp", "-q", str(source), f"{host}:{name}"], check=True)
        for count in MANY_COUNTS:
            got = subprocess.run(["ssh", host, f"kega-text-width.exe many kega-text-width.ttf kega-text-width-{count}.txt"], check=True, capture_output=True, text=True).stdout
            lines = [line.strip() for line in got.splitlines() if line.strip()]
            if lines != outputs[count]:
                raise SystemExit(f"text-width: 文言 {count} 個の event と幅が Windows と Mac で違う")
            print(f"text-width many {count}: Windows ({host}) の event と幅 = Mac")
        check_crowded_windows(host, crowded)
    finally:
        subprocess.run(["ssh", host, "del " + " ".join(names)], capture_output=True)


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
            "layout": make_font(12, 1000, {"GPOS": gpos(), "GSUB": gsub(), "kern": kern_table()}),
            "kern-table": make_font(4, 2048, {"kern": kern_table()}),
        }
        for name, data in fonts.items():
            (work / f"{name}.ttf").write_bytes(data)
        paths = {name: work / f"{name}.ttf" for name in fonts}
        for name, system in (("mac-system", "/System/Library/Fonts/ヒラギノ角ゴシック W9.ttc"), ("mac-latin", "/System/Library/Fonts/Supplemental/Arial.ttf")):
            if Path(system).is_file():
                paths[name] = Path(system)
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
        check_drawn(exe, work, paths)
        many = check_many(exe, paths["layout"], work)
        crowded = check_crowded(exe, paths, work)
        if "--windows" in sys.argv:
            check_many_windows(kizu, package, work, paths["layout"], many, crowded, paths)
        for name, units in (("layout", 1000), ("kern-table", 2048)):
            got = {l.split()[1]: int(l.split()[2]) for l in run([str(exe), "font", str(paths[name]), str(templates)]).split("\n") if l.startswith("text ")}
            for id in range(9, 13):
                want = kerned_reference(TEMPLATES[id], units, name == "kern-table")
                if got[str(id)] != want:
                    raise SystemExit(f"text-width: {name} の文言 {id} の幅が {got[str(id)]} (合字と組の詰めを数えると {want})")
        sys_got = {l.split()[1]: int(l.split()[2]) for l in run([str(exe), "system", "-", str(templates)]).split("\n") if l.startswith("text ")}
        if sys_got["15"] != 2000 or sys_got["16"] != 1500 or sys_got["17"] != 8000:
            raise SystemExit(f"text-width: ruby system widths unexpected: 15={sys_got['15']} 16={sys_got['16']} 17={sys_got['17']}")
        native = normalized(run([str(exe), "system", "-", str(templates)]).split("\n"), True)
        web = normalized(run(["node", str(HERE / "text_width.mjs"), "-", str(templates), icons]).split("\n"), True)
        if native != web:
            raise SystemExit("text-width: 見積もりの幅が kizu と js で違う")
        if shutil.which("luau"):
            no_icons = [re.sub(r"\{icon:(star|wide|1:)[^}]*\}", "", t) for t in TEMPLATES[:15]]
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
            ruby_luau = {l.split()[1]: int(l.split()[2]) for l in luau_lines(work, TEMPLATES[15:]) if l.startswith("text ")}
            if ruby_luau["0"] != 2000 or ruby_luau["1"] != 1000 or ruby_luau["2"] != 8000:
                raise SystemExit(f"text-width: Luau ruby widths unexpected: {ruby_luau}")
        else:
            print("text-width: luau が無いので Roblox の分は飛ばす")
        print(f"text-width ok ({', '.join(paths)})")


if __name__ == "__main__":
    main()
