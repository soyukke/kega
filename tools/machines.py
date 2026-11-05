#!/usr/bin/env python3
"""games/<ゲーム>/states.json に、コードから読んだ機械 (games/<ゲーム>/machines.json) を重ねる。

machines.json は headless の `machines` の出力を std::machine の JSON のまま残した物で、`python3 tools/quint.py code` が今のコードと比べる。
そこにある機械の initial・moves・ends は states.json に書かず、parent・unreached だけを書く。
"""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def split_broken(text):
    """broken の行とそれに続く 2 行 (何が・どこで) を分けて、(残りの行, 問題の列) を返す。"""
    rest, broken, lines = [], [], text.splitlines()
    at = 0
    while at < len(lines):
        if lines[at] == "broken":
            broken.append(" ".join(lines[at + 1:at + 3]))
            at += 3
        else:
            rest.append(lines[at])
            at += 1
    return rest, broken


def read_output(lines):
    """`machines` の行 (機械の名前、std::machine の JSON、の繰り返し) を読む。"""
    tables, name, lines_of = {}, None, []
    for line in lines:
        if name is None:
            if line.strip():
                name = line.strip()
            continue
        lines_of.append(line)
        if line == "}":
            tables[name] = json.loads("\n".join(lines_of))
            name, lines_of = None, []
    return tables


def state_name(name):
    return re.sub(r"(?<!^)([A-Z])", r"_\1", name).lower()


def spec_of(table):
    """std::machine の表を states.json の機械の形にする。結果が ignored の組と、again でない自分への組は移り変わりに数えない。"""
    moves = {state_name(state): [] for state in table["states"]}
    for move in table["moves"]:
        source, target = state_name(move["from"]), state_name(move["to"])
        outcome = move["outcome"].lower()
        if outcome == "ignored" or (source == target and outcome != "again"):
            continue
        if target not in moves[source]:
            moves[source].append(target)
    spec = {"initial": [state_name(table["start"])], "moves": moves}
    if table["ends"]:
        spec["ends"] = [state_name(state) for state in table["ends"]]
    return spec


def load_config(game):
    directory = ROOT / "games" / game
    config = json.loads((directory / "states.json").read_text())
    generated = directory / "machines.json"
    if generated.exists():
        for name, table in json.loads(generated.read_text()).items():
            config["machines"].setdefault(name, {}).update(spec_of(table))
    return config
