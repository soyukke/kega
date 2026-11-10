#!/usr/bin/env python3
"""states.json から Quint の仕様を作って確かめる (./kega verify の spec の段)。

  python3 tools/quint.py check <ゲーム>
  python3 tools/quint.py trace <ゲーム> <headless>
  python3 tools/quint.py mbt <ゲーム> <headless>
  python3 tools/quint.py code <ゲーム> <headless> [update]

仕様は build/<ゲーム>-spec/<ゲーム>_states.qnt に作る。1 歩で 1 つの機械が移り、子の機械は親が親の状態の間だけ移る。親を持たない機械が
子を持つ状態へ入ると (新しい回)、子孫は reset (省くと initial) に戻る。確かめること:
  - 宣言: 移れない状態が ends に無いか、どの状態からも ends へ行けるか (ends のある機械だけ)。機械ごとのグラフで調べる
  - 宣言: 全部の状態へ入れるか。親の状態へ入れて、回の始めか reset からその機械の矢印でたどれること
  - Quint: 型検査と、TLC で機械ごとに到達できる全部の状態を調べて行き止まりに着かないか (quint verify --backend=tlc)。機械を全部掛け合わせると
    状態の数が爆発するので、親を持つ子がいない機械ごとに、その機械と先祖だけの仕様を build/<ゲーム>-spec/<機械>/ に作る
    Java が取れなければ (PATH か nixpkgs の JDK)、全数を飛ばしたと出して、全部の機械の仕様のランダムな実行に代える

trace は実際の状態の列を仕様で 1 歩ずつ確かめる。列は headless の `states` (states.json の runs。自動の遊び手) と `trace <固定リプレイの引数>` の
set・step の行で、仕様の observed・restarted で歩く。固定リプレイは、最後の指紋がリプレイの出力に無ければ別の流れを確かめているので落とす。

mbt は自動の遊び手と固定リプレイが通らない遷移を確かめる。対応は games/<ゲーム>/mbt.json に書く:
  walks      {machine, start, moves}。Quint が機械の遷移の列を作り、moves (遷移 "前>後" -> 入力) で headless の `trace` に流して、機械の状態の列が仕様どおりかを比べる。
             start があれば `trace from <start>:<入力,...>`、無ければ `trace app <台本;...>`
  scenarios  {name, args}。`trace <args>` を流す (その遷移を起こす開始点と入力)
  skip       {"機械:前>後": 理由}。今は流さない遷移
どれも通った遷移を数え、どこにも通らない遷移で落ちる。流した列はトレース検証と同じに仕様で確かめる。

code はコードから読む機械 (games/<ゲーム>/machines.json。tools/machines.py) があるゲームだけを確かめる。headless の `machines` と同じか (update で書き直す)、
std::machine の問題 (broken の行) が無いか。読んだ機械は check・trace・mbt・states でも手書きの機械と同じに使う。

Quint は npx で QUINT_VERSION を使う。取れなければ Quint の分だけ飛ばす。Apalache の backend は使わない (小さい機械でも何分も終わらなかった)。
"""

import json
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from games import game_dir, given, named, shown
from machines import load_config, read_output, split_broken

ROOT = Path(__file__).resolve().parent.parent
QUINT_VERSION = "0.33.0"
TRACE_CHUNK = 40


def load(game):
    return load_config(game)["machines"]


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


def observe_actions(machines):
    params = ", ".join(f"{name}_after: str" for name in machines)
    assign = [f"    {var(name)}' = {name}_after," for name in machines]
    out = ["", f"  action at({params}): bool = all {{", *assign, "  }"]
    out += [f"  action begin({params}): bool = all {{"]
    out += [f"    Set({quoted(spec['initial'])}).contains({name}_after)," for name, spec in machines.items()]
    out += [*assign, "  }"]
    for action, inside in (("observed", True), ("restarted", False)):
        out.append(f"  action {action}({params}): bool = all {{")
        for name, spec in machines.items():
            if "parent" in spec and not inside:
                continue
            terms = scope(machines, name, var, lambda m: f"{m}_after")
            held = f"{var(name)} == {name}_after"
            allowed = f"{var(name)}_moves.contains(({var(name)}, {name}_after))"
            if terms:
                out.append(f"    {held} or not({' and '.join(terms)}) or {allowed},")
            else:
                out.append(f"    {held} or {allowed},")
        out += [*assign, "  }"]
    return out


def spec_text(game, machines):
    out = [f"module {module_name(game)} {{", f"  // GENERATED: tools/quint.py from {shown(game)}/states.json", ""]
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
    for name in machines:
        out.append(f"  action walk_{name} = all {{")
        out.append(f"    {var(name)}_moves.exists(m => m._1 == {var(name)}),")
        out.append(f"    nondet m = {var(name)}_moves.filter(m => m._1 == {var(name)}).oneOf() {var(name)}' = m._2,")
        out += [f"    {var(other)}' = {var(other)}," for other in machines if other != name]
        out.append("  }")
    out += ["", "  action step = any {"]
    out += [f"    move_{name}," for name in machines]
    out += ["  }", ""]
    for name, spec in machines.items():
        for state in states_of(spec):
            out.append(f'  val reached_{name}__{state} = {var(name)} == "{state}"')
    out += observe_actions(machines)
    dead = [f"({var(name)}_ends.contains({var(name)}) or {var(name)}_moves.exists(m => m._1 == {var(name)}))" for name in machines]
    out += ["", "  val no_dead_end = and {"]
    out += [f"    {term}," for term in dead]
    out += ["  }", "}", ""]
    return "\n".join(out)


def write_spec(directory, game, machines):
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{module_name(game)}.qnt"
    path.write_text(spec_text(game, machines))
    return path


def generate(game):
    return write_spec(ROOT / "build" / f"{game}-spec", game, load(game))


def chains(machines):
    """子のいない機械ごとに、先祖からその機械までの部分 (機械の名前 -> 定義)。どの機械もどれかに入る。"""
    parents = {spec["parent"][0] for spec in machines.values() if "parent" in spec}
    found = {}
    for name in machines:
        if name in parents:
            continue
        line = [name]
        while "parent" in machines[line[0]]:
            line.insert(0, machines[line[0]]["parent"][0])
        found[name] = {member: machines[member] for member in line}
    return found


def reachable(machines, name):
    spec = machines[name]
    if "parent" in spec and spec["parent"][1] not in reachable(machines, spec["parent"][0]):
        return set()
    found = {*spec["initial"], *spec.get("reset", [])}
    grew = True
    while grew:
        grew = False
        for state, tos in spec["moves"].items():
            if state in found and not set(tos) <= found:
                found |= set(tos)
                grew = True
    return found


def graph_problems(machines):
    bad = []
    for name, spec in machines.items():
        ends = set(spec.get("ends", []))
        for state in states_of(spec):
            if not spec["moves"].get(state) and state not in ends:
                bad.append(f"[{name}] {state} は行き止まり。moves を足すか ends に書く")
            if state not in reachable(machines, name):
                bad.append(f"[{name}] {state} へ入れない")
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


def java_env():
    env = dict(os.environ)
    try:
        if subprocess.run(["java", "-version"], capture_output=True).returncode == 0:
            return env
    except OSError:
        pass
    try:
        done = subprocess.run(["nix", "build", "--no-link", "--print-out-paths", "nixpkgs#jdk21_headless"], capture_output=True, text=True)
    except OSError:
        return None
    if done.returncode != 0:
        return None
    jdk = done.stdout.strip().splitlines()[-1]
    env["PATH"] = f"{jdk}/bin:{env['PATH']}"
    env["JAVA_HOME"] = jdk
    return env


def exhaust(game, part, machines, env):
    """part の仕様の到達できる全部の状態を TLC で調べる。(状態の数, 問題の列) を返す。"""
    path = write_spec(ROOT / "build" / f"{game}-spec" / part, game, machines)
    done = quint_in(path.parent, env, "verify", "--backend=tlc", "--invariant=no_dead_end", path.name)
    output = done.stdout + done.stderr
    found = re.findall(r"([\d,]+) distinct states found, 0 states left on queue", output)
    if done.returncode == 0 and found:
        return int(found[-1].replace(",", "")), []
    if "[violation]" in output:
        return 0, [f"[{part}] TLC が行き止まりを見つけた: {output.strip()[-500:]}"]
    return 0, [f"[{part}] TLC が終わらなかった: {output.strip()[-500:]}"]


def quint_in(directory, env, *args):
    return subprocess.run(["npx", "-y", f"@informalsystems/quint@{QUINT_VERSION}", *args], capture_output=True, text=True, cwd=directory, env=env)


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
        done = quint("typecheck", str(path))
        if done.returncode != 0:
            bad.append(f"型検査が落ちた: {(done.stdout + done.stderr).strip()[-400:]}")
        env = java_env()
        if env is None:
            used = f"Quint {QUINT_VERSION} のランダムな実行 (全数は飛ばした。Java も nix も無い)"
            bad += simulate(game, path, machines)
        else:
            parts = chains(machines)
            counted = 0
            with ThreadPoolExecutor(max_workers=4) as pool:
                for count, problems in pool.map(lambda item: exhaust(game, item[0], item[1], env), parts.items()):
                    counted += count
                    bad += problems
            used = f"Quint {QUINT_VERSION} の TLC で全数 ({len(parts)} 個の仕様、のべ {counted} 状態)"
    for line in bad:
        print(f"{shown(game)}/states.json: {line}")
    print(f"spec: {used}、{len(bad)} 件")
    return not bad


def code(game, headless, update=False):
    target = game_dir(game) / "machines.json"
    if not target.exists() and not update:
        print("code: machines.json が無いので飛ばす")
        return True
    done = subprocess.run([headless, "machines"], capture_output=True, text=True)
    if done.returncode != 0:
        print(f"code: machines が落ちた: {done.stderr.strip()[-400:]}")
        return False
    rest, bad = split_broken(done.stdout)
    written = json.dumps(read_output(rest), ensure_ascii=False, indent=2) + "\n"
    if update:
        target.write_text(written)
    elif target.read_text() != written:
        bad.append(f"{shown(game)}/machines.json がコードと違う。差分を見て python3 tools/quint.py code {given(game)} {headless} update")
    for line in bad:
        print(f"code: {line}")
    print(f"code: {len(json.loads(written))} 個の機械、{len(bad)} 件")
    return not bad


def read_trace(lines, machines):
    """(回, 種類, tick, 全部の機械の状態) の列を回ごとに返す。"""
    runs, now, pending = {}, {}, {}
    for line in lines:
        parts = line.split(" ")
        if parts[0] == "set" and len(parts) == 3:
            pending[parts[1]] = parts[2]
        elif parts[0] == "step" and len(parts) == 4:
            now = {**now, **pending}
            pending = {}
            runs.setdefault(parts[1], []).append((parts[2], parts[3], [now[name] for name in machines]))
    return runs


def trace_tests(prefix, steps):
    tests = []
    for start in range(0, len(steps), TRACE_CHUNK):
        chunk = steps[start:start + TRACE_CHUNK]
        calls = []
        if start > 0:
            calls.append(("at", steps[start - 1][2]))
        for kind, _, values in chunk:
            calls.append(({"begin": "begin", "watch": "observed", "restart": "restarted"}[kind], values))
        body = ".then(".join(f"{action}({quoted(values)})" for action, values in calls) + ")" * (len(calls) - 1)
        name = f"{prefix}_{start}"
        tests.append((name, f"run {name} = {body}", chunk[0][1], chunk[-1][1]))
    return tests


def trace(game, headless):
    if not quint_ready():
        print("trace: Quint が取れないので飛ばす")
        return True
    machines = load(game)
    config = load_config(game)
    path = generate(game)
    bad = []
    tests = {}
    source = {}
    done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True)
    lines = done.stdout.splitlines()
    inputs = {lines[i].split(" ")[1]: lines[i + 1] for i, line in enumerate(lines[:-1]) if line.startswith("run ")}
    for run, steps in read_trace(lines, machines).items():
        for name, text, first, last in trace_tests(f"bot_{run}", steps):
            tests[name] = text
            source[name] = f"自動の遊び手の回 {run}、tick {first}..{last}、入力列 {inputs.get(run, '?')[:200]}"
    replays = sorted((game_dir(game) / "replays").glob("*.json"))
    for number, replay_path in enumerate(replays):
        replay = json.loads(replay_path.read_text())
        done = subprocess.run([headless, "trace", *replay["args"]], capture_output=True, text=True, check=True)
        lines = done.stdout.splitlines()
        if lines[-1] not in " ".join(replay["expect"]).split(" "):
            bad.append(f"replays/{replay_path.name}: トレースの指紋 {lines[-1]} がリプレイの出力に無い")
        for run, steps in read_trace(lines, machines).items():
            for name, text, first, last in trace_tests(f"replay_{number}", steps):
                tests[name] = text
                source[name] = f"replays/{replay_path.name}、tick {first}..{last}"
    module = module_name(game)
    out = [f"module {module}_trace {{", f'  import {module}.* from "./{module}"', ""]
    out += [f"  {text}" for text in tests.values()]
    out += ["}", ""]
    trace_path = path.parent / f"{module}_trace.qnt"
    trace_path.write_text("\n".join(out))
    done = quint("test", str(trace_path), "--backend", "typescript", "--max-samples", "1", "--seed", "0x1", "--match", "^(bot|replay)_")
    output = done.stdout + done.stderr
    passed = re.search(r"(\d+) passing", output)
    if done.returncode == 0 and (passed is None or int(passed.group(1)) != len(tests)):
        bad.append(f"区間 {len(tests)} 個のうち quint test が流したのは {passed.group(1) if passed else 0} 個")
    if done.returncode != 0:
        failed = sorted(set(re.findall(r"^\s+\d+\) (\w+):", output, re.M)))
        if not failed:
            bad.append(f"quint test が落ちた: {output.strip()[-400:]}")
        for name in failed:
            bad.append(f"仕様に合わない: {source.get(name, name)}")
    for line in bad:
        print(f"{shown(game)}: {line}")
    print(f"trace: {len(tests)} 区間、{len(bad)} 件")
    return not bad


def transitions(lines, machines):
    seen = set()
    now = {}
    pending = {}
    for line in lines:
        parts = line.split(" ")
        if parts[0] == "move" and len(parts) >= 7:
            seen.add((parts[2], parts[3], parts[4]))
        elif parts[0] == "set" and len(parts) == 3:
            pending[parts[1]] = parts[2]
        elif parts[0] == "step" and len(parts) == 4:
            if parts[2] == "begin":
                now = {}
            seen |= {(name, now[name], value) for name, value in pending.items() if name in now and now[name] != value}
            now = {**now, **pending}
            pending = {}
    return seen


def state_column(lines, machine):
    column = []
    for line in lines:
        parts = line.split(" ")
        if parts[:2] == ["set", machine] and len(parts) == 3:
            column.append(parts[2])
    return column


def walk_of(path, game, machine, seed, steps):
    out = path.parent / f"walk_{machine}_{seed}.itf.json"
    done = quint("run", str(path), "--backend", "typescript", "--seed", hex(seed), "--max-samples", "1", "--max-steps", str(steps), "--step", f"walk_{machine}", "--mbt", f"--out-itf={out}")
    if not out.exists():
        raise RuntimeError(f"quint run が walk を作らなかった: {(done.stdout + done.stderr).strip()[-300:]}")
    return [state[var(machine)] for state in json.loads(out.read_text())["states"]]


def run_walk(headless, walk, column):
    fragments = [walk["moves"][f"{a}>{b}"] for a, b in zip(column, column[1:])]
    if "start" in walk:
        args = ["from", f"{walk['start']}:{','.join(fragments)}"]
    else:
        args = ["app", ";".join(fragments)]
    done = subprocess.run([headless, "trace", *args], capture_output=True, text=True, check=True)
    return args, done.stdout.splitlines()


def mbt(game, headless):
    if not quint_ready():
        print("mbt: Quint が取れないので飛ばす")
        return True
    machines = load(game)
    config = load_config(game)
    plan_path = game_dir(game) / "mbt.json"
    plan = json.loads(plan_path.read_text()) if plan_path.exists() else {}
    path = generate(game)
    bad = []
    done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True)
    covered = transitions(done.stdout.splitlines(), machines)
    for replay_path in sorted((game_dir(game) / "replays").glob("*.json")):
        replay = json.loads(replay_path.read_text())
        done = subprocess.run([headless, "trace", *replay["args"]], capture_output=True, text=True, check=True)
        covered |= transitions(done.stdout.splitlines(), machines)
    by_bot = set(covered)
    tests = {}
    source = {}

    def add_tests(prefix, lines, about):
        for run, steps in read_trace(lines, machines).items():
            for name, text, first, last in trace_tests(prefix, steps):
                tests[name] = text
                source[name] = f"{about}、tick {first}..{last}"

    for number, walk in enumerate(plan.get("walks", [])):
        machine = walk["machine"]
        for seed in range(1, walk.get("traces", 1) + 1):
            column = walk_of(path, game, machine, seed, walk.get("steps", 30))
            args, lines = run_walk(headless, walk, column)
            got = state_column(lines, machine)
            want = [column[0]] + [b for a, b in zip(column, column[1:]) if a != b]
            if got != want:
                at = next((i for i, (a, b) in enumerate(zip(want, got)) if a != b), min(len(want), len(got)))
                bad.append(f"walk {machine}: {at + 1} 個目の状態が {want[at] if at < len(want) else '(終わり)'} のはずが {got[at] if at < len(got) else '(終わり)'}。{' '.join(args)[:300]}")
            covered |= transitions(lines, machines)
            add_tests(f"drive_walk_{number}_{seed}", lines, f"walk {machine}")
    for number, scenario in enumerate(plan.get("scenarios", [])):
        done = subprocess.run([headless, "trace", *scenario["args"]], capture_output=True, text=True, check=True)
        lines = done.stdout.splitlines()
        new = transitions(lines, machines) - covered
        if not new:
            bad.append(f"scenario {scenario['name']}: 新しく通る遷移が無い")
        covered |= new
        add_tests(f"drive_scenario_{number}", lines, f"scenario {scenario['name']}")
    declared = {(name, a, b) for name, spec in machines.items() for a, tos in spec["moves"].items() for b in tos}
    skip = plan.get("skip", {})
    for name, a, b in sorted(declared - covered):
        if f"{name}:{a}>{b}" not in skip:
            bad.append(f"{name}: {a}>{b} がどこにも通らない。mbt.json に対応を足すか、skip に理由を書く")
    for key in sorted(skip):
        name, move = key.split(":")
        a, b = move.split(">")
        if (name, a, b) in covered:
            bad.append(f"{key} は通るようになったので skip から消す")
        elif (name, a, b) not in declared:
            bad.append(f"{key} は states.json に無い")
    if tests:
        module = module_name(game)
        out = [f"module {module}_mbt {{", f'  import {module}.* from "./{module}"', ""]
        out += [f"  {text}" for text in tests.values()]
        out += ["}", ""]
        mbt_path = path.parent / f"{module}_mbt.qnt"
        mbt_path.write_text("\n".join(out))
        done = quint("test", str(mbt_path), "--backend", "typescript", "--max-samples", "1", "--seed", "0x1", "--match", "^drive_")
        output = done.stdout + done.stderr
        if done.returncode != 0:
            failed = sorted(set(re.findall(r"^\s+\d+\) (\w+):", output, re.M)))
            bad += [f"仕様に合わない: {source.get(name, name)}" for name in failed] or [f"quint test が落ちた: {output.strip()[-400:]}"]
    for line in bad:
        print(f"{shown(game)}/mbt.json: {line}")
    print(f"mbt: 遷移 {len(declared)} 本 (遊び手とリプレイ {len(by_bot & declared)}、walk と scenario で足した {len((covered - by_bot) & declared)}、skip {len(skip)})、{len(bad)} 件")
    return not bad


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "mbt":
        sys.exit(0 if mbt(named(sys.argv[2]), sys.argv[3]) else 1)
    if sys.argv[1:2] == ["code"] and len(sys.argv) in (4, 5):
        sys.exit(0 if code(named(sys.argv[2]), sys.argv[3], sys.argv[4:] == ["update"]) else 1)
    if len(sys.argv) == 3 and sys.argv[1] == "check":
        sys.exit(0 if check(named(sys.argv[2])) else 1)
    if len(sys.argv) == 4 and sys.argv[1] == "trace":
        sys.exit(0 if trace(named(sys.argv[2]), sys.argv[3]) else 1)
    sys.exit(__doc__)


main()
