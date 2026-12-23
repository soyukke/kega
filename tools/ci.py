#!/usr/bin/env python3
import argparse
import fcntl
import json
import os
import re
import resource
import signal
import subprocess
import sys
import time
import tomllib
from hashlib import sha256
from pathlib import Path
from shutil import copy2
from tempfile import TemporaryDirectory

from games import game_dir, named

STAGES = ("commit", "sim", "merge")


def workers(default: int = 4, cap: int = 4) -> int:
    raw = os.environ.get("KEGA_JOBS") or os.environ.get("SIM_WORKERS")
    if raw is None:
        return max(1, min(cap, default))
    try:
        value = int(raw)
    except ValueError:
        return max(1, min(cap, default))
    return max(1, min(cap, value))


def _git(root: Path, *args: str, **extra: str) -> str:
    return subprocess.check_output(
        ["git", *args],
        cwd=root,
        text=True,
        env={**os.environ, **extra},
    ).strip()


def _config_path(root: Path) -> Path:
    for rel in ("ci.toml", "tools/ci.toml"):
        path = root / rel
        if path.is_file():
            return path
    raise SystemExit(f"{root}: ci.toml (または tools/ci.toml) が無い")


def _snapshot(root: Path) -> dict[str, str]:
    with TemporaryDirectory() as work:
        index = Path(work) / "index"
        git_index = Path(_git(root, "rev-parse", "--git-path", "index"))
        if not git_index.is_absolute():
            git_index = root / git_index
        if git_index.is_file():
            copy2(git_index, index)
        _git(root, "add", "-A", GIT_INDEX_FILE=str(index))
        listing = _git(root, "ls-files", "-s", GIT_INDEX_FILE=str(index))
    return {
        path: entry
        for entry, path in (line.split("\t", 1) for line in listing.splitlines())
    }


def _imported(root: Path, scripts: list[str]) -> list[str]:
    found = list(scripts)
    for script in found:
        script_path = root / script
        if not script_path.is_file():
            continue
        for name in re.findall(r"(?m)^\s*(?:from|import)\s+(\w+)", script_path.read_text(encoding="utf-8")):
            for folder in {Path(script).parent, Path("tools")}:
                candidate = str(folder / f"{name}.py")
                if (root / candidate).is_file() and candidate not in found:
                    found.append(candidate)
    return found


def _step_command(name: str, step: dict, refresh: bool) -> list[str]:
    if refresh and "refresh_command" in step:
        return list(step["refresh_command"])
    if "command" in step:
        return list(step["command"])
    recipe = step.get("refresh", step.get("recipe", name)) if refresh else step.get("recipe", name)
    return ["just", recipe]


def _step_key(root: Path, plan: dict, name: str, step: dict, files: dict[str, str]) -> str:
    inputs = plan.get("inputs", {})
    reads = [path for entry in step["reads"] for path in inputs.get(entry, [entry])]
    reads += _imported(root, step.get("scripts", []))
    if "command" in step:
        seed = json.dumps(step["command"], sort_keys=True).encode("utf-8")
    else:
        recipe = step.get("recipe", name)
        seed = subprocess.check_output(["just", "--show", recipe], cwd=root)
    digest = sha256(seed)
    for read in reads:
        matches = sorted(
            path for path in files if path == read or path.startswith(read + "/")
        )
        if not matches:
            raise SystemExit(f"{name} reads {read}, which does not exist")
        for path in matches:
            if "game" in step["reads"] or not path.endswith("_test.kizu"):
                digest.update(f"{path} {files[path]}\n".encode("utf-8"))
    return f"{name}-{digest.hexdigest()}"


def _spent() -> float:
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    return usage.ru_utime + usage.ru_stime


def _run_step(root: Path, command: list[str], budget: float, log: Path) -> tuple[int | None, float]:
    before = _spent()
    env = {**os.environ, "KEGA_JOBS": str(workers()), "SIM_WORKERS": str(workers())}
    with log.open("wb") as output:
        child = subprocess.Popen(
            command,
            cwd=root,
            stdout=output,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            env=env,
        )
        try:
            code = child.wait(timeout=max(5.0, 10.0 * budget))
        except subprocess.TimeoutExpired:
            code = None
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
    return code, _spent() - before


def chosen_steps(plan: dict, tier: str, only: list[str]) -> dict[str, dict]:
    tiers = (tier,) if tier not in STAGES else STAGES[: STAGES.index(tier) + 1]
    steps = {
        name: step
        for name, step in plan["steps"].items()
        if step["tier"] in tiers
    }
    if tier == "merge":
        for name in list(steps):
            if steps[name].get("skip_in_merge"):
                del steps[name]
    unknown = set(only) - set(steps)
    if unknown:
        raise SystemExit(f"{tier} has no step {', '.join(sorted(unknown))}")
    return {name: step for name, step in steps.items() if not only or name in only}


def run_ci(root: Path, tier: str, only: list[str], refresh: bool = False, full: bool = False) -> bool:
    plan = tomllib.loads(_config_path(root).read_text(encoding="utf-8"))
    if tier not in plan["tiers"]:
        raise SystemExit(f"unknown tier: {tier}")
    common = Path(_git(root, "rev-parse", "--git-common-dir"))
    if not common.is_absolute():
        common = root / common
    shared = common / "kega-ci"
    shared.mkdir(parents=True, exist_ok=True)
    logs = root / "build" / "ci"
    logs.mkdir(parents=True, exist_ok=True)

    failed = []
    tier_cpu = 0.0
    tier_budget = float(plan["tiers"][tier])

    with (shared / "lock").open("w") as lock:
        if tier != "commit":
            fcntl.flock(lock, fcntl.LOCK_EX)
        for name, step in chosen_steps(plan, tier, only).items():
            stamp = shared / _step_key(root, plan, name, step, _snapshot(root))
            if not full and not refresh and stamp.exists():
                print(f"same  {name}", flush=True)
                continue
            command = _step_command(name, step, refresh)
            budget = float(step["budget"])
            start = time.monotonic()
            log_path = logs / f"{name}.log"
            code, cost = _run_step(root, command, budget, log_path)
            tier_cpu += cost
            verdict = "stuck" if code is None else "fail" if code else "over" if cost > budget else "ok"
            print(
                f"{verdict:5} {name}  cpu {cost:.1f}/{budget:.1f}s  wall {time.monotonic() - start:.1f}s",
                flush=True,
            )
            if verdict != "ok":
                failed.append(name)
                print(log_path.read_text(errors="replace")[-1500:], flush=True)
                continue
            (shared / _step_key(root, plan, name, step, _snapshot(root))).touch()

    if tier_cpu > tier_budget:
        print(f"over  tier:{tier}  cpu {tier_cpu:.1f}/{tier_budget:.1f}s", flush=True)
        failed.append(f"tier:{tier}")

    if tier == "merge" and not only and "exhaustive" in plan["tiers"]:
        files = _snapshot(root)
        stale = [
            name
            for name, step in chosen_steps(plan, "exhaustive", []).items()
            if not (shared / _step_key(root, plan, name, step, files)).exists()
        ]
        if stale:
            print(f"Not covered here: exhaustive {' '.join(stale)}", flush=True)

    return not failed


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("game")
    parser.add_argument("tier")
    parser.add_argument("steps", nargs="*")
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--full", action="store_true")
    options = parser.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    root = game_dir(named(options.game)).resolve()
    ok = run_ci(root, options.tier, options.steps, refresh=options.refresh, full=options.full)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
