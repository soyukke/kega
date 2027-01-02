#!/usr/bin/env python3
"""Verify event_music and the late layers on the Web host, without sound.

offline: engine/web/audio.js renders in an OfflineAudioContext (Chrome, and WebKit when kugi pins it), driven frame by
frame, and the position it reports is compared with the position heard in the rendered samples (ramps.py): speed glides
and loops, a layer that finishes loading while the song plays, and changes at the bar.
live: hello's Web build with watch_music added runs in a muted Chrome: the song loads late, the page stalls, starting
the game cuts the song, the AudioContext waits for the first click; a build without the call gets no event_music at all;
a hidden page stops the clock with the sound and goes on from the same place (Chrome, and WebKit when kugi pins it).
Skipped when playwright-core is missing."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from ramps import apart, where, write_ramps  # noqa: E402
from run import find_kizu  # noqa: E402

MUSIC_CALL = "    engine::music(var app.frame.sound, song_theme(), false);\n"
WATCHED_CALL = """    engine::watch_music(var app.frame.sound);
    if app.screen == screen_game() {
        engine::cut_music(var app.frame.sound);
        engine::music(var app.frame.sound, -1, false);
    } else {
        engine::music(var app.frame.sound, song_theme(), false);
    }
"""
THEME_MS = 4000


def node():
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        return ["kugi", "exec", "--", "node"]
    return ["node"]


def build_hello(work, site, watching):
    game = work / "games" / site.name
    shutil.copytree(ROOT / "games/hello", game, ignore=shutil.ignore_patterns("dist", "engine"))
    if watching:
        app = game / "src/game/app.kizu"
        text = app.read_text()
        if text.count(MUSIC_CALL) != 1:
            raise SystemExit("music-clock web: hello の music を呼ぶ行が変わった")
        app.write_text(text.replace(MUSIC_CALL, WATCHED_CALL))
    subprocess.run([find_kizu(), "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", str(site / "dist"), str(game)], check=True)
    for name in ["index.html", "main.js"]:
        shutil.copy(game / "web" / name, site)
    shutil.copytree(game / "web/audio", site / "audio")
    shutil.copytree(ROOT / "engine/web", site / "engine")
    for name in ["texts.txt", "images.txt"]:
        (site / "engine" / name).write_text("")


def turns(rows):
    return [b[0] for a, b in zip(rows, rows[1:]) if a[1] != b[1]]


def compare(rows, quiet):
    """The most the reported position is off the heard one (ms), over the rows outside the quiet spans."""
    worst, seen = 0.0, 0
    for t, song, ms, value in rows:
        if any(a <= t < b for a, b in quiet):
            continue
        got = where(value)
        if song < 0:
            if abs(value) > 0.002:
                return f"{t:.3f} 秒: 鳴っていないと知らせたのに音がある ({value:.3f})", seen
            continue
        if got is None or got[0] != song:
            return f"{t:.3f} 秒: 曲 {song} と知らせたが、聞こえたのは {got} ({value:.3f})", seen
        worst = max(worst, apart(ms, got[1]))
        seen += 1
    return worst, seen


def check_offline(name, takes, failed):
    join = 78 / 60
    for scene, quiet, songs, least in [("speed", [], [-1, 0], 340), ("late", [(0, join + 2.1)], [-1, 0], 90), ("bar", None, [-1, 0, 1, -1], 200)]:
        rows = takes[scene]
        order = [rows[0][1]] + [b[1] for a, b in zip(rows, rows[1:]) if a[1] != b[1]]
        if quiet is None:
            quiet = [(t, t + 0.34) for t in turns(rows)[1:]]
        worst, seen = compare(rows, quiet)
        ok = not isinstance(worst, str) and worst <= 3 and seen >= least and order == songs
        said = worst if isinstance(worst, str) else f"知らせた位置と聞こえた位置の差 最大 {worst:.2f} ms ({seen} コマ)"
        print(f"music-clock web {name} {scene}: {said}、曲 {order}{'' if ok else ' ← 落ちた'}")
        if not ok:
            failed.append(f"{name} {scene}")


def true_to_context(rows, start):
    return max((min(gap := abs(ms - (now - start * 1000) % THEME_MS), THEME_MS - gap) for _, ms, _, now in rows), default=0)


def check_live(live, failed):
    late = live["late"]
    rows = late["rows"]
    at = late["stalledAt"]
    before, after = rows[at - 1], rows[at]
    off = true_to_context(rows, late["starts"][0])
    ok = rows[0][0] == 0 and rows[0][1] < 400 and off <= 2
    print(f"music-clock web live 遅れて読めた曲: 知らせの始まり {rows[0][1]} ms (ゲームに渡した時間は {rows[0][2]:.0f} ms)、鳴っている位置との差 最大 {off:.1f} ms{'' if ok else ' ← 落ちた'}")
    if not ok:
        failed.append("live late")
    jump, given = after[1] - before[1], after[2] - before[2]
    ok = jump % THEME_MS >= 1400 and given <= 200
    print(f"music-clock web live 1.5 秒止まった画面: ゲームに渡した時間 {given:.0f} ms、知らせた位置は {jump % THEME_MS} ms 進んだ{'' if ok else ' ← 落ちた'}")
    if not ok:
        failed.append("live stall")
    ended = [song for song, *_ in late["ended"]]
    ok = ended.count(-1) == 1 and ended[-1] == -1
    print(f"music-clock web live cut_music の後: 鳴っていない知らせ {ended.count(-1)} 個{'' if ok else ' ← 落ちた'}")
    if not ok:
        failed.append("live cut")
    locked = live["locked"]
    quiet = locked["before"]
    off = true_to_context(locked["rows"], locked["starts"][0])
    ok = quiet["state"] == "suspended" and quiet["starts"] and quiet["rows"] == [] and locked["rows"][0][:1] == [0] and locked["rows"][0][1] < 400 and off <= 2
    print(f"music-clock web live 最初の操作の前: {quiet['micros']:.0f} ms 遊んで知らせ {len(quiet['rows'])} 個、操作の後の始まり {locked['rows'][0][1]} ms、差 最大 {off:.1f} ms{'' if ok else ' ← 落ちた'}")
    if not ok:
        failed.append("live locked")
    plain = live["plain"]
    ok = plain["rows"] == [] and plain["state"] == "running" and len(plain["starts"]) == 1
    print(f"music-clock web live watch_music を呼ばないゲーム: 知らせ {len(plain['rows'])} 個{'' if ok else ' ← 落ちた'}")
    if not ok:
        failed.append("live plain")
    for name, hidden in live["hidden"].items():
        rows, at = hidden["rows"], hidden["coveredAt"]
        (stopped, first), (still, second), (again, _) = hidden["heard"]
        off = true_to_context(rows, hidden["starts"][0])
        jump = (rows[at][1] - rows[at - 1][1]) % THEME_MS
        ok = [stopped, still, again] == ["suspended", "suspended", "running"] and first == second and jump <= 200 and off <= 2 and all(song == 0 for song, *_ in rows)
        print(f"music-clock web live {name} 1 秒隠れた頁: 時計は {(second - first) * 1000:.0f} ms 進み ({stopped})、戻った後の位置は {jump} ms 先、差 最大 {off:.1f} ms{'' if ok else ' ← 落ちた'}")
        if not ok:
            failed.append(f"live hidden {name}")


def main():
    if subprocess.run(node() + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("music-clock web: playwright-core が無い (kugi が無い) ので飛ばした")
        return
    with tempfile.TemporaryDirectory(prefix="kega-music-clock-web-") as tmp:
        work = Path(tmp).resolve()
        root = work / "site"
        root.mkdir()
        shutil.copy(HERE / "web.html", root / "clock.html")
        shutil.copy(ROOT / "engine/web/audio.js", root)
        write_ramps(root / "audio")
        shutil.copytree(ROOT / "engine/kizu", work / "engine/kizu")
        for name in ["watching", "plain"]:
            (root / name).mkdir()
            build_hello(work, root / name, name == "watching")
        out = work / "out.json"
        subprocess.run(node() + [str(HERE / "web.cjs"), str(root), str(out)], cwd=ROOT, timeout=600, check=True)
        result = json.loads(out.read_text())
        failed = []
        for name, takes in result["offline"].items():
            check_offline(name, takes, failed)
        check_live(result["live"], failed)
        if failed:
            raise SystemExit("music-clock web: 落ちた: " + "、".join(failed))


if __name__ == "__main__":
    main()
