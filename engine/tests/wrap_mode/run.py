#!/usr/bin/env python3
"""Verify set_wrap_mode (1: break only at spaces, 2: also split a word that alone is wider than the box), set_line_trim
(draw each line only up to the last whole character inside the box) and measure_lines (the count of lines the host draws).

1. lines: main.kizu lays out Japanese and English texts (long runs without spaces, placeholders, an icon, newlines,
   set_break_middle, raw_text, set_line_step with set_clip, set_text_picture) in every mode, with and without trimming, with
   the estimated widths and with a made-up font (tools of engine/tests/text_width.py). For each text it prints
   measure_lines from the game's TextWidths and the lines the Mac and Windows hosts draw (fill_text_holes + text_lines_with)
   and fails when they differ. web.mjs prints the same from the wasm measure_lines fed by engine/web/font-widths.js and from
   engine/web/overlay.js (countedLines); the outputs must be the same byte for byte. Some lines are also checked against
   what the modes promise (spaces only, split long words, trimmed width). With luau on PATH, the game side of
   measure_lines is also converted to Luau (tools/luau/kizu2luau.py) and must count the same lines as native.
2. shot: the Mac shots, Chrome and WebKit (engine/web/overlay.js) and, with --windows, the Windows shots on the Windows
   machine over ssh (KEGA_WIN_HOST, default mywin) draw 7 texts (6 Japanese, 1 English). The bands of lit rows in each text's box must be as many
   as measure_lines (the clipped text: the lines inside its clip), trimmed texts must stay inside their box and the
   untrimmed space-only text must run out of it. KEGA_WRAP_MODE_KEEP=<dir> keeps the PNGs."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
import text_width  # noqa: E402

W, H = 1280, 720
S = H / 1000
BOXES = {10: (40, 1700, 50, 170), 11: (40, 700, 240, 360), 12: (40, 700, 470, 820), 13: (940, 1700, 175, 355), 14: (940, 1700, 385, 448), 15: (940, 1700, 455, 800), 16: (940, 1700, 800, 980)}
RIGHT = {10: 460, 11: 460, 13: 1360, 14: 1360, 15: 1360}
TRIMMED = {11, 14, 15}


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


def fail(message):
    sys.exit(f"wrap_mode: {message}")


def same(label, got, want):
    if got == want:
        return
    for k, (a, b) in enumerate(zip(got, want)):
        if a != b:
            fail(f"{label} の {k + 1} 行目が違う:\n  {a}\n  {b}")
    fail(f"{label} の行の数が違う ({len(got)} と {len(want)})")


def parse(lines):
    out = {}
    for line in lines:
        if line.startswith("lines "):
            head, *parts = line.split("|")
            _, key, count = head.split(" ")
            out[int(key)] = (int(count), parts)
    return out


def promises(lines):
    def check(key, want, label):
        got = lines[key][1]
        if got != want:
            fail(f"{label} (字 {key}): {got} が {want} でない")

    check(4, ["ボタンを押すと扉が開き、次の部屋へ進めます。", "敵を倒すと宝箱が出てきて、中から鍵が見つかることがあります。"], "空白でだけ分ける")
    check(6, ["ボタンを押すと扉が開", "敵を倒すと宝箱が出て"], "空白でだけ分けて切り詰める")
    check(8, ["ボタンを押すと扉が開", "き、次の部屋へ進めま", "す。", "敵を倒すと宝箱が出て", "きて、中から鍵が見つ", "かることがあります。"], "長い語だけ字で分ける")
    check(24, ["Supercalifragilisticexpialidocious", "words are long"], "英語を空白でだけ分ける")
    check(32, ["Supercalifragili", "sticexpialidocio", "us words are long"], "英語の長い語を字で分ける")
    check(40, ["空白の無いとても長い日本語の文はどこで分けるのでしょうか"], "空白の無い日本語は 1 行")
    if len(lines[0][1]) <= 2:
        fail("分け方 0 (今と同じ) の日本語が字ごとに分かれていない")
    for key, (count, parts) in lines.items():
        if count != len(parts):
            fail(f"字 {key} の measure_lines {count} が host の行 {len(parts)} と違う")


def build(kizu, package, out, env=None, triple=None):
    command = [kizu, "build", "--target", "native", "-o", str(out), str(package)]
    if triple:
        command[4:4] = ["--triple", triple]
    done = subprocess.run(command, env=env, capture_output=True, text=True)
    if done.returncode != 0:
        fail(f"build が落ちた:\n{done.stderr}")


def lit(pixels, order, x, y):
    at = (y * W + x) * 4
    if order == "bgra":
        b, g, r = pixels[at], pixels[at + 1], pixels[at + 2]
    else:
        r, g, b = pixels[at], pixels[at + 1], pixels[at + 2]
    return r > 150 and g > 150 and b > 150


def measure_box(pixels, order, box):
    x0, x1, y0, y1 = (round(v * S) for v in box)
    rows = []
    right = -1
    for y in range(y0, min(y1, H)):
        found = False
        for x in range(x0, min(x1, W)):
            if lit(pixels, order, x, y):
                found = True
                right = max(right, x)
        rows.append(found)
    bands = 0
    gap = 99
    for found in rows:
        if found:
            if gap >= 4:
                bands += 1
            gap = 0
        else:
            gap += 1
    return bands, right


def check_shot(path, order, counted, label):
    pixels = Path(path).read_bytes()
    if len(pixels) != W * H * 4:
        fail(f"{label}: 絵の大きさが違う ({len(pixels)} バイト)")
    found = {}
    for key, box in BOXES.items():
        bands, right = measure_box(pixels, order, box)
        found[key] = bands
        want = counted[key]
        if key == 15:
            step, middle, top, bottom = 64, 620, 460, 588
            centres = [middle - (want - 1) * step / 2 + k * step for k in range(want)]
            want = sum(1 for c in centres if top <= c <= bottom)
        if key != 12 and bands != want:
            fail(f"{label}: 字 {key} の行の帯が {bands} 本で、measure_lines の {want} と違う")
        if key in TRIMMED and right > RIGHT[key] * S + 2:
            fail(f"{label}: 切り詰めた字 {key} が箱の右 ({RIGHT[key] * S:.0f} 画素) を越えて {right} 画素まで描いた")
        if key == 10 and right <= RIGHT[key] * S + 20:
            fail(f"{label}: 切り詰めない字 10 が箱をはみ出していない ({right} 画素)")
    if found[12] <= found[10]:
        fail(f"{label}: 分け方 0 の日本語 ({found[12]} 行) が空白でだけ分けた字 ({found[10]} 行) より多く分かれていない")
    print(f"{label}: 行の帯 {' '.join(f'{k}={v}' for k, v in found.items())}")
    return found


def drop_native(found):
    return {k: v for k, v in found.items() if k != 12}


def keep_raw(file, label, order):
    keep = os.environ.get("KEGA_WRAP_MODE_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    Path(keep).mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", f"{W}x{H}", "-i", str(file), str(Path(keep) / f"{label}.png")], check=True)


def counted_of(lines):
    out = {}
    for line in lines:
        if line.startswith("shot "):
            _, key, count = line.split(" ")
            out[int(key)] = int(count)
    return out


def luau(kizu, exe, package, work):
    if not shutil.which("luau"):
        print("wrap_mode: luau が無いので Luau の measure_lines は飛ばした")
        return
    events = [line.split()[1:] for line in subprocess.run([str(exe), "events"], check=True, capture_output=True, text=True).stdout.splitlines() if line.startswith("event ")]
    values = ", ".join(v for e in events for v in e)
    (package / "src/events.kizu").write_text(
        f"pub fn luau_events() -> [{len(events) * 4}]i64 {{\n    return [{len(events) * 4}]i64{{ {values} }};\n}}\n\n"
        f"pub fn luau_event_count() -> i64 {{\n    return {len(events)};\n}}\n"
    )
    probe = work / "probe-events"
    build(kizu, package, probe)
    native = subprocess.run([str(probe), "probe"], check=True, capture_output=True, text=True).stdout.strip()
    ir = work / "probe.ir"
    with ir.open("w") as out:
        subprocess.run([kizu, "ir", str(package)], check=True, stdout=out)
    module = work / "probe.luau"
    subprocess.run(["python3", str(ROOT / "tools/luau/kizu2luau.py"), str(ir), "--root", "probe::luau_probe", "-o", str(module)], check=True, capture_output=True)
    harness = work / "harness.luau"
    harness.write_text("local M = (function()\n" + module.read_text() + "\nend)()\nprint(M.luau_probe())\n")
    got = subprocess.run(["luau", str(harness)], check=True, capture_output=True, text=True).stdout.strip()
    if got != native:
        fail(f"Luau の measure_lines ({got}) が native ({native}) と違う")
    print(f"wrap_mode: Luau に変換した measure_lines が native と同じ ({len(events)} 個の幅のイベント、和 {native})")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-wrap-mode-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        shutil.copy(HERE / "events.kizu", package / "src/events.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        font = work / "font.ttf"
        font.write_bytes(text_width.make_font(4, 1000))
        exe = work / "probe"
        build(kizu, package, exe)
        native = subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout.splitlines()
        native_font = subprocess.run([str(exe), "font", str(font)], check=True, capture_output=True, text=True).stdout.splitlines()
        promises(parse(native))
        for key, (count, parts) in parse(native_font).items():
            if count != len(parts):
                fail(f"書体の字 {key} の measure_lines {count} が host の行 {len(parts)} と違う")
        dist = work / "web"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist / "dist"), str(package)], check=True, capture_output=True)
        web = subprocess.run(["node", str(HERE / "web.mjs"), str(dist / "dist")], check=True, capture_output=True, text=True).stdout.splitlines()
        same("Web と Mac (見積もりの幅)", web, native)
        web_font = subprocess.run(["node", str(HERE / "web.mjs"), str(dist / "dist"), str(font)], check=True, capture_output=True, text=True).stdout.splitlines()
        same("Web と Mac (書体の幅)", web_font, native_font)
        print(f"wrap_mode: {len(parse(native))} 個の字の行が Mac・Web と measure_lines で同じ (見積もりの幅と書体の幅)")
        luau(kizu, exe, package, work)
        counted = None
        mac = None
        if sys.platform == "darwin":
            shot = work / "mac.raw"
            done = subprocess.run([str(exe), str(shot)], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("wrap_mode: GPU が無いので Mac の shot は飛ばした")
            else:
                counted = counted_of(done.stdout.splitlines())
                keep_raw(shot, "mac", "bgra")
                mac = check_shot(shot, "bgra", counted, "mac shot")
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_exe = work / "wrap-mode.exe"
            build(kizu, package, win_exe, env=env, triple="x86_64-w64-windows-gnu")
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(win_exe), str(font), f"{host}:"], check=True)
            win = work / "win.raw"
            try:
                text = lambda *args: subprocess.run(["ssh", host, " ".join(["wrap-mode.exe", *args])], check=True, capture_output=True, timeout=180).stdout.decode().replace("\r\n", "\n").splitlines()
                same("Windows と Mac (見積もりの幅)", text(), native)
                same("Windows と Mac (書体の幅)", text("font", "font.ttf"), native_font)
                shot_lines = text("wrap-mode.raw")
                subprocess.run(["scp", "-q", f"{host}:wrap-mode.raw", str(win)], check=True)
            finally:
                subprocess.run(["ssh", host, "del wrap-mode.exe wrap-mode.raw font.ttf"], check=False)
            keep_raw(win, "windows", "bgra")
            win_found = check_shot(win, "bgra", counted_of(shot_lines), "windows shot")
            if mac is not None and drop_native(win_found) != drop_native(mac):
                fail(f"Windows と Mac で行の帯が違う ({win_found} と {mac})")
        if "--no-web" in sys.argv:
            return
        page = work / "page"
        page.mkdir()
        shutil.copytree(dist / "dist", page / "dist")
        shutil.copy(HERE / "browser.html", page)
        shutil.copytree(ROOT / "engine/web", page / "engine")
        if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
            command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(page)]
        else:
            command = ["node", str(HERE / "browser.cjs"), str(page)]
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("wrap_mode: playwright-core が無い (kugi が無い) ので Web の絵は飛ばした")
            return
        shots = work / "web-shots"
        command.append(str(shots))
        subprocess.run(command, timeout=300, check=True, cwd=ROOT)
        for browser in sorted(p.name for p in shots.iterdir()):
            browser_counted = counted_of((shots / browser / "counted.txt").read_text().splitlines())
            if counted is not None and browser_counted != counted:
                fail(f"{browser} の measure_lines ({browser_counted}) が Mac ({counted}) と違う")
            keep_raw(shots / browser / "shot.raw", browser, "rgba")
            found = check_shot(shots / browser / "shot.raw", "rgba", browser_counted, browser)
            if mac is not None and drop_native(found) != drop_native(mac):
                fail(f"{browser} と Mac で行の帯が違う ({found} と {mac})")


if __name__ == "__main__":
    main()
