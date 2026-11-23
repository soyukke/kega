#!/usr/bin/env python3
"""Verify event_now: civil_time against Python's calendar, and the Mac / Windows host clock against the OS clock.

--windows also cross-builds the probe with llvm-mingw and runs it on the Windows machine over ssh (KEGA_WIN_HOST, default mywin)."""

import datetime
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
EVENT_NOW = 34


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def package(work, host):
    src = work / "package/src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / "clock.kizu", src / "main.kizu")
    (src / "engine/clock_probe.kizu").write_text(
        "pub fn probe_host_now() -> Events {\n"
        "    var events = new_events();\n"
        f"    {host}_tell_now(-1, &var events);\n"
        "    return events;\n"
        "}\n"
    )
    (work / "package/kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return work / "package"


def check(output, offset_now, label):
    values = [int(line) for line in output.split()]
    count = 12 * 5
    for k in range(count):
        seconds, offset, *got = values[k * 9:(k + 1) * 9]
        t = datetime.datetime(1970, 1, 1) + datetime.timedelta(seconds=seconds + offset * 60)
        want = [t.year, t.month, t.day, t.hour, t.minute, t.second, (t.weekday() + 1) % 7]
        if got != want:
            raise SystemExit(f"civil_time({seconds}, {offset}) = {got}, want {want}")
    rest = values[count * 9:]
    if rest[0] != 1 or rest[1] != EVENT_NOW or rest[4] != 0:
        raise SystemExit(f"{label}: want one event_now, got {rest}")
    if abs(rest[2] - time.time()) > 30:
        raise SystemExit(f"{label}: seconds {rest[2]} far from {time.time():.0f}")
    if rest[3] != offset_now:
        raise SystemExit(f"{label}: offset {rest[3]} min, want {offset_now}")
    print(f"{label}: civil_time matches for {count} samples; event_now {rest[2]} {rest[3]:+d} min")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-clock-") as tmp:
        work = Path(tmp).resolve()
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package(work / "mac", "mac"))], check=True)
            offset = round(datetime.datetime.now().astimezone().utcoffset().total_seconds() / 60)
            check(subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout, offset, "mac")
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "clock.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package(work / "win", "win"))], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-clock.exe"], check=True)
            ran = subprocess.run(["ssh", host, "kega-clock.exe & powershell -NoProfile -Command \"[int][TimeZoneInfo]::Local.GetUtcOffset([DateTime]::UtcNow).TotalMinutes\" & del kega-clock.exe"],
                                 check=True, capture_output=True, text=True).stdout.split()
            check("\n".join(ran[:-1]), int(ran[-1]), "windows")


if __name__ == "__main__":
    main()
