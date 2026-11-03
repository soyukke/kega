#!/usr/bin/env python3
"""./kega verify の検査: ルール (engine/rules と games/<ゲーム>/rules) と予算 (games/<ゲーム>/verify.json の budgets)。

  python3 tools/verify.py rules <ゲーム> <kizu>
  python3 tools/verify.py budgets <ゲーム> <headless>

ルールは 1 つの JSON で、kind ごとに次を書く。どれも id・message (直し方) と、root (kega か game)・files・exclude (glob) を持つ。
  pattern    pattern (正規表現) がコードの行に出たら落とす (コメントと文字列は見ない)。bad と good (落ちる例と通る例) も書き、毎回確かめる
  fmt        kizu fmt で変わるファイルを落とす。exclude に書いたファイルが整ったら、exclude から消すよう落とす
  generated  command (game の dir で流す) を流して outputs が変わったら落とし、元に戻す
verify.json の exclude にルールの id ごとの除外を足せる。
"""

import gzip
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def code_of(line):
    if line.lstrip().startswith("\\\\"):
        return ""
    return re.sub(r'"[^"]*"', '""', line).split("//")[0]


def matched(pattern, text):
    return re.search(pattern, code_of(text)) is not None


def config_of(game):
    path = ROOT / "games" / game / "verify.json"
    return json.loads(path.read_text()) if path.exists() else {}


def load_rules(game):
    dirs = [ROOT / "engine" / "rules", ROOT / "games" / game / "rules"]
    return [(path, json.loads(path.read_text())) for d in dirs if d.is_dir() for path in sorted(d.glob("*.json"))]


def targets(rule, game, excluded):
    base = ROOT if rule.get("root") == "kega" else ROOT / "games" / game
    found = sorted({path for pattern in rule.get("files", []) for path in base.glob(pattern)})
    skip = {path for pattern in excluded for path in base.glob(pattern)}
    return base, found, skip


def check_pattern(rule, game, excluded, say):
    for key in ("bad", "good"):
        if key not in rule:
            say(rule["id"], f"ルールに {key} の例が要る")
            return
    if not matched(rule["pattern"], rule["bad"]):
        say(rule["id"], f"bad の例が落ちない: {rule['bad']}")
    if matched(rule["pattern"], rule["good"]):
        say(rule["id"], f"good の例が落ちる: {rule['good']}")
    base, found, skip = targets(rule, game, excluded)
    if not found:
        say(rule["id"], f"当たるファイルが無い: {rule['files']}")
    for path in found:
        if path in skip:
            continue
        for number, line in enumerate(path.read_text().splitlines(), 1):
            if matched(rule["pattern"], line):
                say(rule["id"], rule["message"], path, number)


def check_fmt(rule, game, excluded, kizu, say):
    base, found, skip = targets(rule, game, excluded)
    if not found:
        say(rule["id"], f"当たるファイルが無い: {rule['files']}")
    for path in found:
        done = subprocess.run([kizu, "fmt", str(path)], capture_output=True)
        same = done.returncode == 0 and done.stdout == path.read_bytes()
        if path in skip and same:
            say(rule["id"], "整っているので exclude から消す", path)
        elif path not in skip and not same:
            say(rule["id"], rule["message"], path)


def check_generated(rule, game, say):
    base = ROOT / "games" / game
    before = {name: (base / name).read_bytes() for name in rule["outputs"]}
    done = subprocess.run(rule["command"], cwd=base, capture_output=True, text=True)
    if done.returncode != 0:
        say(rule["id"], f"{' '.join(rule['command'])} が失敗: {done.stderr.strip()[-200:]}")
    for name, old in before.items():
        path = base / name
        if path.read_bytes() != old:
            path.write_bytes(old)
            say(rule["id"], rule["message"], path)


def rules(game, kizu):
    excludes = config_of(game).get("exclude", {})
    bad = []

    def say(rule_id, message, path=None, line=None):
        where = ""
        if path is not None:
            where = str(path.relative_to(ROOT)) + (f":{line}" if line else "") + ": "
        bad.append(f"{where}[{rule_id}] {message}")

    loaded = load_rules(game)
    for path, rule in loaded:
        excluded = rule.get("exclude", []) + excludes.get(rule["id"], [])
        kind = rule.get("kind")
        if kind == "pattern":
            check_pattern(rule, game, excluded, say)
        elif kind == "fmt":
            check_fmt(rule, game, excluded, kizu, say)
        elif kind == "generated":
            check_generated(rule, game, say)
        else:
            say(rule.get("id", path.name), f"kind が分からない: {kind}")
    for line in bad:
        print(line)
    print(f"rules: {len(loaded)} 個、{len(bad)} 件")
    return not bad


def budgets(game, headless):
    config = config_of(game).get("budgets", {})
    ok = True
    wasm_limit = config.get("wasm_gzip_kb")
    if wasm_limit is not None:
        wasm = ROOT / "games" / game / "web" / "dist" / "app.wasm"
        size = len(gzip.compress(wasm.read_bytes(), 9)) / 1024
        fits = size <= wasm_limit
        ok = ok and fits
        print(f"budget: wasm gzip {size:.1f}KB / {wasm_limit}KB" + ("" if fits else f" [games/{game}/verify.json の budgets] 減らすか、理由があれば上限を上げる"))
    items = config.get("overlay_items")
    if items is not None:
        most = 0
        for args in items["runs"]:
            output = subprocess.run([headless, *args], capture_output=True, text=True, check=True).stdout
            most = max(most, *(int(found) for found in re.findall(items["match"], output)))
        fits = most <= items["limit"]
        ok = ok and fits
        print(f"budget: 画面の部品 {most} / {items['limit']}" + ("" if fits else " 部品を減らす (1 フレーム 1024 個まで。あふれると後から描く物が消える)"))
    if wasm_limit is None and items is None:
        print(f"budget: games/{game}/verify.json に budgets が無い")
    return ok


def main():
    if len(sys.argv) != 4 or sys.argv[1] not in ("rules", "budgets"):
        sys.exit(__doc__)
    done = rules(sys.argv[2], sys.argv[3]) if sys.argv[1] == "rules" else budgets(sys.argv[2], sys.argv[3])
    sys.exit(0 if done else 1)


main()
