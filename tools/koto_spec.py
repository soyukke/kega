import fcntl
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

from verify_cache import digest

ROOT = Path(__file__).resolve().parents[1]


def prepare():
    source = os.environ.get("KEGA_KOTO_SRC")
    prefix = []
    if not source:
        prefix = ["kugi", "exec", "--manifest", str(ROOT / "kugi.toml"), "--"]
        source = subprocess.check_output([*prefix, "printenv", "KEGA_KOTO_SRC"], text=True, timeout=60).strip()
    if not source or not (Path(source) / "kizu.toml").is_file():
        raise RuntimeError("Koto のソースが無い。kugi sync を実行してください")
    binary = ROOT / "build" / "koto"
    binary.parent.mkdir(parents=True, exist_ok=True)
    wrapper = ROOT / "tools" / "kizu"
    compiler = shutil.which(os.environ.get("KEGA_KIZU", "kizu"))
    inputs = [Path(source), wrapper, ROOT / "kugi.toml", ROOT / "kugi.lock"]
    if compiler:
        inputs.append(Path(compiler))
    if os.environ.get("KIZU_LIB_DIR"):
        inputs.append(Path(os.environ["KIZU_LIB_DIR"]))
    stamp = binary.with_suffix(".stamp")
    with binary.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        key = digest(inputs)
        if not (binary.is_file() and stamp.is_file() and stamp.read_text() == digest([binary], key)):
            with tempfile.TemporaryDirectory(dir=binary.parent) as tmp:
                candidate = Path(tmp) / "koto"
                subprocess.run([*prefix, str(wrapper), "build", "--target", "native", "--opt", "-o", str(candidate), source],
                               cwd=ROOT, check=True, stdout=subprocess.DEVNULL, timeout=240)
                if key != digest(inputs):
                    raise RuntimeError("Koto のビルド中に入力が変わりました")
                candidate.replace(binary)
                stamp.write_text(digest([binary], key))
    return binary, Path(source) / "lib"


def render(model, limit):
    values = {}
    lines = ["spec Kega", ""]
    initial, safe, goals = [], [], []
    for i, (name, spec) in enumerate(model.machines.items()):
        declared = dict.fromkeys(spec["moves"])
        declared.update(dict.fromkeys(v for row in spec["moves"].values() for v in row))
        states = list(dict.fromkeys([*declared, *spec["initial"], *spec.get("ends", []), *spec.get("reset", [])]))
        tags = {s: f"V{i}_{j}" for j, s in enumerate(states)}
        values[name] = {s: f"State{i}::{tag}" for s, tag in tags.items()}
        lines += [f"enum State{i} {{ {', '.join(tags.values())} }}", f"var m{i}: State{i}"]
        initial.append(" or ".join(f"m{i} == {values[name][s]}" for s in spec["initial"]))
        allowed = [s for s in states if s in model.ends[name] or model.outgoing[name].get(s)]
        safe.append(" or ".join(f"m{i} == {values[name][s]}" for s in allowed) or "false")
        for s in declared:
            goals.append(f"reach seen{len(goals)} {{ m{i} == {values[name][s]} }}")
    lines += ["", "init {", *(f"    ({expr})" for expr in initial), "}"]
    for i, name in enumerate(model.names):
        entered, resets = model.resets[name]
        guards = [f"    require m{model.index[parent]} == {values[parent][state]}" for parent, state in model.guards[name]]
        moves = ((a, b) for a, row in model.outgoing[name].items() for b in row)
        for j, (a, b) in enumerate(moves):
            lines += ["", f"action move{i}_{j}() {{", *guards, f"    require m{i} == {values[name][a]}",
                      f"    m{i}' = {values[name][b]}"]
            if b in entered:
                lines += [f"    m{model.index[child]}' = {values[child][reset]}" for child, reset in resets]
            lines.append("}")
    lines += ["", "invariant NoDeadEnd {", "    " + " and ".join(f"({expr})" for expr in safe), "}", *goals,
              "", "explore {", f"    max_states = {limit}", "}", ""]
    return "\n".join(lines)


def run(command, lib):
    with subprocess.Popen(command, env=dict(os.environ, KOTO_LIB_DIR=str(lib)),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as child:
        deadline = time.monotonic() + 60
        try:
            while True:
                try:
                    output, _ = child.communicate(timeout=0.5)
                    return child.returncode, output
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("60 秒を超えた")
                    rss = subprocess.run(["ps", "-o", "rss=", "-p", str(child.pid)],
                                         capture_output=True, text=True, timeout=5).stdout.strip()
                    if child.poll() is None and (not rss.isdecimal() or int(rss) > 1024 * 1024):
                        raise OSError("使用メモリが 1 GiB を超えたか計測できない")
        finally:
            if child.poll() is None:
                child.kill()


def check(tool, path, model, seen):
    binary, lib = tool
    path.write_text(render(model, len(seen) + 1), encoding="utf-8")
    command = [str(binary), "check", str(path), "--jobs", "1", "--no-cache"]
    try:
        status, output = run(command, lib)
    except (OSError, subprocess.TimeoutExpired) as error:
        return f"Koto が終わらなかった: {error}"
    summary = re.search(r"^spec Kega \((\d+) states, (\d+) edges,", output, re.M)
    if status or not summary or not re.search(r"^\s*explore\s+NoDeadEnd\s+PASS\s*$", output, re.M):
        return f"Koto の検証失敗 ({path}): {output.strip()[-1200:]}"
    actual = tuple(map(int, summary.groups()))
    expected = len(seen), sum(1 for state in seen for _ in model.steps(state))
    if actual != expected:
        return f"Koto と Python の状態数・遷移数が違う ({path}): Koto {actual}, Python {expected}"
    return None
