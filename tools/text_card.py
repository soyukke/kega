"""字の置き方を確かめる絵 (engine の text_card) を撮って、数字が箱の縦のまん中にあるかを測る。

  python3 tools/text_card.py <ゲーム> <headless> [--web]

text_card は暗い地に灰色の箱を 4 つ並べ、それぞれのまん中 (同じ y) に白い数字を置く。上の段には輪のゲージ (engine::gauge) を 3 つ置く。ここでは画素から箱 (輪) と数字の縦の範囲を
探し、数字のまん中と箱 (輪) のまん中の差が字の大きさ (箱の高さ / 1.8) の TOLERANCE 倍 (小さい字では 1 画素) を超えたら落とす。
既定は headless の card (Mac か Windows の shot)、--web は Chrome の Web (engine/web/card.html。ゲームの main.js・three.js・模型・wasm は読まず、
書体は node で wasm から聞いて (engine/tests/web_font.mjs) URL で渡し、overlay.js で描く) を見る。
ゲームが text_card を使っていなければ飛ばす。Chrome の場所は環境変数 CHROME (無ければ macOS の Google Chrome)。
"""

import functools
import json
import http.server
import os
import re
import struct
import subprocess
import sys
import tempfile
import threading
import urllib.parse
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chrome import chrome_binary, chrome_headless_args  # noqa: E402
from games import game_dir, named  # noqa: E402

TOLERANCE = 0.05
BOX = (96, 96, 96)


def read_png(path):
    data = Path(path).read_bytes()
    at = 8
    chunks = []
    width = height = kind = 0
    while at < len(data):
        length, name = struct.unpack(">I4s", data[at : at + 8])
        body = data[at + 8 : at + 8 + length]
        if name == b"IHDR":
            width, height, depth, kind, _, _, interlace = struct.unpack(">IIBBBBB", body)
            if depth != 8 or kind not in (2, 6) or interlace != 0:
                raise SystemExit(f"{path}: 8 bit の RGB か RGBA の PNG だけを読む")
        elif name == b"IDAT":
            chunks.append(body)
        at += 12 + length
    raw = zlib.decompress(b"".join(chunks))
    step = 4 if kind == 6 else 3
    row = width * step
    rows = []
    previous = bytearray(row)
    at = 0
    for _ in range(height):
        method = raw[at]
        line = bytearray(raw[at + 1 : at + 1 + row])
        at += 1 + row
        for i in range(row):
            left = line[i - step] if i >= step else 0
            up = previous[i]
            corner = previous[i - step] if i >= step else 0
            if method == 1:
                line[i] = (line[i] + left) & 255
            elif method == 2:
                line[i] = (line[i] + up) & 255
            elif method == 3:
                line[i] = (line[i] + (left + up) // 2) & 255
            elif method == 4:
                p = left + up - corner
                pa, pb, pc = abs(p - left), abs(p - up), abs(p - corner)
                line[i] = (line[i] + (left if pa <= pb and pa <= pc else up if pb <= pc else corner)) & 255
        rows.append([tuple(line[x * step : x * step + 3]) for x in range(width)])
        previous = line
    return rows


def measure(rows):
    height = len(rows)
    width = len(rows[0])
    near = lambda c: all(abs(c[k] - BOX[k]) <= 12 for k in range(3))
    split = int(height * 0.35)
    columns = [any(near(rows[y][x]) for y in range(split, height, 2)) for x in range(width)]
    runs = []
    x = 0
    while x < width:
        if columns[x]:
            start = x
            while x < width and columns[x]:
                x += 1
            if x - start >= 8:
                runs.append((start, x))
        x += 1
    found = []
    for left, right in runs:
        middle = (left + right) // 2
        box_rows = [y for y in range(split, height) if near(rows[y][left + 2]) or near(rows[y][right - 3])]
        if not box_rows:
            continue
        top, bottom = min(box_rows), max(box_rows)
        ink = [y for y in range(top, bottom + 1) if any(sum(rows[y][x]) > 3 * 176 for x in range(left, right))]
        if not ink:
            continue
        size = (bottom - top + 1) / 1.8
        offset = ((min(ink) + max(ink)) / 2 - (top + bottom) / 2) / size
        found.append((round(size), offset, middle))
    return found


def ring_pixel(c):
    r, g, b = c
    return (b > 180 and r < 120 and g < 170) or (r > 200 and 120 < g < 220 and b < 110)


def measure_rings(rows):
    height = len(rows)
    width = len(rows[0])
    split = int(height * 0.35)
    columns = [any(ring_pixel(rows[y][x]) for y in range(0, split)) for x in range(width)]
    found = []
    x = 0
    while x < width:
        if not columns[x]:
            x += 1
            continue
        left = x
        while x < width and columns[x]:
            x += 1
        right = x
        if right - left < 8:
            continue
        ring_rows = [y for y in range(split) if any(ring_pixel(rows[y][k]) for k in range(left, right))]
        top, bottom = min(ring_rows), max(ring_rows)
        ink = [
            y for y in range(top, bottom + 1)
            if any(min(rows[y][k]) > 200 for k in range(left, right))
        ]
        if not ink:
            continue
        size = (bottom - top + 1) / 2.3 * 0.714
        offset = ((min(ink) + max(ink)) / 2 - (top + bottom) / 2) / size
        found.append((round(size), offset, (left + right) // 2))
    return found


def judge(host, path):
    rows = read_png(path)
    found = measure(rows)
    rings = measure_rings(rows)
    if len(found) != 4 or len(rings) != 3:
        print(f"text: {host} の絵から箱を 4 つ・輪を 3 つ読めない (箱 {len(found)}・輪 {len(rings)}。{path})")
        return False
    ok = True
    for size, offset, _ in rings:
        good = abs(offset) * size <= max(TOLERANCE * size, 1.0)
        ok = ok and good
        print(f"text: {host} 輪のまん中の字 {size}px: 数字のまん中は輪のまん中から {offset:+.3f} {'ok' if good else 'ずれ'}")
    for size, offset, _ in found:
        good = abs(offset) * size <= max(TOLERANCE * size, 1.0)
        mark = "ok" if good else "ずれ"
        ok = ok and good
        print(f"text: {host} 字の大きさ {size}px: 数字のまん中は箱のまん中から {offset:+.3f} (字の大きさを 1 として) {mark}")
    return ok


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def chrome(url, *extra):
    with tempfile.TemporaryDirectory() as profile:
        return subprocess.run(
            chrome_headless_args(
                chrome_binary(),
                "--disable-gpu",
                "--window-size=1280,720",
                "--hide-scrollbars",
                "--no-first-run",
                f"--user-data-dir={profile}",
                "--virtual-time-budget=60000",
                *extra,
                url,
            ),
            capture_output=True, text=True, timeout=180,
        )


def web_font(web):
    probe = Path(__file__).resolve().parent.parent / "engine" / "tests" / "web_font.mjs"
    done = subprocess.run(["node", str(probe), str(web / "dist")], capture_output=True, text=True, timeout=180)
    if done.returncode != 0:
        print(f"text: wasm から書体を聞けなかった: {done.stderr.strip()[-400:]}")
        return None
    return json.loads(done.stdout or "{}")


class CardServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True


def web_shot(web, out):
    font = web_font(web)
    if font is None:
        return False
    if font and not (web / "fonts" / font["file"]).exists():
        print(f"text: ゲームの書体 {web / 'fonts' / font['file']} が無い")
        return False
    query = "?" + urllib.parse.urlencode(font) if font else ""
    handler = functools.partial(Quiet, directory=str(web))
    server = CardServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/engine/card.html{query}"
    try:
        chrome(url, f"--screenshot={out}")
        need_dom = not Path(out).exists()
        if not need_dom:
            rows = read_png(out)
            need_dom = len(measure(rows)) != 4 or len(measure_rings(rows)) != 3
        if need_dom:
            found = re.search(r"<title>(.*?)</title>", chrome(url, "--dump-dom").stdout, re.S)
            title = found.group(1) if found else "(頁が開けない)"
            if title == "card":
                title = "頁の script が終わらなかった (書体を待ちきれないか、overlay.js が止まった)"
            if title != "card ok":
                print(f"text: Web の card.html が絵まで届かなかった: {title}")
                return False
    finally:
        server.shutdown()
    if not Path(out).exists():
        print("text: Web の絵が撮れなかった")
        return False
    return True


def main():
    web_only = sys.argv[3:] == ["--web"]
    if len(sys.argv) != 3 and not web_only:
        raise SystemExit(__doc__)
    game = named(sys.argv[1])
    headless = sys.argv[2]
    root = game_dir(game)
    if not any("text_card" in f.read_text(encoding="utf-8") for f in (root / "src").rglob("*.kizu")):
        print("text: ゲームが engine::text_card を使っていないので飛ばす (hello が見本)")
        return
    out = Path(f"{headless}-card")
    out.mkdir(parents=True, exist_ok=True)
    native = out / "native.png"
    web = root / "web"

    def run_native():
        native.unlink(missing_ok=True)
        subprocess.run([headless, "card", str(native)], capture_output=True)
        if native.exists():
            return judge("native", native)
        print(f"text: headless の card が絵を書かなかった ({headless} card {native})")
        return False

    def run_web():
        if not (web / "index.html").exists():
            print("text: Web の入口が無いので飛ばす")
            return True
        if not (web / "dist" / "app.wasm").exists() or not (web / "engine" / "card.html").exists():
            print("text: Web の card.html を撮るには Web の build が要る")
            return False
        if not Path(chrome_binary()).exists():
            print("text: Web の card.html を撮るには Chrome が要る (kugi sync または CHROME=<Chrome の場所>)")
            return False
        shot = out / "web.png"
        shot.unlink(missing_ok=True)
        if web_shot(web, shot):
            return judge("web", shot)
        return False

    ok = run_web() if web_only else run_native()
    if not ok:
        raise SystemExit(f"text: 落ちた (理由は上の行。絵は {out})。y は数字と大文字の高さのまん中に来るはず")


if __name__ == "__main__":
    main()
