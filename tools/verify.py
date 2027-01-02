#!/usr/bin/env python3
"""./kega verify の検査: ルール (engine/rules と games/<ゲーム>/rules) と予算 (games/<ゲーム>/verify.json の budgets)。

既定は実ブラウザを使わない。Web リリース前は ./kega verify --web <ゲーム>、verify-web <ゲーム> または KEGA_VERIFY_WEB=1 で、
Chrome / Playwright WebKit の操作、Web の初回読み込み予算、Web の text_card、ブラウザを使うルールも回す。

  python3 tools/verify.py rules <ゲーム> <kizu>
  python3 tools/verify.py core <ゲーム> <kizu>        src/core/ の境界ルールと tests/core/ を engine 非リンクで単体検証する
  python3 tools/verify.py budgets <ゲーム> <headless>  実ブラウザを使わない予算
  python3 tools/verify.py first-load <ゲーム>        Chrome で Web の初回読み込み予算を測る
  python3 tools/verify.py states <ゲーム> <headless>  遊び手の結果を games/<ゲーム>/states.json と比べる
  python3 tools/verify.py replays <ゲーム> <headless>  固定リプレイ (games/<ゲーム>/replays/*.json) の出力を比べる
  python3 tools/verify.py balance <ゲーム> <headless>  自動の遊び手の結果を games/<ゲーム>/balance.json の目標の幅と比べる
  python3 tools/verify.py assets <ゲーム> <headless>  ゲームの素材 (書体・効果音・メッシュ) が素材の根に在るかを headless の assets で確かめる。desktop の check が engine::report_texts を呼ぶゲームは、同梱の書体に文言の字が全部あるかも見る
  python3 tools/verify.py record <ゲーム> <headless> <名前> <なぜ> <引数...>  固定リプレイを足す (引数は headless に渡す物)
  python3 tools/verify.py update-replays <ゲーム> <headless>  意図して動きを変えた時に、全部の expect を今の出力にする (差分を見て commit する)
  python3 tools/verify.py ratchet <ゲーム>          comments の上限を今の行数まで下げる (上げない)

ルールは 1 つの JSON で、kind ごとに次を書く。どれも id・message (直し方) と、root (kega か game)・files・exclude (glob) を持つ。
  pattern    pattern (正規表現) がコードの行に出たら落とす (コメントと文字列は見ない)。bad と good (落ちる例と通る例) も書き、毎回確かめる
             unless (正規表現) も書くと、files のどこかに unless の行があるゲームは落とさない (pattern を使うなら unless の扱いも要る、という組)。good は両方に当たる例にする
  fmt        kizu fmt で変わるファイルを落とす。exclude に書いたファイルが整ったら、exclude から消すよう落とす
  generated  command (game の dir で流す) を流して outputs が変わったら落とし、元に戻す
  command    command (game の dir で流す。root が kega なら kega の根で) が失敗したら、出力を添えて落とす。
             純粋で決定的な command は inputs (root からの glob の列) に依存ファイルをすべて書けば成功をキャッシュできる。
             実ブラウザ専用は browser: "required"。browser: "optional" は普段の検査で --no-web を渡し、実ブラウザを使わない部分を回す。
  ir-reach   kizu ir の呼び出しをたどり、prefix の関数 (<game> はパッケージ名) から pattern の行を持つ関数へ届いたら経路つきで落とす。main から届く関数だけ見える。関数の値を通した呼び出しはたどらない
  comments   allow の印で始まらないコメントの行数を、ファイルごとの limits (無ければ 0) と比べる。超えても下回っても落とす。
             先頭の行の GENERATED: は数えない。bad と good (コメントの例) も書き、毎回確かめる
states.json は runs (headless に渡す引数) と machines で (コードから読む機械は games/<ゲーム>/machines.json。tools/machines.py が重ねるので moves などは書かない)、機械ごとに initial (回の始め)・moves (状態 -> 移れる状態。全部の状態を書く)・ends (終わりの状態)・
unreached (状態 -> 遊び手が入らない理由)・parent ([親の機械, 親の状態])・reset (新しい回の状態。省くと initial) を書く。想定外の遷移・書いていない状態・理由なく入らない状態・入るようになったのに unreached に残っている状態で落ちる。
balance.json は checks の列で、それぞれ name・runs (headless の引数の列。{seed} は seeds の数に置き換える)・seeds・match (正規表現)・min・max を書く。
measure は rate (match に当たった回の割合) か mean (match の最初の組の数の平均)。
verify.json の budgets は wasm_gzip_kb (wasm の gzip の大きさ)・wasm_stack_kb (--opt の wasm で export から最も深い shadow stack。無ければ kizu の上限の 3/4。超えたら経路を出す。tools/wasm_stack.py)・overlay_items (画面の部品の数)・web_first_load_mb (Web 版を Chrome で開き、host が始めの読み込み (first に書かない音も) と最初のコマを終えた合図 (window.kegaLoaded) を出し、裏で読む物 (start の first。window.kegaLater) を読み終えた合図 (window.kegaLaterLoaded) の後に読み込みが 1 秒静かになるまでに読んだファイルから、裏の物を除いた合計。圧縮の前。合図が来ない・静かにならない・裏の物を読まない・読めない・合図より前に取りに行く・ページのエラーで落とす。超えたら大きい順に出す)・meshes_lost (runs の headless の出力から match で scene.meshes_lost を読み、1 つでもあれば落とす)。
verify.json の exclude にルールの id ごとの除外を、limits にルールの id ごとの上限を足せる。
git に入れない素材を道具で作るゲームは、verify.json の assets_make に作る命令を書く (assets の段が落ちた時に出す)。
"""

import concurrent.futures
from collections import deque
import contextlib
import fcntl
import functools
import gzip
import hashlib
import http.server
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import unquote

from chrome import chrome_binary, chrome_gl_flags, chrome_headless_args, chrome_profile, kega_cache_dir, save_shader_cache
from games import game_dir, given, named, package_of, place, shown
from machines import load_config
from luau.kizu2luau import overlay_storage
import wasm_stack as wasm_stack_tool
import parallel_lint
import verify_cache
import tla

ROOT = Path(__file__).resolve().parent.parent
SERIAL_RULE_IDS = {"frame-pace-test"}
HEAVY_RULE_ORDER = {
    "godot-look-test": 0,
    "stage-pixels-web-test": 1,
    "sound-speed-mac-test": 2,
    "image-warp-test": 3,
    "view-test": 4,
    "text-picture-test": 5,
    "mesh-look-test": 6,
    "kizu-parallel-test": 7,
    "desktop-icon-test": 8,
    "mesh-aura-test": 9,
    "build-cache-test": 10,
    "batch-shots-test": 11,
    "wrap-mode-test": 12,
    "inline-icon-test": 13,
    "line-step-test": 14,
    "shape-add-look-test": 15,
    "far-hill-test": 16,
    "burst-streak-test": 17,
    "shape-blend-test": 18,
    "fmt-engine": 19,
}


@contextlib.contextmanager
def temp_dir(prefix=None):
    path = tempfile.mkdtemp(prefix=prefix)
    try:
        yield path
    finally:
        shutil.rmtree(path, ignore_errors=True)


def _host_slot_count():
    cpus = getattr(os, "process_cpu_count", os.cpu_count)() or 2
    return min(4, max(2, cpus // 2)) if cpus >= 2 else 1


def _slot_dir():
    preferred = kega_cache_dir() / "verify-slots"
    try:
        preferred.mkdir(parents=True, exist_ok=True)
        return preferred
    except OSError:
        fallback = Path(tempfile.gettempdir()) / f"kega-{os.getuid()}" / "verify-slots"
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback


@contextlib.contextmanager
def _host_slot():
    if os.environ.get("KEGA_SLOT_HELD") == "1":
        yield
        return
    slot_dir = _slot_dir()
    count = _host_slot_count()
    start = (os.getpid() + threading.get_ident()) % count
    fd = None
    delay = 0.01
    while fd is None:
        for offset in range(count):
            idx = (start + offset) % count
            path = slot_dir / f"slot-{idx}.lock"
            candidate = os.open(str(path), os.O_CREAT | os.O_RDWR, 0o600)
            try:
                fcntl.flock(candidate, fcntl.LOCK_EX | fcntl.LOCK_NB)
                fd = candidate
                break
            except BlockingIOError:
                os.close(candidate)
        if fd is None:
            time.sleep(delay)
            delay = min(0.05, delay * 1.5)
    try:
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


def _with_slot_env(env=None):
    base = dict(os.environ if env is None else env)
    base["KEGA_SLOT_HELD"] = "1"
    return base


def _lower_priority():
    if sys.platform != "darwin" and hasattr(os, "nice"):
        try:
            cur = os.nice(0)
            if cur < 10:
                os.nice(10 - cur)
        except OSError:
            pass


def _is_rules_dispatcher(cmd):
    return isinstance(cmd, (list, tuple)) and len(cmd) >= 3 and Path(str(cmd[1])).name == "verify.py" and cmd[2] == "rules"


def _is_slot_dispatcher(cmd):
    if _is_rules_dispatcher(cmd):
        return True
    if not isinstance(cmd, (list, tuple)) or len(cmd) < 2:
        return False
    script = Path(str(cmd[1])).name
    if script == "layout.py":
        return True
    return script == "verify.py" and len(cmd) >= 3 and cmd[2] in ("replays", "balance")


CODE_TOKEN = re.compile(r'//.*|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'')


def split_comment(line):
    if line.lstrip().startswith("\\\\"):
        return "", None
    comment = None

    def replace(match):
        nonlocal comment
        token = match.group(0)
        if token.startswith("//"):
            comment = token[2:].lstrip("/ ")
            return ""
        return '""'

    return CODE_TOKEN.sub(replace, line), comment


def code_of(line):
    return split_comment(line)[0]


def matched(pattern, text):
    stripped = "\n".join(code_of(line) for line in text.splitlines())
    return re.search(pattern, stripped) is not None


def config_of(game):
    path = game_dir(game) / "verify.json"
    return json.loads(path.read_text()) if path.exists() else {}


def load_rules(game):
    dirs = [ROOT / "engine" / "rules", game_dir(game) / "rules"]
    loaded = [(path, json.loads(path.read_text())) for d in dirs if d.is_dir() for path in sorted(d.glob("*.json"))]
    if os.environ.get("KEGA_VERIFY_WEB") == "1":
        return loaded
    return [(path, rule) for path, rule in loaded if rule.get("browser") != "required"]


def targets(rule, game, excluded):
    base = ROOT if rule.get("root") == "kega" else game_dir(game)
    found = sorted({path for pattern in rule.get("files", []) for path in base.glob(pattern)})
    skip = {path for pattern in excluded for path in base.glob(pattern)}
    return base, found, skip


def check_parallel(rule, game, excluded, say):
    _, found, skip = targets(rule, game, excluded)
    checked = [path for path in found if path not in skip]
    limit = int(rule.get("max_workers", 4))
    for path, line, reason in parallel_lint.check_files(checked, max_workers=limit):
        say(rule["id"], f"{reason} ({rule['message']})", path, line)


def check_pattern(rule, game, excluded, say):
    for key in ("bad", "good"):
        if key not in rule:
            say(rule["id"], f"ルールに {key} の例が要る")
            return
    if not matched(rule["pattern"], rule["bad"]):
        say(rule["id"], f"bad の例が落ちない: {rule['bad']}")
    unless = rule.get("unless")
    if unless and matched(unless, rule["bad"]):
        say(rule["id"], f"bad の例が unless に当たって落ちない: {rule['bad']}")
    if matched(rule["pattern"], rule["good"]) != bool(unless) or (unless and not matched(unless, rule["good"])):
        say(rule["id"], f"good の例が合わない: {rule['good']}")
    base, found, skip = targets(rule, game, excluded)
    if not found:
        if rule.get("optional"):
            return
        say(rule["id"], f"当たるファイルが無い: {rule['files']}")
    if unless and any(matched(unless, line) for path in found if path not in skip for line in path.read_text().splitlines()):
        return
    for path in found:
        if path in skip:
            continue
        lines = path.read_text().splitlines()
        if rule.get("multiline"):
            stripped = "\n".join(code_of(line) for line in lines)
            for hit in re.finditer(rule["pattern"], stripped):
                number = stripped.count("\n", 0, hit.start()) + 1
                say(rule["id"], rule["message"], path, number)
        else:
            for number, line in enumerate(lines, 1):
                if matched(rule["pattern"], line):
                    say(rule["id"], rule["message"], path, number)


def check_fmt(rule, game, excluded, kizu, say, cache=None):
    _, found, skip = targets(rule, game, excluded)
    if not found:
        say(rule["id"], f"当たるファイルが無い: {rule['files']}")
        return
    # WHY: kizu fmt は build cache を使わない。
    real_kizu = os.environ.get("KEGA_KIZU") or kizu
    formatter = shutil.which(real_kizu)

    def keys(paths):
        context = verify_cache.digest([formatter, __file__], (rule, excluded, os.environ.get("KIZU_LIB_DIR")))
        return {str(path): verify_cache.digest([path], (context, path in skip)) for path in paths}

    before = keys(found) if cache and formatter else {}
    hits = cache.begin(before) if before else {}
    pending = [path for path in found if str(path) not in hits]
    included = [path for path in pending if path not in skip]
    passed = {}

    def record(path, ok, message):
        passed[str(path)] = (ok, 0.0, "")
        if not ok:
            say(rule["id"], message, path)

    if pending:
        with _host_slot():
            slot_env = _with_slot_env()
            for start in range(0, len(included), 128):
                batch = included[start:start + 128]
                done = subprocess.run([real_kizu, "fmt", "--check", *map(str, batch)], capture_output=True, env=slot_env)
                if done.returncode == 0:
                    for path in batch:
                        record(path, True, "")
                    continue
                for path in batch:
                    done = subprocess.run([real_kizu, "fmt", str(path)], capture_output=True, env=slot_env)
                    record(path, done.returncode == 0 and done.stdout == path.read_bytes(), rule["message"])
            for path in pending:
                if path in skip:
                    done = subprocess.run([real_kizu, "fmt", str(path)], capture_output=True, env=slot_env)
                    record(path, done.returncode != 0 or done.stdout != path.read_bytes(), "整っているので exclude から消す")
    if before and pending:
        cache.finish(before, keys(pending), {**hits, **passed})


def write_fmt(game, kizu):
    real_kizu = os.environ.get("KEGA_KIZU") or kizu
    ok = True
    for _, rule in load_rules(game):
        if rule.get("kind") != "fmt" or (rule.get("root") == "kega" and not game_dir(game).is_relative_to(ROOT)):
            continue
        _, found, skip = targets(rule, game, rule.get("exclude", []) + config_of(game).get("exclude", {}).get(rule["id"], []))
        for path in found:
            if path in skip:
                continue
            before = path.read_bytes()
            done = subprocess.run([real_kizu, "fmt", "--write", str(path)], capture_output=True, text=True)
            if done.returncode != 0:
                ok = False
                print(f"fmt: {place(path)}: {(done.stderr or done.stdout).strip()}", file=sys.stderr)
            elif path.read_bytes() != before:
                print(f"fmt: {place(path)}")
    return ok


SAMPLE_FILES = ("tests/app.mjs", "tests/core/state_test.kizu", "replays/*.json", "machines.json", "states.json")
SAMPLE_RULES = "src/core/state.kizu"
SAMPLE_STEPS = ("core", "test", "states", "replays", "trace", "mbt", "code")


def sample_leftovers(game):
    sample = ROOT / "games/hello"
    folder = game_dir(game)
    if folder.resolve() == sample.resolve():
        return []
    package = game.replace("-", "_")
    names = sorted({"hello", game, package, package.replace("_", "")}, key=len, reverse=True)

    def plain(path):
        text = re.sub(r"(\.\./)+(kega/)?|\s", "", path.read_text(encoding="utf-8"))
        return re.sub("|".join(map(re.escape, names)), "@", text, flags=re.I)

    written = folder / SAMPLE_RULES
    if not written.is_file() or plain(written) == plain(ROOT / "engine/template" / SAMPLE_RULES):
        return []
    left = []
    for pattern in SAMPLE_FILES:
        for path in sorted(folder.glob(pattern)):
            name = path.relative_to(folder)
            source = next((base / name for base in (ROOT / "engine/template", sample) if (base / name).is_file()), None)
            if source and plain(source) == plain(path):
                left.append(str(name))
    return left


def tell_leftovers(game):
    left = sample_leftovers(game)
    if left:
        print("テンプレート (hello) のまま残っている検査ファイルがあり、ルール変更に追従できていない。自分のゲームに合わせて書き直すか不要なリプレイを消す (更新コマンドは tools/verify.py・tools/tla.py の先頭): " + "・".join(left))


def check_generated(rule, game, say):
    base = game_dir(game)
    before = {name: (base / name).read_bytes() for name in rule["outputs"]}
    with _host_slot():
        done = subprocess.run(rule["command"], cwd=base, capture_output=True, text=True, env=_with_slot_env())
    if done.returncode != 0:
        say(rule["id"], f"{' '.join(rule['command'])} が失敗: {done.stderr.strip()[-200:]}")
    for name, old in before.items():
        path = base / name
        if path.read_bytes() != old:
            path.write_bytes(old)
            say(rule["id"], rule["message"], path)


def check_command(rule, game, say):
    base = ROOT if rule.get("root") == "kega" else game_dir(game)
    cmd = rule["command"]
    if rule.get("browser") == "optional" and os.environ.get("KEGA_VERIFY_WEB") != "1":
        cmd = [*cmd, "--no-web"]
    with _host_slot():
        done = subprocess.run(cmd, cwd=base, capture_output=True, text=True, env=_with_slot_env())
    if done.returncode != 0:
        say(rule["id"], f"{rule['message']}\n{(done.stdout + done.stderr).strip()}")


def read_ir(game, kizu):
    ir_file = os.environ.get("KEGA_IR_FILE")
    if ir_file and ir_file != "-" and Path(ir_file).is_file():
        return Path(ir_file).read_text(encoding="utf-8"), ""
    with _host_slot():
        done = subprocess.run([kizu, "ir", str(game_dir(game))], capture_output=True, text=True, env=_with_slot_env())
    if done.returncode != 0:
        return "", f"kizu ir が失敗: {done.stderr.strip()[-200:]}"
    return done.stdout, ""


def check_ir_reach(rule, game, ir, say):
    luau = rule.get("target") == "roblox"
    if luau and not _game_has_roblox(game):
        return
    package = re.sub(r"\W", "_", game)
    prefix = rule["prefix"].replace("<game>", package)
    ir_text, error = ir()
    if error:
        say(rule["id"], error)
        return
    head_of = re.compile(r"fn (\S+?)\(").match
    calls_in = re.compile(r"call\.([\w:.]+)").findall
    matches = re.compile(rule["pattern"]).search
    callers, roots, marked, current = {}, set(), set(), None
    for line in ir_text.splitlines():
        if head := head_of(line):
            current = head.group(1)
            if luau and overlay_storage(current):
                current = None
                continue
            if current.startswith(prefix):
                roots.add(current)
        if current:
            if matches(line):
                marked.add(current)
            for callee in calls_in(line):
                callers.setdefault(callee, set()).add(current)
    if not roots:
        say(rule["id"], f"{prefix} の関数が無い")

    # WHY: Walk backwards from violations once, including when roots share callees.
    next_step = dict.fromkeys(marked)
    queue = deque(sorted(marked))
    while queue:
        callee = queue.popleft()
        for caller in sorted(callers.get(callee, ())):
            if caller not in next_step:
                next_step[caller] = callee
                queue.append(caller)
    for root in sorted(roots & next_step.keys()):
        path = [root]
        while next_step[path[-1]] is not None:
            path.append(next_step[path[-1]])
        say(rule["id"], f"{' -> '.join(path)}。{rule['message']}")


def is_plain_comment(rule, line, number=2):
    comment = split_comment(line)[1]
    if comment is None or comment.startswith(tuple(rule["allow"])):
        return False
    return not (number == 1 and comment.startswith("GENERATED:"))


def comment_counts(rule, game, excluded):
    base, found, skip = targets(rule, game, excluded)
    counts = {}
    for path in found:
        if path not in skip:
            lines = path.read_text().splitlines()
            counts[path.relative_to(base).as_posix()] = [i for i, line in enumerate(lines, 1) if is_plain_comment(rule, line, i)]
    return base, found, counts


def check_comments(rule, game, excluded, limits, say):
    for key in ("bad", "good"):
        if key not in rule:
            say(rule["id"], f"ルールに {key} の例が要る")
            return
    if not is_plain_comment(rule, rule["bad"]):
        say(rule["id"], f"bad の例が落ちない: {rule['bad']}")
    if is_plain_comment(rule, rule["good"]):
        say(rule["id"], f"good の例が落ちる: {rule['good']}")
    base, found, counts = comment_counts(rule, game, excluded)
    if not found:
        say(rule["id"], f"当たるファイルが無い: {rule['files']}")
    for name in sorted(limits.keys() - counts.keys()):
        say(rule["id"], f"limits の {name} が無い。limits から消す (verify.py ratchet {game})")
    for name, lines in counts.items():
        limit = limits.get(name, 0)
        path = base / name
        if len(lines) > limit:
            if limit == 0:
                for number in lines:
                    say(rule["id"], rule["message"], path, number)
            else:
                say(rule["id"], f"コメント {len(lines)} 行 / 上限 {limit}。{rule['message']}", path)
        elif len(lines) < limit:
            say(rule["id"], f"コメント {len(lines)} 行 / 上限 {limit}。上限を下げる (verify.py ratchet {game})", path)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def ratchet(game):
    config = config_of(game)
    for path, rule in load_rules(game):
        if rule.get("kind") != "comments":
            continue
        own = rule.get("root") == "kega"
        limits = rule.get("limits", {}) if own else config.get("limits", {}).get(rule["id"], {})
        excluded = rule.get("exclude", []) + config.get("exclude", {}).get(rule["id"], [])
        counts = comment_counts(rule, game, excluded)[2]
        lowered = {name: min(limit, len(counts[name])) for name, limit in limits.items() if name in counts and counts[name]}
        if own:
            rule["limits"] = lowered
            write_json(path, rule)
        else:
            config.setdefault("limits", {})[rule["id"]] = lowered
            write_json(game_dir(game) / "verify.json", config)
        print(f"{rule['id']}: {sum(limits.values())} -> {sum(lowered.values())}")


def _rule_cache_for(cache_dir, path):
    identity = hashlib.sha256(str(path.resolve()).encode()).hexdigest()[:16]
    return verify_cache.Cache(Path(cache_dir) / f"rule-{identity}.json")


def _generated_key(path, rule, game, rule_context):
    base = game_dir(game)
    inputs = sorted({item for pattern in rule["inputs"] for item in base.glob(pattern)})
    outputs = [base / name for name in rule.get("outputs", [])]
    executable = shutil.which(rule["command"][0])
    fingerprint = [path, Path(__file__), *inputs, *outputs]
    if executable:
        fingerprint.append(Path(executable))
    return verify_cache.digest(fingerprint, (rule_context, str(base)))


def is_clean_external_submodule(game):
    try:
        gdir = game_dir(game).resolve()
        root = ROOT.resolve()
        if gdir == root or root in gdir.parents:
            return False
        superproject = subprocess.run(
            ["git", "rev-parse", "--show-superproject-working-tree"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        if superproject.returncode != 0 or not superproject.stdout.strip():
            return False
        dirty = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=ROOT,
            capture_output=True,
            text=True,
        )
        return dirty.returncode == 0 and not dirty.stdout.strip()
    except OSError:
        return False


def rules(game, kizu):
    _lower_priority()
    config = config_of(game)
    excludes = config.get("exclude", {})
    game_limits = config.get("limits", {})
    mode = os.environ.get("KEGA_RULES_MODE", "all")
    bad = []

    loaded = load_rules(game)
    scope = os.environ.get("KEGA_RULES_SCOPE", "all")
    if scope != "all":
        loaded = [(p, r) for p, r in loaded if verify_cache.engine_rule(p, r, ROOT) == (scope == "engine")]

    cache_dir = os.environ.get("KEGA_RULE_CACHE")
    ir_lock = threading.Lock()

    @functools.cache
    def load_ir():
        return read_ir(game, kizu)

    def ir():
        with ir_lock:
            return load_ir()

    def cache_for(path):
        return _rule_cache_for(cache_dir, path)

    def command_key(path, rule):
        base = ROOT if rule.get("root") == "kega" else game_dir(game)
        inputs = sorted({item for pattern in rule["inputs"] for item in base.glob(pattern)})
        executable = shutil.which(rule["command"][0])
        fingerprint = [path, Path(__file__), *inputs]
        if executable:
            fingerprint.append(Path(executable))
        return verify_cache.digest(fingerprint, (os.environ["KEGA_RULE_CONTEXT"], str(base)))

    def run_one(path, rule):
        local_bad = []

        def local_say(rule_id, message, p=None, line=None):
            where = ""
            if p is not None:
                where = place(p) + (f":{line}" if line else "") + ": "
            local_bad.append(f"{where}[{rule_id}] {message}")

        excluded = rule.get("exclude", []) + excludes.get(rule["id"], [])
        kind = rule.get("kind")
        if kind == "pattern":
            check_pattern(rule, game, excluded, local_say)
        elif kind == "parallel":
            check_parallel(rule, game, excluded, local_say)
        elif kind == "fmt":
            check_fmt(rule, game, excluded, kizu, local_say, cache_for(path) if cache_dir else None)
        elif kind == "generated":
            if cache_dir and rule.get("inputs"):
                def run_gen():
                    check_generated(rule, game, local_say)
                    return not local_bad, 0.0, ""
                cache_for(path).run("generated", lambda: _generated_key(path, rule, game, os.environ["KEGA_RULE_CONTEXT"]), run_gen)
            else:
                check_generated(rule, game, local_say)
        elif kind == "command":
            if cache_dir and rule.get("inputs") and not rule.get("browser") and rule["id"] not in verify_cache.LIVE_RULES:
                def run():
                    check_command(rule, game, local_say)
                    return not local_bad, 0.0, ""
                cache_for(path).run("command", lambda: command_key(path, rule), run)
            else:
                check_command(rule, game, local_say)
        elif kind == "ir-reach":
            check_ir_reach(rule, game, ir, local_say)
        elif kind == "comments":
            limits = {**rule.get("limits", {}), **game_limits.get(rule["id"], {})}
            check_comments(rule, game, excluded, limits, local_say)
        else:
            local_say(rule.get("id", path.name), f"kind が分からない: {kind}")
        return local_bad

    results = [None] * len(loaded)
    if mode in ("all", "parallel", "fast"):
        slots = _host_slot_count()
        if os.environ.get("KEGA_SLOT_HELD") == "1":
            workers = 1
        else:
            try:
                workers = max(1, min(slots, int(os.environ.get("KEGA_RULE_WORKERS", str(slots)))))
            except ValueError:
                workers = slots
        if mode == "fast":
            par_items = [
                (idx, path, rule)
                for idx, (path, rule) in enumerate(loaded)
                if rule.get("kind") not in ("generated", "ir-reach") and rule.get("id") not in SERIAL_RULE_IDS
            ]
        else:
            par_items = [
                (idx, path, rule)
                for idx, (path, rule) in enumerate(loaded)
                if rule.get("kind") != "generated" and rule.get("id") not in SERIAL_RULE_IDS
            ]
        par_items.sort(key=lambda item: (HEAVY_RULE_ORDER.get(item[2].get("id"), 999), item[0]))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(run_one, path, rule): idx for idx, path, rule in par_items}
            if mode == "all":
                for idx, (path, rule) in enumerate(loaded):
                    if rule.get("kind") == "generated":
                        results[idx] = run_one(path, rule)
            for fut, idx in futures.items():
                results[idx] = fut.result()
    if mode in ("all", "generated"):
        if mode == "generated":
            for idx, (path, rule) in enumerate(loaded):
                if rule.get("kind") == "generated":
                    results[idx] = run_one(path, rule)
    if mode in ("all", "serial"):
        for idx, (path, rule) in enumerate(loaded):
            if rule.get("id") in SERIAL_RULE_IDS:
                results[idx] = run_one(path, rule)
    for items in results:
        bad.extend(items or ())
    for line in bad:
        print(line)
    meta = os.environ.get("KEGA_RULES_META")
    if meta:
        total = len(par_items) if mode == "fast" else len(loaded)
        Path(meta).write_text(json.dumps({"total": total, "bad": len(bad)}), encoding="utf-8")
    if mode == "all":
        print(f"rules: {len(loaded)} 個、{len(bad)} 件")
    return not bad


def core_tests(gdir):
    return any(path.is_file() for base in ("src/core", "tests/core") for path in (gdir / base).rglob("*_test.kizu"))


def has_core_layer(game):
    gdir = game_dir(game)
    return (gdir / "src" / "core").is_dir() or (gdir / "tests/core/main.kizu").is_file() or core_tests(gdir)


@contextlib.contextmanager
def core_workspace(gdir):
    identity = hashlib.sha256(str(gdir.resolve()).encode()).hexdigest()[:16]
    work = ROOT / "build" / ".verify-cache" / f"core-{identity}"
    work.parent.mkdir(parents=True, exist_ok=True)
    with work.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if work.exists():
            shutil.rmtree(work)
        work.mkdir()
        try:
            yield work
        finally:
            shutil.rmtree(work)


def core_rules_only(game):
    config = config_of(game)
    excludes = config.get("exclude", {})
    bad = []
    loaded = [(path, rule) for path, rule in load_rules(game) if rule.get("core")]

    def say(rule_id, message, p=None, line=None):
        where = ""
        if p is not None:
            where = place(p) + (f":{line}" if line else "") + ": "
        bad.append(f"{where}[{rule_id}] {message}")

    for path, rule in loaded:
        excluded = rule.get("exclude", []) + excludes.get(rule["id"], [])
        kind = rule.get("kind")
        if kind == "pattern":
            check_pattern(rule, game, excluded, say)
        elif kind == "command":
            check_command(rule, game, say)
        else:
            say(rule.get("id", path.name), f"core ルールの kind が未対応: {kind}")

    for line in bad:
        print(line)
    return not bad, len(loaded), len(bad)


def core(game, kizu):
    _lower_priority()
    t0 = time.monotonic()
    standalone = os.environ.get("KEGA_VERIFY_CHILD") != "1"
    gdir = game_dir(game)
    core_dir = gdir / "src" / "core"
    core_test_dir = gdir / "tests" / "core"
    core_main = core_test_dir / "main.kizu"
    has_core_dir = core_dir.is_dir()
    has_core_main = core_main.is_file()
    has_tests = core_tests(gdir)

    def finish(ok):
        if standalone:
            dt = int(time.monotonic() - t0 + 0.5)
            status = "ok" if ok else "FAIL"
            print(f"verify: core {status} ({dt} s)")
        return ok

    if not has_core_dir and not has_core_main and not has_tests:
        print(f"core: {shown(game)} に src/core/ と tests/core/ の検査対象が無いので飛ばす")
        return finish(True)

    rules_ok, rule_count, bad_count = core_rules_only(game)
    if not rules_ok:
        print(f"core: 境界ルール {rule_count} 個、{bad_count} 件の違反")
        return finish(False)

    pkg = package_of(gdir) or re.sub(r"\W", "_", game)
    core_files = sorted(core_dir.rglob("*.kizu")) if has_core_dir else []
    if not has_core_main and not has_tests and not core_files:
        print(f"core: 境界ルール {rule_count} 個 ok (src/core/ に .kizu が無い)")
        return finish(True)

    with core_workspace(gdir) as work:
        stage = work / "package"
        src = stage / "src"
        src.mkdir(parents=True)
        (stage / "kizu.toml").write_text(
            f'[package]\nname = "{pkg}"\nversion = "0.1.0"\n\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        if has_core_dir:
            shutil.copytree(core_dir, src / "core")
        if core_test_dir.is_dir():
            for item in sorted(core_test_dir.iterdir()):
                if item.name.startswith(".") or item.name in ("core", "engine", "game", "browser", "desktop", "headless"):
                    if has_tests and (item.name.endswith("_test.kizu") or any(item.rglob("*_test.kizu"))):
                        print(f"core: テストを予約名の外に置いてください: {item}")
                        return finish(False)
                    continue
                dest = src / item.name
                if item.is_dir():
                    shutil.copytree(item, dest)
                else:
                    shutil.copy2(item, dest)
        if has_tests:
            args = [kizu, "test"]
            if os.environ.get("KEGA_VERIFY_FULL") == "1":
                args.append("--no-cache")
            try:
                with _host_slot():
                    ran = subprocess.run([*args, str(stage)], cwd=gdir, timeout=180, env=_with_slot_env())
            except subprocess.TimeoutExpired:
                print("core: kizu test がタイムアウトした (180 s)")
                return finish(False)
            if ran.returncode:
                print(f"core: kizu test が終了コード {ran.returncode} で失敗した")
                return finish(False)
            print(f"core: 境界ルール {rule_count} 個 ok、kizu test ok ({time.monotonic() - t0:.2f} s)")
            if not has_core_main:
                return finish(True)
        if has_core_main:
            exe = work / ("core_test.exe" if os.name == "nt" else "core_test")
            with _host_slot():
                slot_env = _with_slot_env()
                built = subprocess.run(
                    [kizu, "build", "--target", "native", "-o", str(exe), str(stage)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    env=slot_env,
                )
            if built.returncode != 0:
                out = (built.stdout + built.stderr).strip()
                if out:
                    print(out)
                print("core: tests/core/main.kizu の単体ビルドが失敗した (engine はリンクしていない)")
                return finish(False)
            try:
                with _host_slot():
                    ran = subprocess.run(
                        [str(exe)],
                        cwd=gdir,
                        capture_output=True,
                        text=True,
                        timeout=60,
                        env=_with_slot_env(),
                    )
            except subprocess.TimeoutExpired:
                print("core: tests/core/main.kizu がタイムアウトした (60 s)")
                return finish(False)
            out = (ran.stdout + ran.stderr).strip()
            if out:
                print(out)
            if ran.returncode != 0:
                print(f"core: tests/core/main.kizu が終了コード {ran.returncode} で失敗した")
                return finish(False)
            elapsed = time.monotonic() - t0
            print(f"core: 境界ルール {rule_count} 個 ok、tests/core/main.kizu ok ({elapsed:.2f} s)")
            return finish(True)
        probe_idx = 0
        while (src / "core" / f"__kega_core_probe_{probe_idx}.kizu").exists():
            probe_idx += 1
        probe_name = f"__kega_core_probe_{probe_idx}"
        (src / "core" / f"{probe_name}.kizu").write_text(
            f"pub fn {probe_name}() -> void {{\n    return;\n}}\n",
            encoding="utf-8",
        )
        (src / "main.kizu").write_text(
            f"import {pkg}::core;\n\npub fn main() -> void {{\n    core::{probe_name}();\n}}\n",
            encoding="utf-8",
        )
        with _host_slot():
            checked = subprocess.run(
                [kizu, "check", str(stage)],
                cwd=ROOT,
                capture_output=True,
                text=True,
                env=_with_slot_env(),
            )
        if checked.returncode != 0:
            out = (checked.stdout + checked.stderr).strip()
            if out:
                print(out)
            print("core: src/core/ の単体チェックが失敗した (engine はリンクしていない)")
            return finish(False)
        elapsed = time.monotonic() - t0
        print(f"core: 境界ルール {rule_count} 個 ok、src/core/ 単体チェック ok ({elapsed:.2f} s)")
        return finish(True)


def budgets(game, headless):
    config = config_of(game).get("budgets", {})
    ok = True
    wasm_limit = config.get("wasm_gzip_kb")
    if wasm_limit is not None:
        wasm = game_dir(game) / "web" / "dist" / "app.wasm"
        size = len(gzip.compress(wasm.read_bytes(), 9)) / 1024
        fits = size <= wasm_limit
        ok = ok and fits
        print(f"budget: wasm gzip {size:.1f}KB / {wasm_limit}KB" + ("" if fits else f" [{shown(game)}/verify.json の budgets] 減らすか、理由があれば上限を上げる"))
    ok = wasm_stack(game, config.get("wasm_stack_kb")) and ok
    items = config.get("overlay_items")
    if items is not None:
        most = 0
        for args in items["runs"]:
            output = subprocess.run([headless, *args], capture_output=True, text=True, check=True).stdout
            most = max(most, *(int(found) for found in re.findall(items["match"], output)))
        fits = most <= items["limit"]
        ok = ok and fits
        print(f"budget: 画面の部品 {most} / {items['limit']}" + ("" if fits else " 部品を減らす (あふれると後から描く物が消える)"))
    lost = config.get("meshes_lost")
    if lost is not None:
        most = 0
        for args in lost["runs"]:
            output = subprocess.run([headless, *args], capture_output=True, text=True, check=True).stdout
            most = max([most, *(int(found) for found in re.findall(lost["match"], output))])
        ok = ok and most == 0
        print(f"budget: 上限を超えて消えたメッシュ {most} 個" + ("" if most == 0 else " 置く数を減らすか set_mesh_budget で枠を増やす"))
    return ok


def _wat_digest(game, kizu):
    h = hashlib.sha256()
    gdir = game_dir(game).resolve()
    real_kizu = os.environ.get("KEGA_KIZU") or kizu
    for key in ("KEGA_KIZU", "KIZU", "KIZU_LIB_DIR", "KEGA_BUILD_FLAGS"):
        h.update(f"{key}={os.environ.get(key, '')}\0".encode("utf-8"))
    rk = Path(real_kizu)
    if rk.is_file():
        st = rk.stat()
        h.update(f"bin:{rk.resolve()}:{st.st_size}:{st.st_mtime_ns}\0".encode("utf-8"))
    for extra in (ROOT / "tools" / "kizu", ROOT / "kugi.lock", gdir / "kizu.toml", gdir / "kega.json"):
        if extra.is_file():
            h.update(f"file:{extra}\0".encode("utf-8"))
            h.update(extra.read_bytes())
            h.update(b"\0")
    mod_paths = []
    toml_path = gdir / "kizu.toml"
    if toml_path.is_file():
        in_modules = False
        for line in toml_path.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s.startswith("["):
                in_modules = s == "[modules]"
            elif in_modules and s.startswith("paths"):
                mod_paths.extend(re.findall(r'"([^"]+)"', s))
    if not mod_paths:
        mod_paths = ["src"]
    seen_dirs = set()
    for rel in mod_paths:
        d = (gdir / rel).resolve()
        if d in seen_dirs or not d.is_dir():
            continue
        seen_dirs.add(d)
        for p in sorted(d.rglob("*.kizu")):
            h.update(f"kizu:{p.relative_to(d).as_posix()}\0".encode("utf-8"))
            h.update(p.read_bytes())
            h.update(b"\0")
    return h.hexdigest()


def wasm_stack(game, limit):
    prepared = os.environ.get("KEGA_WEB_WAT")
    if prepared:
        return check_wasm_stack(game, Path(prepared), limit)

    kizu = os.environ.get("KIZU", "kizu")
    forced = os.environ.get("KEGA_FORCE_BUILD") in ("1", "true", "yes")
    manifest_dir = ROOT / "build" / ".manifest"
    wat = ROOT / "build" / f"{game}.wat"
    manifest = manifest_dir / f"{game}.wat"
    digest = _wat_digest(game, kizu)
    fresh = (
        not forced
        and wat.is_file()
        and wat.stat().st_size > 0
        and manifest.is_file()
        and manifest.read_text(encoding="utf-8").strip() == digest
    )
    if not fresh:
        (ROOT / "build").mkdir(parents=True, exist_ok=True)
        manifest_dir.mkdir(parents=True, exist_ok=True)
        manifest.unlink(missing_ok=True)
        tmp_wat = ROOT / "build" / f".{game}.{os.getpid()}.wat.tmp"
        try:
            built = subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "wat", "--opt", "-o", str(tmp_wat), str(game_dir(game))], capture_output=True, text=True)
            if built.returncode != 0:
                print(f"budget: wasm の stack を測る wat を作れなかった\n{built.stderr}")
                return False
            os.replace(tmp_wat, wat)
            manifest.write_text(digest + "\n", encoding="utf-8")
        finally:
            tmp_wat.unlink(missing_ok=True)
    return check_wasm_stack(game, wat, limit)


def check_wasm_stack(game, wat, limit):
    if limit is None:
        room = wasm_stack_tool.parse(wat)[3]
        limit = room * 3 // 4 // 1024 if room else 6144
    passed = wasm_stack_tool.main(["check", str(wat), str(limit)]) == 0
    if not passed:
        print(f"  上限は [{shown(game)}/verify.json の budgets の wasm_stack_kb]")
    return passed


FIRST_LOAD_PROBE = """<script>
(() => {
  const tell = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) }).catch(() => {});
  const said = (value) => String((value && value.stack) || value).slice(0, 300);
  addEventListener("error", (e) => tell("/first-load-error", said(e.error || e.message)));
  addEventListener("unhandledrejection", (e) => tell("/first-load-error", said(e.reason)));
  window.__kegaMute = true;
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    if (typeof window[name] !== "function") continue;
    window[name] = class {
      constructor() {
        const error = new Error(`${name} is disabled during first-load verification`);
        tell("/first-load-error", error.message);
        throw error;
      }
    };
  }
  performance.setResourceTimingBufferSize(100000);
  const path = (url) => new URL(url, location.href).pathname;
  const later = () => {
    if (window.kegaLaterLoaded === undefined) return setTimeout(later, 50);
    const paths = new Set((window.kegaLater || []).map(path));
    const early = performance.getEntriesByType("resource").filter((e) => paths.has(path(e.name)) && e.startTime < window.kegaLoadedAt).map((e) => path(e.name));
    tell("/first-load-later", { failed: window.kegaLaterLoaded, early: [...new Set(early)] });
  };
  const wait = () => (window.kegaLoaded ? (tell("/first-load-mark", { later: (window.kegaLater || []).map(path) }), later()) : setTimeout(wait, 50));
  wait();
})();
</script>"""
FIRST_LOAD_WAIT = 120
FIRST_LOAD_QUIET = 1.0


def first_load(game, limit):
    _lower_priority()
    binary = chrome_binary()
    if not Path(binary).exists():
        print("budget: Web の初回読み込みを測るには Chrome が要る (kugi sync または CHROME=<Chrome の場所>)")
        return False
    web = game_dir(game) / "web"
    served = {}
    seen = {"mark": False, "later": None, "busy": 0, "last": time.monotonic(), "errors": [], "deferred": []}
    lock = threading.Lock()

    class Counting(http.server.SimpleHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            with lock:
                if self.path == "/first-load-mark":
                    seen["mark"] = True
                    seen["deferred"] = [unquote(later).lstrip("/") for later in json.loads(body)["later"]]
                elif self.path == "/first-load-later":
                    seen["later"] = json.loads(body)
                elif self.path == "/first-load-error":
                    seen["errors"].append(json.loads(body))
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            with lock:
                seen["busy"] += 1
                seen["last"] = time.monotonic()
            try:
                file = Path(self.translate_path(self.path))
                if file.is_dir():
                    file = file / "index.html"
                if file.is_file():
                    with lock:
                        served[file.relative_to(web.resolve()).as_posix()] = file.stat().st_size
                if self.path.split("?")[0] in ("/", "/index.html"):
                    page = file.read_text(encoding="utf-8")
                    head = re.search(r"<head[^>]*>", page)
                    at = head.end() if head else 0
                    body = (page[:at] + FIRST_LOAD_PROBE + page[at:]).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    super().do_GET()
            finally:
                with lock:
                    seen["busy"] -= 1
                    seen["last"] = time.monotonic()

        def log_message(self, *args):
            pass

    class Server(http.server.ThreadingHTTPServer):
        # WHY: ES module を一度に何十本も読むと、既定の 5 本の待ち行列からあふれて読み込みが止まる。
        request_queue_size = 128
        daemon_threads = True

    server = Server(("127.0.0.1", 0), functools.partial(Counting, directory=str(web.resolve())))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    reason = None
    try:
        # WHY: Chrome の子のプロセスが閉じた後も profile に書くことがあり、消しきれないと測った結果まで落ちた。
        with chrome_profile(use_gpu=True, binary=binary) as profile:
            browser = subprocess.Popen(
                chrome_headless_args(
                    binary,
                    *chrome_gl_flags(),
                    "--window-size=1280,720",
                    "--no-first-run",
                    f"--user-data-dir={profile}",
                    f"http://127.0.0.1:{server.server_address[1]}/?timer&mute=1",
                ),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                limit_at = time.monotonic() + FIRST_LOAD_WAIT
                while True:
                    time.sleep(0.1)
                    with lock:
                        done = seen["later"] is not None and seen["busy"] == 0 and time.monotonic() - seen["last"] >= FIRST_LOAD_QUIET
                        mark = seen["mark"]
                        after = seen["later"] is not None
                    if done:
                        break
                    if browser.poll() is not None:
                        reason = "ブラウザが途中で終わった"
                        break
                    if time.monotonic() > limit_at:
                        reason = (f"読み込みが {FIRST_LOAD_WAIT} 秒で静かにならない (裏で読み終えた後も読み続けている)" if after
                                  else f"{FIRST_LOAD_WAIT} 秒待っても、裏で読む物を読み終えた合図 (host.js の window.kegaLaterLoaded) が来ない" if mark
                                  else f"{FIRST_LOAD_WAIT} 秒待っても、始めの読み込みと最初のコマを終えた合図 (host.js の window.kegaLoaded) が来ない")
                        break
            finally:
                browser.terminate()
                try:
                    browser.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    browser.kill()
                    browser.wait()
                if reason is None and "index.html" in served:
                    save_shader_cache(profile, binary=binary)
    finally:
        server.shutdown()
    if "index.html" not in served:
        print("budget: Web 版を開けなかったので、最初に読む量を測れない")
        return False
    if reason:
        print(f"budget: Web 版が最初に読む量を測れない: {reason} (読んだファイル {len(served)} 個)")
        for error in seen["errors"][:5]:
            print(f"  {error}")
        return False
    deferred = set(seen["deferred"])
    first = {name: size for name, size in served.items() if name not in deferred}
    size = sum(first.values()) / 1048576
    fits = size <= limit
    print(f"budget: Web 版が最初に読む量 {size:.1f}MB / {limit}MB (圧縮の前。{len(first)} ファイル)" + ("" if fits else f" [{shown(game)}/verify.json の budgets] 減らすか、理由があれば上限を上げる"))
    if not fits:
        for name, bytes_read in sorted(first.items(), key=lambda item: -item[1])[:8]:
            print(f"  {bytes_read / 1048576:6.2f}MB  {name}")
    return deferred_load(seen, served, deferred) and fits


def deferred_load(seen, served, deferred):
    if not deferred:
        return not page_errors(seen)
    unread = sorted(deferred - served.keys())
    early = sorted(set(unquote(path).lstrip("/") for path in seen["later"]["early"]))
    failed = seen["later"]["failed"]
    size = sum(served[name] for name in deferred & served.keys()) / 1048576
    ok = not unread and not early and not failed
    print(f"budget: Web 版が最初のコマの後に裏で読んだ量 {size:.1f}MB ({len(deferred)} ファイル)" + ("" if ok else " (start の first)"))
    for name in unread:
        print(f"  裏で読むはずが読まなかった: {name}")
    for name in early:
        print(f"  裏で読むはずが、最初のコマより前に読んだ: {name}")
    for line in failed:
        print(f"  裏で読めなかった: {line}")
    return not page_errors(seen) and ok


def page_errors(seen):
    for error in seen["errors"][:5]:
        print(f"budget: Web 版を開いた時のページのエラー: {error}")
    return bool(seen["errors"])


def read_states(lines):
    declared, moves, parents = {}, [], {}
    for line in lines:
        parts = line.split(" ")
        if parts[0] == "machine":
            declared[parts[1]] = set()
        elif parts[0] == "state":
            declared[parts[1]].add(parts[2])
        elif parts[0] == "start" and len(parts) >= 5:
            moves.append((parts[2], None, parts[3], "start", parts[4]))
        elif parts[0] == "move" and len(parts) >= 7:
            moves.append((parts[2], parts[3], parts[4], parts[5], parts[6]))
        elif parts[0] == "parent":
            parents[parts[1]] = [parts[2], parts[3]]
    return declared, moves, parents


def states_of_spec(spec):
    return set(spec["moves"]) | {to for tos in spec["moves"].values() for to in tos}


def states(game, headless):
    path = game_dir(game) / "states.json"
    if not path.exists():
        print(f"states: {shown(game)}/states.json が無い")
        return False
    config = load_config(game)
    cached = os.environ.get("KEGA_STATES_FILE")
    if cached and Path(cached).is_file():
        lines = Path(cached).read_text(encoding="utf-8").splitlines()
    else:
        done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True)
        lines = done.stdout.splitlines()
    declared, moves, parents = read_states(lines)
    bad = []
    machines = config["machines"]
    for name in sorted(declared.keys() ^ machines.keys()):
        bad.append(f"[{name}] 機械が headless と states.json で揃っていない")
    untried = 0
    for name in sorted(declared.keys() & machines.keys()):
        spec = machines[name]
        known = states_of_spec(spec)
        if name in parents and parents[name] != spec.get("parent"):
            bad.append(f"[{name}] parent が headless と違う: {parents[name]}")
        for state in sorted(declared[name] - known):
            bad.append(f"[{name}] {state} が states.json の moves に無い")
        for state in sorted((set(spec.get("ends", [])) | set(spec["initial"]) | set(spec.get("unreached", {}))) - known):
            bad.append(f"[{name}] {state} が moves に無い")
        seen = set()
        passed = set()
        for machine, before, after, cause, tick in moves:
            if machine != name:
                continue
            seen.add(after)
            if before is None:
                if after not in spec["initial"]:
                    bad.append(f"[{name}] 回の始めが想定外: {after}")
                continue
            seen.add(before)
            passed.add((before, after))
            if after not in spec["moves"].get(before, []):
                bad.append(f"[{name}] 想定外の遷移: {before} -> {after} (きっかけ {cause}、tick {tick})")
        unreached = spec.get("unreached", {})
        for state in sorted(known - seen - unreached.keys()):
            bad.append(f"[{name}] {state} に入らない。直すか、入らない理由を unreached に書く")
        for state in sorted(seen & unreached.keys()):
            bad.append(f"[{name}] {state} に入るようになったので unreached から消す")
        untried += sum(1 for a, tos in spec["moves"].items() for b in tos if (a, b) not in passed)
    for line in sorted(set(bad)):
        print(f"{shown(game)}/states.json: {line}")
    print(f"states: 機械 {len(machines)} 個、{len(bad)} 件 (遊び手が通らない遷移 {untried} 本)")
    return not bad


def balance(game, headless):
    path = game_dir(game) / "balance.json"
    if not path.exists():
        print(f"balance: {shown(game)}/balance.json が無いので飛ばす")
        return True
    ok = True
    checks = json.loads(path.read_text())["checks"]
    all_jobs = []
    slices = []
    for check in checks:
        start = len(all_jobs)
        for seed in check.get("seeds", [0]):
            for args in check["runs"]:
                all_jobs.append([arg.replace("{seed}", str(seed)) for arg in args])
        slices.append((start, len(all_jobs)))
    def run_job(args):
        with _host_slot():
            return subprocess.run([headless, *args], capture_output=True, text=True, check=True, env=_with_slot_env()).stdout

    if len(all_jobs) <= 1:
        all_outputs = [run_job(args) for args in all_jobs]
    else:
        workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else min(_host_slot_count(), len(all_jobs))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            all_outputs = list(pool.map(run_job, all_jobs))
    for check, (start, end) in zip(checks, slices):
        outputs = all_outputs[start:end]
        found = [re.search(check["match"], output, re.M) for output in outputs]
        if check["measure"] == "rate":
            value = sum(1 for one in found if one) / len(outputs)
        else:
            numbers = [float(one.group(1)) for one in found if one]
            if len(numbers) != len(outputs):
                print(f"balance: {check['name']}: {len(outputs)} 回のうち {len(numbers)} 回しか match に当たらない")
                ok = False
                continue
            value = sum(numbers) / len(numbers)
        fits = check["min"] <= value <= check["max"]
        ok = ok and fits
        print(f"balance: {check['name']} {value:.2f} ({check['min']}..{check['max']})" + ("" if fits else f" [{shown(game)}/balance.json] 釣り合いが目標から外れた"))
    return ok


def replay_files(game):
    return sorted((game_dir(game) / "replays").glob("*.json"))


def replay_output(headless, replay):
    with _host_slot():
        done = subprocess.run([headless, *replay["args"]], capture_output=True, text=True, timeout=120, env=_with_slot_env())
    return done.stdout.splitlines()


def replays(game, headless):
    bad = 0
    files = replay_files(game)
    loaded = [(path, json.loads(path.read_text())) for path in files]
    if len(loaded) <= 1:
        outputs = [replay_output(headless, replay) for _, replay in loaded]
    else:
        workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else min(_host_slot_count(), len(loaded))
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            outputs = list(pool.map(lambda item: replay_output(headless, item[1]), loaded))
    for (path, replay), output in zip(loaded, outputs):
        if output == replay["expect"]:
            continue
        bad += 1
        at = next((i for i, (a, b) in enumerate(zip(replay["expect"], output)) if a != b), min(len(output), len(replay["expect"])))
        want = replay["expect"][at] if at < len(replay["expect"]) else "(終わり)"
        got = output[at] if at < len(output) else "(終わり)"
        print(f"{shown(game)}/replays/{path.name}: {at + 1} 行目が {want[:60]} のはずが {got[:60]} ({replay['why']})")
    if bad:
        print(f"同じ入力から違う結果になった。直すか、意図した変更なら python3 tools/verify.py update-replays {given(game)} {headless} で更新して差分を確かめる")
    print(f"replays: {len(files)} 本、{bad} 件")
    return bad == 0


def record(game, headless, name, why, args):
    directory = game_dir(game) / "replays"
    directory.mkdir(exist_ok=True)
    replay = {"why": why, "args": args}
    replay["expect"] = replay_output(headless, replay)
    write_json(directory / f"{name}.json", replay)
    print(f"{name}: {len(replay['expect'])} 行")


def update_replays(game, headless):
    for path in replay_files(game):
        replay = json.loads(path.read_text())
        replay["expect"] = replay_output(headless, replay)
        write_json(path, replay)


TEXT_CODES = ("ja", "en", "zh-CN", "zh-TW", "ko", "de", "es", "fr", "pl", "pt-BR", "ru", "it", "tr", "uk", "th", "vi")


def texts_ok(game):
    """web/texts/<言語>.txt の名前が engine の言語コードで、行が「key=文」(# の行と空の行は飛ばす) になっているか。"""
    ok = True
    folder = game_dir(game) / "web" / "texts"
    for path in sorted(folder.glob("*")) if folder.is_dir() else []:
        if path.name.startswith("."):
            continue
        if path.suffix != ".txt" or path.stem not in TEXT_CODES:
            print(f"assets: 文言のファイルの名前が言語コードでない: {path} (使えるのは {' '.join(TEXT_CODES)})")
            ok = False
            continue
        keys = set()
        for n, line in enumerate(path.read_text(encoding="utf-8").lstrip("\ufeff").splitlines(), 1):
            if not line.strip() or line.startswith("#"):
                continue
            key, equal, _ = line.partition("=")
            if not equal or not key:
                print(f"assets: {path}:{n}: 「key=文」の形でない")
                ok = False
            elif key in keys:
                print(f"assets: {path}:{n}: key {key} が 2 度ある")
                ok = False
            keys.add(key)
    return ok


def font_chars(path):
    """書体ファイル (ttf・otf・ttc) の cmap にある字の集合。読めない形なら None。"""
    data = path.read_bytes()
    base = struct.unpack(">I", data[12:16])[0] if data[:4] == b"ttcf" else 0
    if data[base:base + 4] not in (b"\0\1\0\0", b"OTTO", b"true"):
        return None
    chars = set()
    for k in range(struct.unpack(">H", data[base + 4:base + 6])[0]):
        tag, _, table, _ = struct.unpack(">4sIII", data[base + 12 + k * 16:base + 28 + k * 16])
        if tag != b"cmap":
            continue
        for s in range(struct.unpack(">H", data[table + 2:table + 4])[0]):
            platform, encoding, offset = struct.unpack(">HHI", data[table + 4 + s * 8:table + 12 + s * 8])
            if platform == 0 or (platform == 3 and encoding in (1, 10)):
                chars |= cmap_chars(data, table + offset)
    return chars


def cmap_chars(data, at):
    kind = struct.unpack(">H", data[at:at + 2])[0]
    chars = set()
    if kind == 4:
        count = struct.unpack(">H", data[at + 6:at + 8])[0] // 2
        ends = struct.unpack(f">{count}H", data[at + 14:at + 14 + count * 2])
        starts = struct.unpack(f">{count}H", data[at + 16 + count * 2:at + 16 + count * 4])
        deltas = struct.unpack(f">{count}H", data[at + 16 + count * 4:at + 16 + count * 6])
        ranges_at = at + 16 + count * 6
        ranges = struct.unpack(f">{count}H", data[ranges_at:ranges_at + count * 2])
        for k in range(count):
            for code in range(starts[k], ends[k] + 1):
                if code == 0xFFFF:
                    continue
                glyph = code + deltas[k]
                if ranges[k]:
                    place_at = ranges_at + k * 2 + ranges[k] + (code - starts[k]) * 2
                    glyph = struct.unpack(">H", data[place_at:place_at + 2])[0]
                    glyph = glyph + deltas[k] if glyph else 0
                if glyph & 0xFFFF:
                    chars.add(code)
    elif kind in (12, 13):
        for k in range(struct.unpack(">I", data[at + 12:at + 16])[0]):
            start, end, _ = struct.unpack(">III", data[at + 16 + k * 12:at + 28 + k * 12])
            chars.update(range(start, end + 1))
    elif kind == 6:
        first, count = struct.unpack(">HH", data[at + 6:at + 10])
        chars.update(range(first, first + count))
    elif kind == 0:
        chars.update(code for code in range(256) if data[at + 6 + code])
    return chars


def shown_chars(text):
    """文言のうち、書体から字を引く物 ({0:,} や {icon:名前} の印と、空白・制御の字は除く。{ruby:親:読み} は親と読みの字を見る)。"""
    expanded = re.sub(r"\{ruby:([^{}:\n]+):([^{}\n]+)\}", r"\1\2", text)
    rest = re.sub(r"\{[^{}]*\}", "", expanded)
    return {ch for ch in rest if not ch.isspace() and ord(ch) >= 32 and not 0xFE00 <= ord(ch) <= 0xFE0F and ch != "\u200d"}


def glyphs_ok(game, lines):
    """同梱の書体に、その言語の文言の字が全部あるか (headless の assets が report_texts で出す行と web/texts を見る)。"""
    fonts, baked = {}, {}
    for line in lines:
        parts = line.split("\t")
        if parts[0] == "glyph-font" and len(parts) == 3:
            fonts[parts[1]] = parts[2]
        elif parts[0] == "glyph-text" and len(parts) == 4:
            baked.setdefault((parts[1], parts[2]), bytearray()).extend(bytes.fromhex(parts[3]))
    folder = game_dir(game) / "web" / "fonts"
    if not fonts:
        if folder.is_dir() and any(folder.iterdir()):
            print("assets: headless の assets が engine::report_texts を呼ばないので、書体の字は見ない")
        return True
    texts = {key: bytes(value).decode("utf-8", "replace") for key, value in baked.items()}
    for path in sorted((game_dir(game) / "web" / "texts").glob("*.txt")):
        for line in path.read_text(encoding="utf-8").lstrip("\ufeff").splitlines():
            key, equal, value = line.partition("=")
            if equal and key and not line.startswith("#"):
                texts[(path.stem, key)] = value.replace("\\n", "\n").replace("\\\\", "\\")
    ok, loaded = True, {}
    for (code, key), text in sorted(texts.items()):
        file = fonts.get(code)
        if not file or not text:
            continue
        if file not in loaded:
            path = folder / file
            loaded[file] = font_chars(path) if path.is_file() else None
            if loaded[file] is None:
                print(f"assets: 書体 {path} の字の表を読めないので、字は見ない (ttf・otf・ttc だけ読む)")
        if loaded[file] is None:
            continue
        missing = sorted(ch for ch in shown_chars(text) if ord(ch) not in loaded[file])
        if missing:
            ok = False
            print(f"assets: 書体 {file} に無い字 {' '.join(missing[:12])} ({code} の {key})")
    return ok


def effects_without_wav(folder):
    config = folder / "kega.json"
    targets = json.loads(config.read_text(encoding="utf-8")).get("targets") if config.exists() else None
    if targets is not None and "win" not in targets:
        return []
    audio = folder / "web" / "audio"
    return [path.name for path in sorted(audio.glob("*.mp3")) if not path.name.startswith("bgm_") and not path.with_suffix(".wav").exists()]


def effects_ok(game):
    silent = effects_without_wav(game_dir(game))
    if silent:
        print(f"assets: {' '.join(silent)}: Windows の効果音は XAudio2 が .wav しか鳴らせず、tools/pack.py も bgm_ 以外の .mp3 を .pak に入れない。上の各ファイルと同名の .wav を web/audio/ に置くか、BGM ならファイル名を bgm_ で始める (Windows を出さないなら kega.json の targets から win を外す)")
    return not silent


def assets(game, headless):
    done = subprocess.run([headless, "assets"], capture_output=True, text=True)
    lines = [line for line in (done.stdout + done.stderr).splitlines() if line.strip()]
    for line in lines:
        if not line.startswith("glyph-"):
            print(line)
    if not texts_ok(game) or not glyphs_ok(game, lines) or not effects_ok(game):
        return False
    if done.returncode == 0:
        print("assets: 素材は全部在る")
        return True
    config = game_dir(game) / "verify.json"
    make = json.loads(config.read_text()).get("assets_make") if config.exists() else None
    print(f"assets: 読めない素材がある (素材の根は {headless}-assets。fonts と audio は {shown(game)}/web、meshes は {shown(game)}/web/models を焼いた物)")
    if make:
        print(f"assets: 素材を作るには: {make}")
    return False


def _run_captured(cmd, env=None, cwd=ROOT):
    t0 = time.monotonic()
    if _is_slot_dispatcher(cmd):
        done = subprocess.run(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        return done.returncode == 0, time.monotonic() - t0, done.stdout
    with _host_slot():
        done = subprocess.run(cmd, cwd=cwd, env=_with_slot_env(env), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return done.returncode == 0, time.monotonic() - t0, done.stdout


_TEST_TRACE = Path(__file__).resolve().parent / "test_trace.mjs"


def _format_test_output(test_name, raw_out, label):
    out = raw_out
    if out and not out.endswith("\n"):
        out += "\n"
    return f"{out}test: {test_name} ({label})\n"


def _run_game_tests(game, headless, cache=None, context=None, cancel=None):
    t0 = time.monotonic()
    gdir = game_dir(game)
    cfg = json.loads((gdir / "kega.json").read_text(encoding="utf-8"))
    targets = cfg.get("targets")
    has_roblox = targets is None or "roblox" in targets
    tests = cfg.get("tests", [])
    active = [name for name in tests if not (name.endswith(".luau") and not has_roblox)]
    unique_active = list(dict.fromkeys(active))

    snap_before = None
    cached_raw = {}
    if cache is not None and context is not None and unique_active:
        snap_before = verify_cache.tests_snapshot(ROOT, gdir, headless, context)
        cached_raw = cache.begin_tests(unique_active, snap_before)

    pending = [name for name in unique_active if name not in cached_raw]
    if not pending:
        if cache is not None and context is not None and unique_active:
            with cache.lock:
                cache.hits.add("test")
        out = "".join(_format_test_output(name, cached_raw[name], "cached") for name in active)
        return True, 0.0 if unique_active else time.monotonic() - t0, out

    stop = cancel or threading.Event()
    completed = {}
    completed_lock = threading.Lock()
    trace_paths = {}

    with temp_dir(prefix="kega-test-trace-") as trace_tmp:
        trace_dir = Path(trace_tmp)
        for idx, name in enumerate(pending):
            if not name.endswith(".luau"):
                trace_paths[name] = trace_dir / f"{idx}.json"

        def run_one(test_name):
            if stop.is_set():
                return None
            s0 = time.monotonic()
            with _host_slot():
                slot_env = _with_slot_env()
                if test_name.endswith(".luau"):
                    done = subprocess.run(["luau", "-O2", test_name], cwd=ROOT / "build" / "luau", stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=slot_env)
                else:
                    luau_dir = "build/luau" if has_roblox else "-"
                    cmd = ["node"]
                    if snap_before is not None and _TEST_TRACE.is_file():
                        cmd.extend(["--import", _TEST_TRACE.as_uri()])
                        slot_env["KEGA_TEST_TRACE"] = str(trace_paths[test_name])
                        slot_env["KEGA_TEST_GAME_DIR"] = str(gdir.resolve())
                    cmd.extend([str(gdir / "tests" / test_name), headless, str(gdir / "web" / "dist"), luau_dir])
                    done = subprocess.run(
                        cmd,
                        cwd=ROOT,
                        env=slot_env,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.STDOUT,
                        text=True,
                    )
            secs = int(time.monotonic() - s0 + 0.5)
            ok = done.returncode == 0
            entry = (ok, done.stdout, _format_test_output(test_name, done.stdout, f"{secs} s"))
            with completed_lock:
                completed[test_name] = entry
            return entry

        try:
            if len(pending) <= 1:
                for name in pending:
                    run_one(name)
            else:
                max_workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else min(_host_slot_count(), len(pending))
                with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
                    futures = [pool.submit(run_one, name) for name in pending]
                    try:
                        for fut in futures:
                            fut.result()
                    except BaseException:
                        stop.set()
                        for fut in futures:
                            fut.cancel()
                        raise
        finally:
            if snap_before is not None:
                with completed_lock:
                    passed = {name: completed[name][1] for name in pending if name in completed and completed[name][0]}
                if passed:
                    snap_after = verify_cache.tests_snapshot(ROOT, gdir, headless, context)
                    records = {
                        name: verify_cache.test_record(name, raw, snap_before, snap_after, trace_paths.get(name))
                        for name, raw in passed.items()
                    }
                    cache.finish_tests(records)

    ran = []
    for name in active:
        if name in cached_raw:
            ran.append((True, _format_test_output(name, cached_raw[name], "cached")))
        elif name in completed:
            ran.append((completed[name][0], completed[name][2]))
        else:
            ran.append((False, ""))
    failed = sum(1 for ok, _ in ran if not ok)
    out = "".join(text for _, text in ran)
    if failed:
        out += f"{failed} 個のテストが失敗した\n"
    return failed == 0, time.monotonic() - t0, out


def _run_traces(game, headless, states_env):
    def read_states_output():
        prepared = states_env.result().get("KEGA_STATES_FILE")
        if prepared:
            return Path(prepared).read_text(encoding="utf-8").splitlines()
        with _host_slot():
            return tla.states_lines(headless, load_config(game), env=_with_slot_env())

    def run_trace(cmd):
        with _host_slot():
            return tla.subprocess.run(cmd, capture_output=True, text=True, env=_with_slot_env())

    t0 = time.monotonic()
    workers = 1 if os.environ.get("KEGA_SLOT_HELD") == "1" else _host_slot_count()
    checks = tla.trace_results(game, headless, read_states_output, runner=run_trace, max_workers=workers)
    return all(check[0] for check in checks.values()), time.monotonic() - t0, json.dumps(checks, ensure_ascii=False)


def verify_all(raw_game, headless, kizu, version_ok, version_s, built_ok, ir_file):
    directory = ROOT / "build" / ".verify-cache"
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / "verify.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return _verify_all(raw_game, headless, kizu, version_ok, version_s, built_ok, ir_file)


def _game_has_roblox(game):
    path = game_dir(game) / "kega.json"
    if not path.is_file():
        return True
    try:
        targets = json.loads(path.read_text(encoding="utf-8")).get("targets")
    except (OSError, ValueError):
        return True
    return targets is None or "roblox" in targets


def _verify_all(raw_game, headless, kizu, version_ok, version_s, built_ok, ir_file):
    _lower_priority()
    game = named(raw_game)
    web = os.environ.get("KEGA_VERIFY_WEB") == "1"
    fast = (not web) and os.environ.get("KEGA_VERIFY_FAST") == "1"
    full = os.environ.get("KEGA_VERIFY_FULL") == "1"
    if fast:
        print("verify: 高速反復モード (--fast)。コミット前に ./kega verify <ゲーム>、Web リリース前に ./kega verify --web <ゲーム> を実行")
    elif not web:
        print("verify: Web 実ブラウザ検証はリリース前ゲート (./kega verify --web <ゲーム>) で実行")
    config = config_of(game)
    load_limit = config.get("budgets", {}).get("web_first_load_mb")
    py = sys.executable
    verify_py = str(ROOT / "tools" / "verify.py")
    held = os.environ.get("KEGA_SLOT_HELD") == "1"
    slots = 1 if held else _host_slot_count()
    workers = 1 if held else max(2, slots)
    build_workers = 1 if held else min(3, slots)
    rule_workers = 1 if held else slots
    base_env = {**os.environ, "KEGA_VERIFY_CHILD": "1", "KEGA_RULES_SCOPE": "game",
                "KEGA_RULE_WORKERS": str(rule_workers)}
    context = (verify_cache.runtime(), web)
    cache_dir = ROOT / "build" / ".verify-cache"
    base_env.update(KEGA_RULE_CACHE=str(cache_dir), KEGA_RULE_CONTEXT=str(context))
    identity = hashlib.sha256(str(game_dir(game).resolve()).encode()).hexdigest()[:16]
    suffix = "-web" if web else ""
    cache = verify_cache.Cache(cache_dir / f"{game}-{identity}{suffix}.json")
    engine_cache = verify_cache.Cache(cache_dir / f"engine-rules{suffix}.json", full=web)
    engine_env = {**base_env, "KEGA_RULES_SCOPE": "engine", "KEGA_RULES_MODE": "all"}
    loaded = load_rules(game)
    engine_rules = {r["id"] for p, r in loaded if verify_cache.engine_rule(p, r, ROOT)}
    skip_engine = fast or (not full and os.environ.get("KEGA_VERIFY_ENGINE") != "1" and is_clean_external_submodule(game))
    def engine_key():
        current = config_of(game)
        overrides = {
            field: {key: value for key, value in current.get(field, {}).items() if key in engine_rules}
            for field in ("exclude", "limits")
        }
        return verify_cache.engine_key(ROOT, (context, overrides))

    web_steps = ["touch", "text-web"] if web else []
    if web and load_limit is not None:
        web_steps.append("first-load")

    loaded_rules = [(p, r) for p, r in loaded if not verify_cache.engine_rule(p, r, ROOT)]
    generated_rules = [(p, r) for p, r in loaded_rules if r.get("kind") == "generated"]
    has_generated = bool(generated_rules) and not fast
    if has_generated and not full and all(r.get("inputs") for _, r in generated_rules):
        if all(_rule_cache_for(cache_dir, p).hit("generated", _generated_key(p, r, game, str(context))) for p, r in generated_rules):
            has_generated = False
    has_serial = (not fast) and any(r.get("id") in SERIAL_RULE_IDS for _, r in loaded_rules)
    has_roblox = _game_has_roblox(game)
    has_core = has_core_layer(game)
    if has_core:
        rules_ok, rule_count, bad_count = core_rules_only(game)
        if not rules_ok:
            print(f"core: 境界ルール {rule_count} 個、{bad_count} 件の違反")
            print("verify: core FAIL (0 s)")
            return False

    pipeline = built_ok is None
    if fast:
        native_stages = ("replays", "assets")
        web_stages = ("test",)
    else:
        native_stages = ("states", "replays", "balance", "assets", "layout", "text", "trace-mbt", "code")
        web_stages = ("test", "budgets")
    core_steps = ("core",) if has_core else ()
    keys, hits = {}, {}
    results = dict.fromkeys((*core_steps, *native_stages, *web_stages, "trace", "mbt", *web_steps), (False, 0.0, ""))

    def load_keys(ready):
        batch = verify_cache.stage_keys(ROOT, game_dir(game), headless, ready, context)
        keys.update(batch)
        hits.update(cache.begin(batch))

    def cached(step, fn, *args):
        if step in hits:
            return hits[step]
        return fn(*args)

    spec_stage = "koto" if fast else "spec"
    needs_spec = not fast or (game_dir(game) / "states.json").is_file()

    def spec():
        def key():
            return verify_cache.stage_key(ROOT, game_dir(game), headless, spec_stage, context)
        mode = "koto" if fast else "check"
        return cache.run(spec_stage, key, _run_captured, [py, str(ROOT / "tools" / "tla.py"), mode, raw_game], base_env,
                         cacheable=lambda output: "TLC なし" not in output)

    def run_core():
        def key():
            return verify_cache.stage_key(ROOT, game_dir(game), headless, "core", context)
        command = [py, verify_py, "core", raw_game, kizu]
        if core_tests(game_dir(game)):
            return _run_captured(command, base_env)
        return cache.run("core", key, _run_captured, command, base_env)

    with temp_dir(prefix="kega-verify-") as tmp:
        tmp_path = Path(tmp)
        meta_par = tmp_path / "rules-par.json"
        env_par = {**base_env, "KEGA_RULES_MODE": "fast" if fast else "parallel", "KEGA_RULES_META": str(meta_par)}

        def prepare_states():
            if not (game_dir(game) / "states.json").exists():
                return base_env
            try:
                cfg = load_config(game)
                states_file = tmp_path / "states.txt"
                with _host_slot():
                    with states_file.open("w", encoding="utf-8") as out:
                        done = subprocess.run([headless, *cfg["runs"]], stdout=out, stderr=subprocess.PIPE, env=_with_slot_env())
            except (OSError, ValueError, KeyError, TypeError):
                return base_env
            # WHY: Each check reports the normal standalone error on sampling failure.
            if done.returncode != 0:
                return base_env
            return {**base_env, "KEGA_STATES_FILE": str(states_file)}

        states_env = concurrent.futures.Future()

        def states_then_layout():
            needs_states = any(step not in hits for step in ("states", "layout", "trace-mbt"))
            try:
                env = prepare_states() if needs_states else base_env
            except Exception as error:
                states_env.set_exception(error)
                raise
            states_env.set_result(env)
            states_result = cached("states", _run_captured, [py, verify_py, "states", raw_game, headless], env)
            layout_result = cached("layout", _run_captured, [py, str(ROOT / "tools" / "layout.py"), raw_game, headless], env)
            return states_result, layout_result

        def build(target):
            return _run_captured([str(ROOT / "build" / "kega"), "_verify-build", raw_game, target])

        def assets_then_text():
            assets_result = cached("assets", _run_captured, [py, verify_py, "assets", raw_game, headless], base_env)
            text_result = (False, 0.0, "")
            if assets_result[0]:
                text_result = cached("text", _run_captured, [py, str(ROOT / "tools" / "text_card.py"), raw_game, headless], base_env)
            return assets_result, text_result

        if fast:
            build_targets = ("native", "web-fast", "luau") if has_roblox else ("native", "web-fast")
            web_target = "web-fast"
            ir_target = "luau" if has_roblox else None
        else:
            build_targets = ("native", "web", "luau") if has_roblox else ("native", "web", "ir")
            web_target = "web"
            ir_target = "luau" if has_roblox else "ir"

        cancel = threading.Event()
        with (concurrent.futures.ThreadPoolExecutor(max_workers=build_workers) as builders,
              concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool):
            futs = {}
            # WHY: Separate build slots let the native checks start even while
            # the Wasm optimizer is still running.
            builds = {target: builders.submit(build, target) for target in build_targets} if pipeline else {}
            if needs_spec and not has_generated:
                futs[spec_stage] = pool.submit(spec)
            if has_core and not has_generated:
                futs["core"] = pool.submit(run_core)
            if pipeline:
                native_ok = builds["native"].result()[0]
            else:
                native_ok = built_ok

            gen_ok, gen_dt, gen_out, gen_bad = True, 0.0, "", 0
            if has_generated:
                # WHY: Generated rules temporarily replace files that other checks read.
                for future in builds.values():
                    future.result()
                meta_gen = tmp_path / "rules-gen.json"
                env_gen = {**base_env, "KEGA_RULES_MODE": "generated", "KEGA_RULES_META": str(meta_gen)}
                gen_ok, gen_dt, gen_out = _run_captured([py, verify_py, "rules", raw_game, kizu], env=env_gen)
                if meta_gen.is_file():
                    gen_bad = json.loads(meta_gen.read_text(encoding="utf-8")).get("bad", 0)
                futs["spec"] = pool.submit(spec)
                if has_core:
                    futs["core"] = pool.submit(run_core)

            if native_ok:
                load_keys(native_stages)
                if fast:
                    futs["replays"] = pool.submit(cached, "replays", _run_captured, [py, verify_py, "replays", raw_game, headless], base_env)
                    futs["assets"] = pool.submit(cached, "assets", _run_captured, [py, verify_py, "assets", raw_game, headless], base_env)
                else:
                    futs["states_layout"] = pool.submit(states_then_layout)
                    if pipeline:
                        futs["trace-mbt"] = pool.submit(cached, "trace-mbt", _run_traces, game, headless, states_env)
                    futs["assets_text"] = pool.submit(assets_then_text)
                    for step in ("replays", "balance"):
                        futs[step] = pool.submit(cached, step, _run_captured, [py, verify_py, step, raw_game, headless], base_env)
                    futs["code"] = pool.submit(cached, "code", _run_captured, [py, str(ROOT / "tools" / "tla.py"), "code", raw_game, headless], base_env)

            web_ok = builds[web_target].result()[0] if pipeline else built_ok
            if not fast and native_ok and web_ok:
                load_keys(("budgets",))
                wat = ROOT / "build" / f"{game}-web.wat"
                budget_env = {**base_env, "KEGA_WEB_WAT": str(wat)} if pipeline and wat.is_file() else base_env
                futs["budgets"] = pool.submit(cached, "budgets", _run_captured, [py, verify_py, "budgets", raw_game, headless], budget_env)
                if web:
                    futs["touch"] = pool.submit(_run_captured, [py, str(ROOT / "tools" / "touch_run.py"), raw_game], base_env)
                    if load_limit is not None:
                        futs["first-load"] = pool.submit(_run_captured, [py, verify_py, "first-load", raw_game], base_env)

                    def web_text():
                        if futs["assets_text"].result()[0][0]:
                            return _run_captured([py, str(ROOT / "tools" / "text_card.py"), raw_game, headless, "--web"], base_env)
                        return False, 0.0, ""

                    futs["text-web"] = pool.submit(web_text)

            # WHY: Game command rules and test scripts can consume any target.
            luau_ok = (builds[ir_target].result()[0] if ir_target else True) if pipeline else built_ok
            if not fast and luau_ok and ir_file and ir_file != "-" and Path(ir_file).is_file():
                env_par["KEGA_IR_FILE"] = ir_file
            futs["rules_par"] = pool.submit(_run_captured, [py, verify_py, "rules", raw_game, kizu], env_par)
            if skip_engine:
                skip_reason = "--fast" if fast else "clean submodule"
                engine_future = None
                engine_result = (True, 0.0, f"rules: engine skipped ({skip_reason})\n")
            else:
                engine_future = pool.submit(engine_cache.run, "rules", engine_key, _run_captured,
                                            [py, verify_py, "rules", raw_game, kizu], engine_env)
            if native_ok and web_ok and luau_ok:
                futs["test"] = pool.submit(_run_game_tests, game, headless, cache=cache, context=context, cancel=cancel)

            if not fast and native_ok and not pipeline:
                env = states_env.result()
                futs["trace-mbt"] = pool.submit(cached, "trace-mbt", _run_captured, [py, str(ROOT / "tools" / "tla.py"), "verify-traces", raw_game, headless], env)

            try:
                for key, fut in futs.items():
                    if key == "assets_text":
                        results["assets"], results["text"] = fut.result()
                    elif key == "states_layout":
                        results["states"], results["layout"] = fut.result()
                    elif key == "trace-mbt":
                        results[key] = fut.result()
                        ok, dt, output = results[key]
                        try:
                            checks = json.loads(output)
                            trace, mbt = checks["trace"], checks["mbt"]
                            if ok != (trace[0] and mbt[0]):
                                raise ValueError("trace and MBT results disagree with the exit status")
                            results["trace"], results["mbt"] = trace, mbt
                        except (ValueError, KeyError, TypeError, IndexError):
                            results[key] = results["trace"] = (False, dt, output)
                            results["mbt"] = (False, 0.0, "")
                        if key in cache.hits:
                            for step in ("trace", "mbt"):
                                results[step] = (results[step][0], 0.0, results[step][2])
                                cache.hits.add(step)
                    else:
                        results[key] = fut.result()
            except BaseException:
                cancel.set()
                raise

        if engine_future is not None:
            engine_result = engine_future.result()
        for target, future in builds.items():
            results[f"build-{target}"] = future.result()

        if keys.keys() - hits.keys():
            after = verify_cache.stage_keys(ROOT, game_dir(game), headless, keys, context)
            cache.finish(keys, after, results)

        ser_ok, ser_dt, ser_out, ser_bad = True, 0.0, "", 0
        if has_serial:
            meta_ser = tmp_path / "rules-ser.json"
            env_ser = {**base_env, "KEGA_RULES_MODE": "serial", "KEGA_RULES_META": str(meta_ser)}
            ser_ok, ser_dt, ser_out = _run_captured([py, verify_py, "rules", raw_game, kizu], env=env_ser)
            if meta_ser.is_file():
                ser_bad = json.loads(meta_ser.read_text(encoding="utf-8")).get("bad", 0)

        par_ok, par_dt, par_out = results["rules_par"]
        par_meta = json.loads(meta_par.read_text(encoding="utf-8")) if meta_par.is_file() else {}
        par_bad = par_meta.get("bad", 0) if meta_par.is_file() else (0 if par_ok else 1)
        engine_bad = sum(int(n) for n in re.findall(r"^rules: \d+ 個、(\d+) 件$", engine_result[2], re.M)) or (0 if engine_result[0] else 1)
        rules_bad = engine_bad + gen_bad + par_bad + ser_bad
        shown_total = par_meta.get("total", len(loaded_rules)) if fast else (len(loaded_rules) if skip_engine else len(loaded))
        rules_out = gen_out + par_out + ser_out + f"rules: {shown_total} 個、{rules_bad} 件\n"
        results["rules"] = (engine_result[0] and gen_ok and par_ok and ser_ok, engine_result[1] + gen_dt + par_dt + ser_dt, engine_result[2] + ("rules: engine cached\n" if "rules" in engine_cache.hits else "") + rules_out)
        results["version"] = (version_ok, float(version_s), "")

    if fast:
        order = [
            "version",
            *(f"build-{target}" for target in builds),
            "rules",
            *core_steps,
            "test",
            "replays",
            "assets",
            *(["koto"] if needs_spec else []),
        ]
    else:
        order = [
            "version",
            *(f"build-{target}" for target in builds),
            "rules",
            *core_steps,
            "test",
            "budgets",
            "states",
            "replays",
            "balance",
            "assets",
            "layout",
            "text",
            *web_steps,
            "spec",
            "trace",
            "mbt",
            "code",
        ]
    for step in order:
        out = results[step][2]
        if out:
            sys.stdout.write(out)
            if not out.endswith("\n"):
                sys.stdout.write("\n")
    all_ok = True
    for step in order:
        ok, dt, _ = results[step]
        all_ok = all_ok and ok
        secs = int(dt + 0.5)
        status = "ok" if ok else "FAIL"
        suffix = ", cached" if step in cache.hits else ""
        print(f"verify: {step} {status} ({secs} s{suffix})")
    if any(not results[step][0] for step in order if step in SAMPLE_STEPS):
        tell_leftovers(game)
    return all_ok


def main():
    if sys.argv[1:2] == ["all"] and "--web" in sys.argv[9:]:
        sys.argv.remove("--web")
        os.environ["KEGA_VERIFY_WEB"] = "1"
    if sys.argv[1:2] == ["all"] and "--fast" in sys.argv[9:]:
        sys.argv.remove("--fast")
        os.environ["KEGA_VERIFY_FAST"] = "1"
    if "--full" in sys.argv:
        sys.argv.remove("--full")
        os.environ["KEGA_VERIFY_FULL"] = "1"
    if len(sys.argv) >= 6 and sys.argv[1] == "record":
        record(named(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6:])
        return
    if len(sys.argv) == 4 and sys.argv[1] == "update-replays":
        update_replays(named(sys.argv[2]), sys.argv[3])
        return
    if len(sys.argv) == 3 and sys.argv[1] == "ratchet":
        ratchet(named(sys.argv[2]))
        return
    if len(sys.argv) == 4 and sys.argv[1] == "fmt":
        sys.exit(0 if write_fmt(named(sys.argv[2]), sys.argv[3]) else 1)
    if len(sys.argv) == 3 and sys.argv[1] == "first-load":
        game = named(sys.argv[2])
        limit = config_of(game).get("budgets", {}).get("web_first_load_mb")
        sys.exit(0 if limit is None or first_load(game, limit) else 1)
    if len(sys.argv) == 9 and sys.argv[1] == "all":
        done = verify_all(
            sys.argv[2],
            sys.argv[3],
            sys.argv[4],
            sys.argv[5] == "1",
            int(sys.argv[6]),
            None if sys.argv[7] == "build" else sys.argv[7] == "1",
            sys.argv[8],
        )
        sys.exit(0 if done else 1)
    if len(sys.argv) != 4 or sys.argv[1] not in ("rules", "core", "budgets", "states", "replays", "balance", "assets"):
        sys.exit(__doc__)
    done = {"rules": rules, "core": core, "budgets": budgets, "states": states, "replays": replays, "balance": balance, "assets": assets}[sys.argv[1]](named(sys.argv[2]), sys.argv[3])
    if not done and sys.argv[1] == "core":
        tell_leftovers(named(sys.argv[2]))
    sys.exit(0 if done else 1)


if __name__ == "__main__":
    main()
