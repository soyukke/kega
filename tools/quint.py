#!/usr/bin/env python3
"""states.json から Quint の仕様を作って確かめる (./kega verify の spec の段)。

  python3 tools/quint.py check <ゲーム>

仕様は build/<ゲーム>-spec/<ゲーム>_states.qnt に作る。1 歩で 1 つの機械が移り、子の機械は親が親の状態の間だけ移る。親を持たない機械が
子を持つ状態へ入ると (新しい回)、子孫は reset (省くと initial) に戻る。確かめること:
  - 宣言: 移れない状態が ends に無いか、どの状態からも ends へ行けるか (ends のある機械だけ)。機械ごとのグラフで調べる
  - Quint: 型検査と、ランダムな実行で全部の状態へ入れるか、行き止まりに着かないか

Quint は npx で QUINT_VERSION を使う。取れなければ Quint の分だけ飛ばす。
"""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUINT_VERSION = "0.33.0"


def load(game):
    return json.loads((ROOT / "games" / game / "states.json").read_text())["machines"]


def states_of(spec):
    found = list(spec["moves"])
    for tos in spec["moves"].values():
        found += [to for to in tos if to not in found]
    return found


def quoted(names):
    return ", ".join(f'"{name}"' for name in names)


def var(machine):
    return "m_" + machine


def module_name(game):
    return re.sub(r"\W", "_", game) + "_states"


def descendants(machines, name):
    found = []
    for child, spec in machines.items():
        if spec.get("parent", [None])[0] == name:
            found += [child, *descendants(machines, child)]
    return found


def scope(machines, name, before, after):
    """機械 name の移り変わりを数える条件: 先祖がみな、前か後に親の状態にいる (engine の states_watch と同じ)。"""
    terms = []
    spec = machines[name]
    while "parent" in spec:
        parent, state = spec["parent"]
        terms.append(f'({before(parent)} == "{state}" or {after(parent)} == "{state}")')
        spec = machines[parent]
    return terms


def move_action(machines, name):
    spec = machines[name]
    guards = [f"{var(name)}_moves.exists(m => m._1 == {var(name)})"]
    current = machines[name]
    while "parent" in current:
        parent, state = current["parent"]
        guards.append(f'{var(parent)} == "{state}"')
        current = machines[parent]
    below = descendants(machines, name) if "parent" not in spec else []
    entered = [state for state in spec["moves"] if any(machines[c].get("parent", [None, None])[1] == state and machines[c]["parent"][0] == name for c in below)]
    lines = [f"  action move_{name} = all {{"]
    lines += [f"    {guard}," for guard in guards]
    lines.append(f"    nondet m = {var(name)}_moves.filter(m => m._1 == {var(name)}).oneOf()")
    lines.append("    all {")
    lines.append(f"      {var(name)}' = m._2,")
    for other in machines:
        if other == name:
            continue
        if other in below and entered:
            start = machines[other].get("reset", machines[other]["initial"])[0]
            lines.append(f'      {var(other)}\' = if (Set({quoted(entered)}).contains(m._2)) "{start}" else {var(other)},')
        else:
            lines.append(f"      {var(other)}' = {var(other)},")
    lines += ["    },", "  }"]
    return lines


def generate(game):
    machines = load(game)
    out = [f"module {module_name(game)} {{", f"  // GENERATED: tools/quint.py from games/{game}/states.json", ""]
    for name, spec in machines.items():
        pairs = ", ".join(f'("{a}", "{b}")' for a, tos in spec["moves"].items() for b in tos)
        pairs_set = f"Set({pairs})" if pairs else "Set()"
        out.append(f"  pure val {var(name)}_moves: Set[(str, str)] = {pairs_set}")
        out.append(f"  pure val {var(name)}_ends: Set[str] = Set({quoted(spec.get('ends', []))})")
        out.append(f"  var {var(name)}: str")
    out += ["", "  action init = all {"]
    out += [f"    nondet v = Set({quoted(spec['initial'])}).oneOf() {var(name)}' = v," for name, spec in machines.items()]
    out += ["  }", ""]
    for name in machines:
        out += move_action(machines, name)
    out += ["", "  action step = any {"]
    out += [f"    move_{name}," for name in machines]
    out += ["  }", ""]
    for name, spec in machines.items():
        for state in states_of(spec):
            out.append(f'  val reached_{name}__{state} = {var(name)} == "{state}"')
    dead = [f"({var(name)}_ends.contains({var(name)}) or {var(name)}_moves.exists(m => m._1 == {var(name)}))" for name in machines]
    out += ["", "  val no_dead_end = and {"]
    out += [f"    {term}," for term in dead]
    out += ["  }", "}", ""]
    directory = ROOT / "build" / f"{game}-spec"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{module_name(game)}.qnt"
    path.write_text("\n".join(out))
    return path


def graph_problems(machines):
    bad = []
    for name, spec in machines.items():
        ends = set(spec.get("ends", []))
        for state in states_of(spec):
            if not spec["moves"].get(state) and state not in ends:
                bad.append(f"[{name}] {state} は行き止まり。moves を足すか ends に書く")
        if not ends:
            continue
        can_end = set(ends)
        grew = True
        while grew:
            grew = False
            for a, tos in spec["moves"].items():
                if a not in can_end and can_end & set(tos):
                    can_end.add(a)
                    grew = True
        for state in states_of(spec):
            if state not in can_end:
                bad.append(f"[{name}] {state} から ends へ行けない")
    return bad


def quint(*args):
    return subprocess.run(["npx", "-y", f"@informalsystems/quint@{QUINT_VERSION}", *args], capture_output=True, text=True)


def quint_ready():
    try:
        done = quint("--version")
    except OSError:
        return False
    return done.returncode == 0


def simulate(game, path, machines):
    bad = []
    done = quint("typecheck", str(path))
    if done.returncode != 0:
        return [f"型検査が落ちた: {(done.stdout + done.stderr).strip()[-400:]}"]
    witnesses = [f"reached_{name}__{state}" for name, spec in machines.items() for state in states_of(spec)]
    done = quint("run", str(path), "--backend", "typescript", "--seed", "0x1", "--max-samples", "3000", "--max-steps", "80", "--invariant", "no_dead_end", "--witnesses", *witnesses)
    output = done.stdout + done.stderr
    if done.returncode != 0:
        return [f"quint run が落ちた (行き止まり): {output.strip()[-400:]}"]
    counted = dict(re.findall(r"(reached_\w+) was witnessed in (\d+)", output))
    for name in witnesses:
        if int(counted.get(name, 0)) == 0:
            machine, state = name[len("reached_"):].split("__")
            bad.append(f"[{machine}] {state} へ仕様の上で入れない")
    return bad


def check(game):
    machines = load(game)
    path = generate(game)
    bad = graph_problems(machines)
    used = "宣言のグラフだけ (Quint が取れない)"
    if quint_ready():
        used = f"Quint {QUINT_VERSION}"
        bad += simulate(game, path, machines)
    for line in bad:
        print(f"games/{game}/states.json: {line}")
    print(f"spec: {used}、{len(bad)} 件")
    return not bad


def main():
    if len(sys.argv) != 3 or sys.argv[1] != "check":
        sys.exit(__doc__)
    sys.exit(0 if check(sys.argv[2]) else 1)


main()
