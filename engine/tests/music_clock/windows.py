#!/usr/bin/env python3
"""Verify event_music on the Windows host (XAudio2) on the Windows machine (KEGA_WIN_HOST, default mywin): the probe
plays script.kizu through win_play_sounds and win_music_frame with the master volume at 0 (nothing is heard) and
writes the time and what win_music_poll sends each frame. The position has to move with the clock at the speed of the
music, and the change has to come at the bar.
The probe runs on the signed-in desktop through a scheduled task with a hidden console, quits by itself after about
16 s, and the task, the probe and its folder are removed afterwards."""

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from ramps import SECONDS, apart, write_ramps  # noqa: E402
from run import find_kizu, package  # noqa: E402

TASK = "kega-music-clock"
LOOP = SECONDS * 1000


def ssh(host, command, check=True):
    return subprocess.run(["ssh", host, command], check=check, capture_output=True, text=True, encoding="utf-8", errors="replace")


def powershell(host, script, check=True):
    return ssh(host, "powershell -NoProfile -NonInteractive -Command \"" + script.replace('"', '\\"') + "\"", check)


def build(work):
    found = [p for base in (ROOT / "build/toolchain", Path.home() / ".local/opt") for p in sorted(base.glob("llvm-mingw-*")) if p.is_dir()]
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in found), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
    exe = work / "clock.exe"
    probe = package(work, "win_main.kizu", "win_probe.kizu", "script.kizu")
    subprocess.run([find_kizu(), "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(probe)], check=True, env=env)
    return exe


def run(host):
    action = "$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd /c kega-clock\\clock.exe > kega-clock\\out.txt 2>&1 & echo done>> kega-clock\\out.txt' -WorkingDirectory $env:USERPROFILE"
    settings = "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 90) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries"
    principal = "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive"
    powershell(host, f"{action}; {settings}; {principal}; Register-ScheduledTask -TaskName {TASK} -Action $a -Settings $s -Principal $p -Force | Out-Null; Start-ScheduledTask -TaskName {TASK}")
    try:
        deadline = time.time() + 90
        out = ""
        while time.time() < deadline:
            time.sleep(3)
            out = ssh(host, "type kega-clock\\out.txt", check=False).stdout
            if "done" in out.split():
                return out
        raise SystemExit("music-clock win: 終わらなかった:\n" + out)
    finally:
        powershell(host, f"Stop-ScheduledTask -TaskName {TASK} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName {TASK} -Confirm:$false; Stop-Process -Name clock -Force -ErrorAction SilentlyContinue", check=False)


def pace(rows, first, last):
    part = [r for r in rows if first <= r[0] <= last and r[2]]
    moved = sum((b[4] - a[4]) % LOOP for a, b in zip(part, part[1:]))
    return moved / ((part[-1][1] - part[0][1]) / 1000)


def check(out):
    numbers = [int(word) for word in out.split() if word.lstrip("-").isdigit()]
    rows = [numbers[k:k + 5] for k in range(0, len(numbers) - len(numbers) % 5, 5)]
    if len(rows) < 900:
        raise SystemExit("music-clock win: 行が足りない:\n" + out[-2000:])
    told = [r for r in rows if r[2]]
    order = [r[3] for k, r in enumerate(told) if k == 0 or told[k - 1][3] != r[3]]
    turn = next(k for k in range(1, len(told)) if told[k][3] == 1)
    paces = [(label, want, pace(rows, first, last)) for label, want, first, last in [
        ("ふつう", 1.0, 5, 55), ("sound_speed 0.45", 0.45, 75, 119), ("消音", 1.0, 131, 145), ("1 秒コマが来ない間", 1.0, 30, 31), ("曲の速さ 1.5", 1.5, 555, 598), ("曲の速さ 0.5", 0.5, 605, 648)]]
    checks = [
        ("曲の順", order == [0, 1, -1, 0, 2, -1, 2], f"{order}"),
        *[(f"位置の進み ({label})", abs(got - want) <= 0.08, f"{got:.3f} 倍 (正しくは {want})") for label, want, got in paces],
        ("小節で替わる", apart(told[turn - 1][4], 0) <= 60 and told[turn][4] <= 60, f"前の曲の {told[turn - 1][4]} ms から新しい曲の {told[turn][4]} ms"),
        ("cut_music の次のコマ", next(r[3] for r in rows if r[0] == 301 and r[2]) == -1, "鳴っていない"),
        ("watch_music をやめた後", all(r[2] == 0 for r in rows if 360 < r[0] <= 390), "知らせない"),
    ]
    for label, ok, said in checks:
        print(f"music-clock win: {label}: {said}{'' if ok else ' ← 落ちた'}")
    failed = [label for label, ok, _ in checks if not ok]
    if failed:
        raise SystemExit("music-clock win: 落ちた: " + "、".join(failed))


def main():
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    with tempfile.TemporaryDirectory(prefix="kega-music-clock-win-") as tmp:
        work = Path(tmp).resolve()
        exe = build(work)
        write_ramps(work / "audio")
        ssh(host, "rmdir /s /q kega-clock", check=False)
        ssh(host, "mkdir kega-clock\\audio")
        try:
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-clock/clock.exe"], check=True)
            subprocess.run(["scp", "-q", *[str(p) for p in sorted((work / "audio").iterdir())], f"{host}:kega-clock/audio/"], check=True)
            check(run(host))
        finally:
            ssh(host, "rmdir /s /q kega-clock", check=False)


if __name__ == "__main__":
    main()
