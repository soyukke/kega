#!/usr/bin/env python3
"""states.json から Koto と TLA+ の仕様を作って確かめる (./kega verify の spec・trace・mbt・code のステップ)。

  python3 tools/tla.py koto <ゲーム>
  python3 tools/tla.py check <ゲーム>
  python3 tools/tla.py trace <ゲーム> <headless>
  python3 tools/tla.py mbt <ゲーム> <headless>
  python3 tools/tla.py code <ゲーム> <headless> [update]

仕様の意味はこのファイルの Model に 1 つだけ書き、TLA+ (build/<ゲーム>-spec/<ゲーム>_states.tla) はそれから書き出す。
1 歩で 1 つのステートマシンが移り、子は先祖がみな親の状態にいる間だけ移る。親を持たないステートマシンが子を持つ状態へ入ると (新しい回)、
子孫は reset (省くと initial) に戻る。確かめること:
  - 宣言: 移れない状態が ends に無いか、どの状態からも ends へ行けるか (ends のあるステートマシンだけ)、全部の状態へ入れるか
  - 全数: 到達できる全部の状態で行き止まりに着かないか (NoDeadEnd)、仕様の上で全部の状態へ入れるか。ステートマシンを全部掛け合わせると
    状態の数が爆発するので、子のいないステートマシンごとに、それと先祖だけの仕様を build/<ゲーム>-spec/<ステートマシン>/ に作る。
    Koto と Python で到達性・行き止まり・状態数・遷移数を検査する。check では TLC があれば状態と遷移の集合も Python と照合する。

trace は実際の状態の列を仕様で 1 歩ずつ確かめる。列は headless の `states` (states.json の runs。ボット) と `trace <固定リプレイの引数>` の
set・step の行。step の種類 begin は回の始め (どのステートマシンも initial)、watch は数える移り変わり、restart はボードの作り直し (親のいない
ステートマシンだけ確かめる)。固定リプレイは、最後のハッシュがリプレイの出力に無ければ別の流れを確かめているので落とす。

mbt はボットと固定リプレイが通らない遷移を確かめる。対応は games/<ゲーム>/mbt.json に書く:
  walks      {machine, start, moves, traces, steps}。仕様からステートマシンの遷移の列を種ごとに作り、moves (遷移 "前>後" -> 入力) で
             headless の `trace` に流して、ステートマシンの状態の列が仕様どおりかを比べる。
             start があれば `trace from <start>:<入力,...>`、無ければ `trace app <台本;...>`
  scenarios  {name, args}。`trace <args>` を流す (その遷移を起こす開始点と入力)
  skip       {"ステートマシン:前>後": 理由}。今は流さない遷移
どれも通った遷移を数え、どこにも通らない遷移で落ちる。流した列はトレース検証と同じに仕様で確かめる。

code はコードから読むステートマシン (games/<ゲーム>/machines.json。tools/machines.py) があるゲームだけを確かめる。headless の `machines` と
同じか (update で書き直す)、std::machine の問題 (broken の行) が無いか。読んだステートマシンは check・trace・mbt・states でも手書きの物と同じに使う。
"""

import functools
import io
import json
import os
import random
import re
import subprocess
import sys
import time
import traceback
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import koto_spec
from games import game_dir, given, named, shown
from machines import load_config, read_output, split_broken

ROOT = Path(__file__).resolve().parent.parent
STATE_LIMIT = 2_000_000


def load(game):
    return load_config(game)["machines"]


def states_of(spec):
    found = list(spec["moves"])
    for tos in spec["moves"].values():
        found += [to for to in tos if to not in found]
    return found


def descendants(machines, name):
    found = []
    for child, spec in machines.items():
        if spec.get("parent", [None])[0] == name:
            found += [child, *descendants(machines, child)]
    return found


def ancestors(machines, name):
    """[(親, 親の状態), ...] を近い順に。"""
    found = []
    spec = machines[name]
    while "parent" in spec:
        parent, state = spec["parent"]
        found.append((parent, state))
        spec = machines[parent]
    return found


class Model:
    """仕様の意味。状態はステートマシンの並び (machines の順) の状態名の tuple。"""

    def __init__(self, machines):
        self.machines = machines
        self.names = list(machines)
        self.index = {name: k for k, name in enumerate(self.names)}
        self.moves = {name: {(a, b) for a, tos in spec["moves"].items() for b in tos} for name, spec in machines.items()}
        self.outgoing = {name: {a: list(tos) for a, tos in spec["moves"].items() if tos} for name, spec in machines.items()}
        self.ends = {name: set(spec.get("ends", [])) for name, spec in machines.items()}
        self.guards = {name: ancestors(machines, name) for name in machines}
        self.resets = {}
        for name, spec in machines.items():
            below = descendants(machines, name) if "parent" not in spec else []
            entered = [state for state in spec["moves"] if any(machines[c]["parent"] == [name, state] for c in below)]
            self.resets[name] = (set(entered), [(other, machines[other].get("reset", machines[other]["initial"])[0]) for other in below]) if entered else (set(), [])

    def initial(self):
        found = [()]
        for name in self.names:
            found = [state + (value,) for state in found for value in self.machines[name]["initial"]]
        return found

    def value(self, state, name):
        return state[self.index[name]]

    def steps(self, state):
        for name in self.names:
            now = self.value(state, name)
            if not all(self.value(state, parent) == wanted for parent, wanted in self.guards[name]):
                continue
            entered, resets = self.resets[name]
            for to in self.outgoing[name].get(now, []):
                after = list(state)
                after[self.index[name]] = to
                if to in entered:
                    for other, start in resets:
                        after[self.index[other]] = start
                yield tuple(after)

    def dead_end(self, state):
        """行き止まりのステートマシン (ends にいなくて移る先が無い) の名前。無ければ None。"""
        for name in self.names:
            now = self.value(state, name)
            if now not in self.ends[name] and not self.outgoing[name].get(now):
                return name
        return None

    def explore(self):
        """(到達できる状態の集合, 遷移 (前, 後) の集合 (自分への遷移は除く), 行き止まりの状態か None, 入れた (ステートマシン, 状態) の集合)。"""
        seen = set(self.initial())
        edges = set()
        queue = deque(seen)
        while queue:
            state = queue.popleft()
            if self.dead_end(state) is not None:
                return seen, edges, state, set()
            for after in self.steps(state):
                if after != state:
                    edges.add((state, after))
                if after not in seen:
                    if len(seen) >= STATE_LIMIT:
                        raise RuntimeError(f"状態が {STATE_LIMIT} を超えた")
                    seen.add(after)
                    queue.append(after)
        reached = {(name, state[k]) for state in seen for k, name in enumerate(self.names)}
        return seen, edges, None, reached

    def scoped(self, before, after, name):
        """name の移り変わりを数えるか: 先祖がみな、前か後に親の状態にいる (engine の states_watch と同じ)。"""
        return all(self.value(before, parent) == wanted or self.value(after, parent) == wanted for parent, wanted in self.guards[name])

    def check_step(self, kind, before, after):
        """トレースの 1 歩が仕様に合うか。合わなければ理由。"""
        if kind == "begin":
            wrong = [f"{name} が {self.value(after, name)} (initial ではない)" for name in self.names if self.value(after, name) not in self.machines[name]["initial"]]
            return "、".join(wrong) or None
        if before is None:
            return "回が begin で始まらない"
        wrong = []
        for name in self.names:
            if kind == "restart" and self.guards[name]:
                continue
            a, b = self.value(before, name), self.value(after, name)
            if a == b or not self.scoped(before, after, name) or (a, b) in self.moves[name]:
                continue
            wrong.append(f"{name} が {a}>{b}")
        return "、".join(wrong) or None


def tla_name(text):
    return re.sub(r"\W", "_", text)


def module_name(game):
    return tla_name(game) + "_states"


def tla_set(values):
    return "{" + ", ".join(f'"{value}"' for value in values) + "}"


def spec_text(game, machines):
    model = Model(machines)
    variables = [f"m_{tla_name(name)}" for name in model.names]
    var = dict(zip(model.names, variables))
    out = [f"---- MODULE {module_name(game)} ----", f"\\* GENERATED: tools/tla.py from {shown(game)}/states.json", ""]
    out += [f"VARIABLES {', '.join(variables)}", f"vars == <<{', '.join(variables)}>>", ""]
    for name in model.names:
        pairs = ", ".join(f'<<"{a}", "{b}">>' for a, tos in machines[name]["moves"].items() for b in tos)
        out.append(f"Moves_{tla_name(name)} == {{{pairs}}}")
        out.append(f"Ends_{tla_name(name)} == {tla_set(machines[name].get('ends', []))}")
    out += ["", "Init =="]
    out += [f"    /\\ {var[name]} \\in {tla_set(machines[name]['initial'])}" for name in model.names]
    for name in model.names:
        moves = f"Moves_{tla_name(name)}"
        out += ["", f"Move_{tla_name(name)} =="]
        out += [f"    /\\ {var[parent]} = \"{state}\"" for parent, state in model.guards[name]]
        out.append(f"    /\\ \\E m \\in {{n \\in {moves} : n[1] = {var[name]}}} :")
        out.append(f"        /\\ {var[name]}' = m[2]")
        entered, resets = model.resets[name]
        reset = dict(resets)
        kept = []
        for other in model.names:
            if other == name:
                continue
            if other in reset:
                out.append(f"        /\\ {var[other]}' = IF m[2] \\in {tla_set(sorted(entered))} THEN \"{reset[other]}\" ELSE {var[other]}")
            else:
                kept.append(var[other])
        if kept:
            out.append(f"        /\\ UNCHANGED <<{', '.join(kept)}>>")
    out += ["", "Next == " + " \\/ ".join(f"Move_{tla_name(name)}" for name in model.names), "", "NoDeadEnd =="]
    out += [f"    /\\ ({var[name]} \\in Ends_{tla_name(name)} \\/ \\E m \\in Moves_{tla_name(name)} : m[1] = {var[name]})" for name in model.names]
    out += ["", "Spec == Init /\\ [][Next]_vars", "", "====", ""]
    return "\n".join(out)


def write_spec(directory, game, machines):
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{module_name(game)}.tla"
    path.write_text(spec_text(game, machines))
    (directory / f"{module_name(game)}.cfg").write_text("INIT Init\nNEXT Next\nINVARIANT NoDeadEnd\n")
    return path


def chains(machines):
    """子のいないステートマシンごとに、先祖からそれまでの部分 (名前 -> 定義)。どのステートマシンもどれかに入る。"""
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


def tlc_command():
    try:
        if subprocess.run(["tlc", "-h"], capture_output=True).returncode in (0, 1):
            return ["tlc"]
    except OSError:
        pass
    try:
        done = subprocess.run(["nix", "build", "--no-link", "--print-out-paths", "nixpkgs#tlaplus"], capture_output=True, text=True)
    except OSError:
        return None
    if done.returncode != 0:
        return None
    return [f"{done.stdout.strip().splitlines()[-1]}/bin/tlc"]


def run_tlc(tlc, path, machines):
    """(TLC が見つけた状態の集合と遷移の集合か None, 出力)。状態は machines の順の tuple。"""
    dump = path.parent / "graph"
    done = subprocess.run([*tlc, "-deadlock", "-workers", "1", "-metadir", str(path.parent / "tlc"), "-dump", "dot", str(dump),
                           "-config", path.with_suffix(".cfg").name, path.name], capture_output=True, text=True, cwd=path.parent)
    output = done.stdout + done.stderr
    dumped = dump.with_suffix(".dot")
    if done.returncode != 0 or not dumped.exists():
        return None, output
    names = {f"m_{tla_name(name)}": k for k, name in enumerate(machines)}
    nodes = {}
    edges = set()
    for line in dumped.read_text().splitlines():
        node = re.match(r'^(-?\d+) \[label="(.*)"', line)
        edge = re.match(r"^(-?\d+) -> (-?\d+) ", line)
        if node:
            values = [None] * len(names)
            for variable, value in re.findall(r'(m_\w+) = \\"([^"\\]*)\\"', node.group(2)):
                values[names[variable]] = value
            nodes[node.group(1)] = tuple(values)
        elif edge and edge.group(1) != edge.group(2):
            edges.add((edge.group(1), edge.group(2)))
    return (set(nodes.values()), {(nodes[a], nodes[b]) for a, b in edges}), output


def check_part(game, part, machines, tlc, koto):
    """(状態の数, 入れた (ステートマシン, 状態), 問題の列)。"""
    model = Model(machines)
    seen, edges, dead, reached = model.explore()
    if dead is not None:
        trail = ", ".join(f"{name}={value}" for name, value in zip(machines, dead))
        return len(seen), set(), [f"[{part}] 行き止まりに着く: {trail}"]
    path = write_spec(ROOT / "build" / f"{game}-spec" / part, game, machines)
    problem = koto_spec.check(koto, path.with_suffix(".koto"), model, seen)
    if problem:
        return len(seen), reached, [f"[{part}] {problem}"]
    if tlc is None:
        return len(seen), reached, []
    graph, output = run_tlc(tlc, path, machines)
    drift = "tools/tla.py の TLA+ への書き出しがずれている"
    if graph is None:
        if "Invariant NoDeadEnd is violated" in output:
            return len(seen), reached, [f"[{part}] TLC が行き止まりを見つけた (Python は見つけていない。{drift}): {output.strip()[-500:]}"]
        return len(seen), reached, [f"[{part}] TLC が終わらなかった: {output.strip()[-500:]}"]
    for what, tlc_side, python_side in (("状態", graph[0], seen), ("遷移", graph[1], edges)):
        if tlc_side != python_side:
            side, example = ("TLC だけ", sorted(tlc_side - python_side)[:2]) if tlc_side - python_side else ("Python だけ", sorted(python_side - tlc_side)[:2])
            return len(seen), reached, [f"[{part}] TLC と Python の{what}が違う ({drift})。{side}にある例: {example}"]
    return len(seen), reached, []


def check(game, fast=False):
    machines = load(game)
    write_spec(ROOT / "build" / f"{game}-spec", game, machines)
    bad = graph_problems(machines)
    koto = koto_spec.prepare()
    tlc = None if fast else tlc_command()
    parts = chains(machines)
    counted = 0
    reached = set()
    with ThreadPoolExecutor(max_workers=1 if os.environ.get("KEGA_VERIFY_CHILD") == "1" else 2) as pool:
        for count, found, problems in pool.map(lambda item: check_part(game, item[0], item[1], tlc, koto), parts.items()):
            counted += count
            reached |= found
            bad += problems
    if not bad:
        for name, spec in machines.items():
            bad += [f"[{name}] {state} へ仕様の上で入れない" for state in states_of(spec) if (name, state) not in reached]
    used = "Koto・Python・TLC " if tlc else "Koto・Python " if fast else "Koto・Python (TLC なし) "
    for line in bad:
        print(f"{shown(game)}/states.json: {line}")
    print(f"spec: {used}で全数 ({len(parts)} 個の仕様、のべ {counted} 状態)、{len(bad)} 件")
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
        bad.append(f"{shown(game)}/machines.json がコードと違う。差分を見て python3 tools/tla.py code {given(game)} {headless} update")
    for line in bad:
        print(f"code: {line}")
    print(f"code: {len(json.loads(written))} 個のステートマシン、{len(bad)} 件")
    return not bad


def read_trace(lines, machines):
    """回ごとに (種類, tick, 全部のステートマシンの状態) の列。"""
    runs, now, pending = {}, {}, {}
    for line in lines:
        parts = line.split(" ")
        if parts[0] == "set" and len(parts) == 3:
            pending[parts[1]] = parts[2]
        elif parts[0] == "step" and len(parts) == 4:
            now = {**now, **pending}
            pending = {}
            runs.setdefault(parts[1], []).append((parts[2], parts[3], tuple(now[name] for name in machines)))
    return runs


def check_trace(model, lines, about):
    """回ごとに仕様で 1 歩ずつ確かめる。(歩の数, 問題の列)。"""
    bad = []
    count = 0
    for run, steps in read_trace(lines, model.machines).items():
        before = None
        for kind, tick, after in steps:
            count += 1
            wrong = model.check_step(kind, before, after)
            if wrong:
                bad.append(f"仕様に合わない: {about(run)}、tick {tick} ({kind}): {wrong}")
                break
            before = after
    return count, bad


def states_lines(headless, config, env=None):
    cached = os.environ.get("KEGA_STATES_FILE")
    if cached and Path(cached).is_file():
        return Path(cached).read_text(encoding="utf-8").splitlines()
    done = subprocess.run([headless, *config["runs"]], capture_output=True, text=True, check=True, env=env)
    return done.stdout.splitlines()


class TraceInputs:
    def __init__(self, game, headless, read_states_output=None, runner=None, max_workers=1):
        self.headless = headless
        self.config = load_config(game)
        self.machines = self.config["machines"]
        self.model = Model(self.machines)
        self.replays = [
            (path.name, json.loads(path.read_text()))
            for path in sorted((game_dir(game) / "replays").glob("*.json"))
        ]
        self._states = None
        self._read_states = read_states_output or (lambda: states_lines(headless, self.config))
        self._runner = runner
        self._max_workers = max(1, min(4, int(max_workers)))
        self._plan_path = game_dir(game) / "mbt.json"
        self._walk_outputs = []
        self._traces = {}

    @functools.cached_property
    def plan(self):
        return json.loads(self._plan_path.read_text()) if self._plan_path.exists() else {}

    def prefetch(self):
        # WHY: Replay processes and model walks can run while the bot samples
        # states. Coverage is still evaluated in the configured order.
        capture_keys = []
        walk_keys = []
        unique = []
        queued = set(self._traces)

        def queue_args(args):
            key = tuple(args)
            if key not in queued:
                queued.add(key)
                unique.append(key)
            return key

        for _, replay in self.replays:
            capture_keys.append(queue_args(replay["args"]))
        try:
            for walk, _, column in walks(self.machines, self.plan):
                walk_keys.append(queue_args(walk_args(walk, column)))
            for scenario in self.plan.get("scenarios", []):
                capture_keys.append(queue_args(scenario["args"]))
        except (ValueError, KeyError, TypeError, OSError):
            # WHY: MBT reports a malformed plan through its usual error path.
            pass

        if len(unique) >= 2 and self._max_workers > 1 and os.environ.get("KEGA_SLOT_HELD") != "1":
            workers = min(4, self._max_workers, len(unique))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                ran = dict(zip(unique, pool.map(lambda key: self.run(list(key)), unique)))
        else:
            ran = {key: self.run(list(key)) for key in unique}

        for key in capture_keys:
            if key not in self._traces:
                self._traces[key] = ran[key]
        for key in walk_keys:
            self._walk_outputs.append(ran[key] if key in ran else self._traces[key])

    def states(self):
        if self._states is None:
            self._states = self._read_states()
        return self._states

    def run(self, args):
        cmd = [self.headless, "trace", *args]
        if self._runner is not None:
            return self._runner(cmd)
        return subprocess.run(cmd, capture_output=True, text=True)

    def capture(self, args):
        key = tuple(args)
        if key not in self._traces:
            self._traces[key] = self.run(args)
        return self._traces[key]

    def replay(self, args):
        return trace_output(self.capture(args))

    def model_walks(self):
        for index, (walk, seed, column) in enumerate(walks(self.machines, self.plan)):
            args = walk_args(walk, column)
            done = self._walk_outputs[index] if index < len(self._walk_outputs) else self.run(args)
            yield walk["machine"], seed, column, args, trace_output(done)


def trace_output(done):
    done.check_returncode()
    return done.stdout.splitlines()


def trace(game, headless, inputs=None, say=print):
    inputs = inputs or TraceInputs(game, headless)
    lines = inputs.states()
    runs = {lines[i].split(" ")[1]: lines[i + 1] for i, line in enumerate(lines[:-1]) if line.startswith("run ")}
    total, bad = check_trace(inputs.model, lines, lambda run: f"ボットの回 {run} (入力列 {runs.get(run, '?')[:200]})")
    for name, replay in inputs.replays:
        lines = inputs.replay(replay["args"])
        if lines[-1] not in " ".join(replay["expect"]).split(" "):
            bad.append(f"replays/{name}: トレースのハッシュ {lines[-1]} がリプレイの出力に無い")
        count, problems = check_trace(inputs.model, lines, lambda run: f"replays/{name}")
        total += count
        bad += problems
    for line in bad:
        say(f"{shown(game)}: {line}")
    say(f"trace: {total} 歩、{len(bad)} 件")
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


def walk_of(machines, machine, seed, steps):
    """ステートマシン machine だけを仕様の矢印で歩いた状態の列 (種で決まる)。"""
    spec = machines[machine]
    rng = random.Random(seed)
    column = [rng.choice(sorted(spec["initial"]))]
    for _ in range(steps):
        tos = spec["moves"].get(column[-1], [])
        if not tos:
            break
        column.append(rng.choice(tos))
    return column


def walks(machines, plan):
    for walk in plan.get("walks", []):
        for seed in range(1, walk.get("traces", 1) + 1):
            yield walk, seed, walk_of(machines, walk["machine"], seed, walk.get("steps", 30))


def walk_args(walk, column):
    fragments = [walk["moves"][f"{a}>{b}"] for a, b in zip(column, column[1:])]
    if "start" in walk:
        return ["from", f"{walk['start']}:{','.join(fragments)}"]
    return ["app", ";".join(fragments)]


def mbt(game, headless, inputs=None, say=print):
    inputs = inputs or TraceInputs(game, headless)
    machines = inputs.machines
    model = inputs.model
    plan = inputs.plan
    bad = []
    covered = transitions(inputs.states(), machines)
    for _, replay in inputs.replays:
        covered |= transitions(inputs.replay(replay["args"]), machines)
    by_bot = set(covered)
    for machine, seed, column, args, lines in inputs.model_walks():
        got = state_column(lines, machine)
        want = [column[0]] + [b for a, b in zip(column, column[1:]) if a != b]
        if got != want:
            at = next((i for i, (a, b) in enumerate(zip(want, got)) if a != b), min(len(want), len(got)))
            bad.append(f"walk {machine}: {at + 1} 個目の状態が {want[at] if at < len(want) else '(終わり)'} のはずが {got[at] if at < len(got) else '(終わり)'}。{' '.join(args)[:300]}")
        covered |= transitions(lines, machines)
        bad += check_trace(model, lines, lambda run: f"walk {machine} (種 {seed})")[1]
    for scenario in plan.get("scenarios", []):
        lines = inputs.replay(scenario["args"])
        new = transitions(lines, machines) - covered
        if not new:
            bad.append(f"scenario {scenario['name']}: 新しく通る遷移が無い")
        covered |= new
        bad += check_trace(model, lines, lambda run: f"scenario {scenario['name']}")[1]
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
    for line in bad:
        say(f"{shown(game)}/mbt.json: {line}")
    say(f"mbt: 遷移 {len(declared)} 本 (ボットとリプレイ {len(by_bot & declared)}、walk と scenario で足した {len((covered - by_bot) & declared)}、skip {len(skip)})、{len(bad)} 件")
    return not bad


def trace_results(game, headless, read_states_output=None, runner=None, max_workers=1):
    inputs = None
    results = {}
    for check in (trace, mbt):
        start = time.monotonic()
        out = io.StringIO()
        try:
            if inputs is None:
                inputs = TraceInputs(game, headless, read_states_output, runner=runner, max_workers=max_workers)
                if read_states_output:
                    inputs.prefetch()
            ok = check(game, headless, inputs, say=lambda line: print(line, file=out))
        except Exception:
            traceback.print_exc(file=out)
            ok = False
        results[check.__name__] = (ok, time.monotonic() - start, out.getvalue())
    return results


def verify_traces(game, headless):
    results = trace_results(game, headless)
    print(json.dumps(results, ensure_ascii=False))
    return all(ok for ok, _, _ in results.values())


def main():
    if len(sys.argv) == 4 and sys.argv[1] == "verify-traces":
        sys.exit(0 if verify_traces(named(sys.argv[2]), sys.argv[3]) else 1)
    if len(sys.argv) == 4 and sys.argv[1] == "mbt":
        sys.exit(0 if mbt(named(sys.argv[2]), sys.argv[3]) else 1)
    if sys.argv[1:2] == ["code"] and len(sys.argv) in (4, 5):
        sys.exit(0 if code(named(sys.argv[2]), sys.argv[3], sys.argv[4:] == ["update"]) else 1)
    if len(sys.argv) == 3 and sys.argv[1] in ("check", "koto"):
        sys.exit(0 if check(named(sys.argv[2]), fast=sys.argv[1] == "koto") else 1)
    if len(sys.argv) == 4 and sys.argv[1] == "trace":
        sys.exit(0 if trace(named(sys.argv[2]), sys.argv[3]) else 1)
    sys.exit(__doc__)


if __name__ == "__main__":
    main()
