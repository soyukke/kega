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
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from games import game_dir, given, named  # noqa: E402
from machines import load_config  # noqa: E402
from states import read  # noqa: E402
from verify import _host_slot, _host_slot_count, _with_slot_env  # noqa: E402


def places(game, headless):
    cached = os.environ.get("KEGA_STATES_FILE")
    if cached and Path(cached).is_file():
        lines = Path(cached).read_text(encoding="utf-8").splitlines()
    else:
        config = load_config(game)
        with _host_slot():
            done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True, env=_with_slot_env())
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


def _parse_batch_output(stdout, expected_indices):
    expected = set(expected_indices)
    found_by_idx = {idx: [] for idx in expected_indices}
    seen = set()
    current = None
    done_count = None
    for line in stdout.splitlines():
        if line.startswith("layout-item "):
            if done_count is not None:
                raise SystemExit("layout: layout-batch-done の後に layout-item が出た")
            try:
                idx = int(line[12:].strip())
            except ValueError as err:
                raise SystemExit(f"layout: layout-item の番号が壊れている: {line}") from err
            if idx not in expected or idx in seen:
                raise SystemExit(f"layout: 想定外の layout-item 番号: {idx}")
            seen.add(idx)
            current = idx
        elif line.startswith("layout-batch-done "):
            if done_count is not None:
                raise SystemExit("layout: layout-batch-done が複数出た")
            try:
                done_count = int(line[18:].strip())
            except ValueError as err:
                raise SystemExit(f"layout: layout-batch-done の件数が壊れている: {line}") from err
            current = None
        elif line.startswith("layout "):
            if current is None:
                raise SystemExit(f"layout: layout-item より前に出力が出た: {line}")
            found_by_idx[current].append(line)
    if done_count != len(expected_indices):
        raise SystemExit(f"layout: layout-batch-done の件数が合わない (期待 {len(expected_indices)}、実際 {done_count})")
    if seen != expected:
        raise SystemExit(f"layout: layout-batch の項目が不足している ({len(seen)}/{len(expected)})")
    return found_by_idx


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    game = named(sys.argv[1])
    headless = sys.argv[2]
    root = game_dir(game)
    kizu_sources = [f.read_text(encoding="utf-8") for f in (root / "src").rglob("*.kizu")]
    if not any("layout_report" in text for text in kizu_sources):
        print("layout: ゲームが engine::layout_report を使っていないので飛ばす (hello が見本)")
        return
    config = root / "verify.json"
    layout = json.loads(config.read_text()).get("layout", {}) if config.exists() else {}
    aspects = layout.get("aspects", [1778])
    languages = layout.get("languages", [None])
    problems = {}
    seen = places(game, headless)
    jobs = [(log, tick, name, language, aspect) for (log, tick), name in seen.items() for language in languages for aspect in aspects]
    workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else min(_host_slot_count(), max(1, len(jobs)))
    has_batch = (
        any('"layout-batch"' in text for text in kizu_sources)
        and any("layout_next_job" in text for text in kizu_sources)
        and any("layout_batch_done" in text for text in kizu_sources)
        and not any("\t" in job[0] or "\n" in job[0] or "\r" in job[0] for job in jobs)
    )

    if has_batch and jobs:
        by_lang = {}
        for idx, job in enumerate(jobs):
            by_lang.setdefault(job[3], []).append((idx, *job))
        batches = []
        for language, lang_jobs in by_lang.items():
            chunks = min(max(1, workers // len(by_lang)), max(1, len(lang_jobs) // 4))
            n = len(lang_jobs)
            for part in range(chunks):
                start = (n * part) // chunks
                end = (n * (part + 1)) // chunks
                if start < end:
                    batches.append((language, lang_jobs[start:end]))

        with tempfile.TemporaryDirectory(prefix="kega-layout-") as tmp:
            tmp_dir = Path(tmp)

            def run_batch(item):
                batch_id, (language, chunk) = item
                batch_path = tmp_dir / f"batch-{batch_id}.tsv"
                batch_path.write_text(
                    "".join(f"{idx}\t{log}\t{tick}\t{aspect}\n" for idx, log, tick, _, _, aspect in chunk),
                    encoding="utf-8",
                )
                env = {**os.environ, "KEGA_LANG": language} if language else None
                with _host_slot():
                    done = subprocess.run(
                        [headless, "layout-batch", str(batch_path)],
                        capture_output=True,
                        text=True,
                        timeout=300,
                        env=_with_slot_env(env),
                    )
                if done.returncode != 0:
                    detail = (done.stderr or done.stdout).strip()[-200:]
                    raise SystemExit(f"layout: layout-batch が終了コード {done.returncode} で失敗した: {detail}")
                return _parse_batch_output(done.stdout, [idx for idx, *_ in chunk])

            batch_workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else min(workers, len(batches))
            indexed_batches = list(enumerate(batches))
            if batch_workers <= 1 or len(indexed_batches) <= 1:
                batch_results = [run_batch(item) for item in indexed_batches]
            else:
                with concurrent.futures.ThreadPoolExecutor(max_workers=batch_workers) as pool:
                    batch_results = list(pool.map(run_batch, indexed_batches))
        found_all = {}
        for part in batch_results:
            found_all.update(part)
        for idx, (log, tick, name, language, aspect) in enumerate(jobs):
            said = f"{language}、" if language else ""
            where = f"{name} ({said}幅 {aspect}、tick {tick})"
            for line in found_all[idx]:
                problems.setdefault(line, []).append(where)
    else:
        def run_job(job):
            log, tick, name, language, aspect = job
            env = {**os.environ, "KEGA_LANG": language} if language else None
            said = f"{language}、" if language else ""
            with _host_slot():
                done = subprocess.run(
                    [headless, "layout", log, str(tick), str(aspect)],
                    capture_output=True,
                    text=True,
                    timeout=120,
                    env=_with_slot_env(env),
                )
            found = [line for line in done.stdout.splitlines() if line.startswith("layout ")]
            return found, f"{name} ({said}幅 {aspect}、tick {tick})"

        if workers <= 1 or len(jobs) <= 1:
            results = [run_job(job) for job in jobs]
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                results = list(pool.map(run_job, jobs))
        for found, where in results:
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
