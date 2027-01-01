"""画面に重ねる物 (Overlay) の字と絵が重なっていないか・画面の外へ出ていないかを、状態ごとの初めの画面で確かめる。

  python3 tools/layout.py <ゲーム> <headless>

状態は states.json の runs を headless で流した行 (tools/states.py と同じ) から読み、機械の状態ごとに初めて入った tick
(shot_delay を足す) と、タイトル (入力列 title の tick 0) を見る。見るのはゲームの headless の
`layout <入力列> <tick> <横の幅>` (engine の layout_report。幅は画面の高さを 1000 とした単位) が出す行:

    layout overlap key=<番号> text='<字>' key=<番号> image=<絵の番号>   字と字・字と絵が重なった
    layout outside key=<番号> text='<字>'                                字か絵が画面の外へ出た
    layout texts-over count=<文言の数> max=<上限>                         文言が字の幅の表 (max_measured_texts) より多く、後ろの幅を測れない

横の幅は games/<ゲーム>/verify.json の "layout": {"aspects": [1778, 563]} (無ければ 1778 だけ。縦長の画面で遊べるゲームは足す)。
言語は同じ所の "languages": ["ja", "en"] (headless を KEGA_LANG=<言語> で流す。字の幅と言語ごとの絵が変わる)。無ければ手元の言語だけ。
重ねてよい物は、ゲームが engine::allow_overlap で印を付ける。ゲームが layout_report を使っていなければ飛ばす。
"""

import concurrent.futures
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from games import game_dir, given, named  # noqa: E402
from machines import load_config  # noqa: E402
from states import read  # noqa: E402


def places(game, headless):
    cached = os.environ.get("KEGA_STATES_FILE")
    if cached and Path(cached).is_file():
        lines = Path(cached).read_text(encoding="utf-8").splitlines()
    else:
        config = load_config(game)
        done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True)
        lines = done.stdout.splitlines()
    machines, _, moves, runs, _, _, options = read(lines)
    found = {("title", 0): "title"}
    for machine, _ in machines:
        first = {}
        for run, owner, _, after, _, tick in moves:
            if owner != machine or tick < 0 or run not in runs:
                continue
            if after not in first:
                first[after] = (run, tick)
        for state, (run, tick) in first.items():
            key = (runs[run], tick + options["shot_delay"])
            found.setdefault(key, f"{machine}.{state}")
    return found


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    game = named(sys.argv[1])
    headless = sys.argv[2]
    root = game_dir(game)
    if not any("layout_report" in f.read_text(encoding="utf-8") for f in (root / "src").rglob("*.kizu")):
        print("layout: ゲームが engine::layout_report を使っていないので飛ばす (hello が見本)")
        return
    config = root / "verify.json"
    layout = json.loads(config.read_text()).get("layout", {}) if config.exists() else {}
    aspects = layout.get("aspects", [1778])
    languages = layout.get("languages", [None])
    problems = {}
    seen = places(game, headless)
    jobs = [(log, tick, name, language, aspect) for (log, tick), name in seen.items() for language in languages for aspect in aspects]

    def run_job(job):
        log, tick, name, language, aspect = job
        env = {**os.environ, "KEGA_LANG": language} if language else None
        said = f"{language}、" if language else ""
        done = subprocess.run([headless, "layout", log, str(tick), str(aspect)], capture_output=True, text=True, timeout=120, env=env)
        found = [line for line in done.stdout.splitlines() if line.startswith("layout ")]
        return found, f"{name} ({said}幅 {aspect}、tick {tick})"

    workers = 1 if os.environ.get("KEGA_VERIFY_CHILD") == "1" else min(8, max(1, len(jobs)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for found, where in pool.map(run_job, jobs):
            for line in found:
                problems.setdefault(line, []).append(where)
    print(f"layout: {len(seen)} 画面 x 幅 {len(aspects)} 通り x 言語 {len(languages)} 通り、{len(problems)} 件")
    for line, where in problems.items():
        print(f"  {line[7:]}")
        print(f"    初めて出た所: {where[0]}" + (f" ほか {len(where) - 1} 画面" if len(where) > 1 else ""))
    if problems:
        print(f"layout: 画面は ./kega states {given(game)} の頁で見られる (同じ状態の初めの画面)")
        if any(line.startswith("layout texts-over") for line in problems):
            print("layout: 文言が engine の max_measured_texts() より多い。文言を減らすか engine/kizu/engine/measure.kizu の max_measured_texts() を上げる")
        raise SystemExit("layout: 字か絵が重なっている・画面の外へ出ている。置き方を直すか、重ねてよい物は engine::allow_overlap で印を付ける")


if __name__ == "__main__":
    main()
