#!/usr/bin/env python3
"""Verify sound_speed on the Windows host (XAudio2) on the Windows machine (KEGA_WIN_HOST, default mywin): a probe
plays the test tones through win_play_sounds and win_music_frame with the master volume at 0 (nothing is heard), in
the same scenes as mac.py, and writes each frame the speed, and for the effect, the loop and
the BGM voice the samples played and the frequency ratio, and the song. The pitch shows as how fast each voice reads
its samples.
The probe runs on the signed-in desktop through a scheduled task with a hidden console, quits by itself after about
19 s, and the task, the probe and its folder are removed afterwards."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from run import find_kizu  # noqa: E402
from tones import write_tones  # noqa: E402

SCENE = 192 / 60
TASK = "kega-sound-speed"


def ssh(host, command, check=True):
    return subprocess.run(["ssh", host, command], check=check, capture_output=True, text=True, encoding="utf-8", errors="replace")


def powershell(host, script, check=True):
    return ssh(host, "powershell -NoProfile -NonInteractive -Command \"" + script.replace('"', '\\"') + "\"", check)


def build(work):
    package = work / "package"
    shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
    shutil.copy(HERE / "win_probe.kizu", package / "src/engine/zz_sound_speed_probe.kizu")
    shutil.copy(HERE / "win_main.kizu", package / "src/main.kizu")
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
    exe = work / "speed.exe"
    subprocess.run([find_kizu(), "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
    return exe


def run(host):
    action = "$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd /c kega-speed\\speed.exe > kega-speed\\out.txt 2>&1 & echo done>> kega-speed\\out.txt' -WorkingDirectory $env:USERPROFILE"
    settings = "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 90) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries"
    principal = "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive"
    powershell(host, f"{action}; {settings}; {principal}; Register-ScheduledTask -TaskName {TASK} -Action $a -Settings $s -Principal $p -Force | Out-Null; Start-ScheduledTask -TaskName {TASK}")
    try:
        deadline = time.time() + 90
        out = ""
        while time.time() < deadline:
            time.sleep(3)
            out = ssh(host, "type kega-speed\\out.txt", check=False).stdout
            if "done" in out.split():
                return out
        raise SystemExit("sound-speed win: 終わらなかった:\n" + out)
    finally:
        powershell(host, f"Stop-ScheduledTask -TaskName {TASK} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName {TASK} -Confirm:$false; Stop-Process -Name speed -Force -ErrorAction SilentlyContinue", check=False)


def rate(rows, scene, column, start, end):
    part = [r for r in rows if r[0] == scene and start <= r[1] / 60 < end and r[column] >= 0]
    first, last = part[0], part[-1]
    return (last[column] - first[column]) / ((last[2] - first[2]) / 1e6) / 44100


def check(out):
    numbers = [int(word) for word in out.split() if word.lstrip("-").isdigit()]
    rows = [numbers[k:k + 11] for k in range(0, len(numbers) - len(numbers) % 11, 11)]
    if len(rows) < 4 * 192 + 360:
        raise SystemExit("sound-speed win: 行が足りない:\n" + out[-2000:])
    failed = []
    for scene, label, column in [(0, "効果音", 4), (1, "ループ", 6), (2, "BGM", 8)]:
        for start, end, want in [(0.3, 0.9, 1.0), (1.3, 1.9, 0.45), (2.3, 2.9, 1.0)]:
            got = rate(rows, scene, column, start, end)
            ratio = [r[column + 1] / 1e6 for r in rows if r[0] == scene and start <= r[1] / 60 < end]
            ok = abs(got - want) <= want * 0.03 and all(abs(x - want) < 0.001 for x in ratio)
            print(f"sound-speed win: {label} {want}: 1 秒に読む量 {got:.3f} 倍、周波数比 {min(ratio):.3f}..{max(ratio):.3f}{'' if ok else ' ← ずれた'}")
            if not ok:
                failed.append(f"{label} {want}")
    wobble = [r for r in rows if r[0] == 3 and r[1] >= 20 and r[1] < 178]
    steps = max(abs(b[3] - a[3]) / 1e6 for a, b in zip(wobble, wobble[1:]))
    follow = max(max(min(abs(wobble[k][c] - wobble[k - j][3]) for j in range(3)) for c in (7, 9)) / 1e6 for k in range(2, len(wobble)))
    back = sum(1 for a, b in zip(wobble, wobble[1:]) if b[6] < a[6] or b[8] < a[8])
    print(f"sound-speed win: 毎フレーム速さを 0.45..1 で変える 2.6 秒: 1 フレームの速さの変化 最大 {steps:.3f} (上限 {0.55 * 0.35:.3f})、"
          f"ループと BGM の周波数比と直近 3 フレームの速さの差 最大 {follow:.4f}、読んだ量が戻った (作り直した) 回 {back}")
    if steps > 0.55 * 0.35 + 1e-6 or follow > 0.001 or back > 0:
        failed.append("毎フレーム変える")
    switch = next((r[1] / 60 for r in rows if r[0] == 4 and r[10] == 1), -1)
    ok = 4.2 <= switch <= 4.7
    print(f"sound-speed win: 0.45 の BGM を 0.5 秒で次の小節に替える: {switch:.2f} 秒に替わった (曲の 2 秒目 = 0.45 で約 4.4 秒){'' if ok else ' ← ずれた'}")
    if not ok:
        failed.append("小節で替える")
    if failed:
        raise SystemExit("sound-speed win: 落ちた: " + "、".join(failed))


def main():
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    with tempfile.TemporaryDirectory(prefix="kega-sound-speed-win-") as tmp:
        work = Path(tmp).resolve()
        exe = build(work)
        write_tones(work / "audio")
        ssh(host, "rmdir /s /q kega-speed", check=False)
        ssh(host, "mkdir kega-speed\\audio")
        subprocess.run(["scp", "-q", str(exe), f"{host}:kega-speed/speed.exe"], check=True)
        subprocess.run(["scp", "-q", *[str(p) for p in sorted((work / "audio").iterdir())], f"{host}:kega-speed/audio/"], check=True)
        try:
            out = run(host)
            if "--keep" in sys.argv:
                Path(sys.argv[sys.argv.index("--keep") + 1]).write_text(out)
            check(out)
        finally:
            ssh(host, "rmdir /s /q kega-speed", check=False)


if __name__ == "__main__":
    main()
