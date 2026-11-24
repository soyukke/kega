#!/usr/bin/env python3
"""Measure the Windows host with many overlay texts that move or change every frame (engine/tests/overlay_motion):
fps and CPU (1 core = 100%) each second in a real 1280x720 window on the Windows machine (KEGA_WIN_HOST, default
mywin). The window runs on the signed-in desktop through a scheduled task; the probe quits by itself after the asked
seconds and the task is stopped by Windows after seconds + 60. --seconds <n> (default 60), --exe <probe.exe> reuses a
built probe, --shots <dir> also fetches 12 shots of the scene (motion100.raw ..) drawn by the Windows shots. --scene
cover measures the other scene: about 100 still items under a full-screen rect whose alpha changes every frame and 60
moving lines, so the overlay is repainted whole every frame (default motion: the moving texts). --scene layers: 60 lines
that cross the screen every frame at the bottom of the overlay, about 100 still items above them, and every 400 frames
a new screen of 30 texts in words not drawn before. --scene prepare: the same, and the next screen's texts are
given to prepare_text 200 frames before they show. --scene changing: about 100 still items under 20 round tags
whose place and alpha change every frame and 20 outlined texts whose value, place and size change every frame, over
a full-screen rect whose alpha changes every frame and 4 edge rects that fade toward the middle. --scene grow: 6 outlined
texts on 3 still plates grow from size 8 to 160 in one second (60 frames, then again) and slide 1 unit each frame (97
frames, then back), so a size and place do not come again soon (like texts on 3D plates as the camera nears), drawn as
today (the outline grows with the size). --scene picture: the same texts given to set_text_picture with base size 128, so each is painted
once and scaled. --times <file> also sets
KEGA_FRAME_TIMES for the window, fetches the per-frame times to <file> and sums them up with tools/frame_times.py."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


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


def option(name, default):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else default


def build(work):
    package = work / "package"
    shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
    shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
    exe = work / "motion.exe"
    subprocess.run([find_kizu(), "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
    return exe


def ssh(host, command, check=True):
    return subprocess.run(["ssh", host, command], check=check, capture_output=True, text=True, encoding="utf-8", errors="replace")


def powershell(host, script):
    return ssh(host, "powershell -NoProfile -NonInteractive -Command \"" + script.replace('"', '\\"') + "\"")


def measure(host, seconds, scene, times):
    task = "kega-overlay-motion"
    env = "set KEGA_FRAME_TIMES=kega-motion\\times.txt&& " if times else ""
    action = f"$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd /c {env}kega-motion\\motion.exe window {seconds} {scene} > kega-motion\\out.txt 2>&1' -WorkingDirectory $env:USERPROFILE"
    settings = f"$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds {seconds + 60}) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries"
    principal = "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive"
    powershell(host, f"{action}; {settings}; {principal}; Register-ScheduledTask -TaskName {task} -Action $a -Settings $s -Principal $p -Force | Out-Null; Start-ScheduledTask -TaskName {task}")
    try:
        deadline = time.time() + seconds + 90
        out = ""
        while time.time() < deadline:
            time.sleep(5)
            out = ssh(host, "type kega-motion\\out.txt", check=False).stdout
            if "size" in out.split():
                break
        return out
    finally:
        powershell(host, f"Stop-ScheduledTask -TaskName {task} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName {task} -Confirm:$false")


def report(out):
    words = out.split()
    rows = []
    for k, word in enumerate(words):
        if word == "second":
            rows.append((int(words[k + 2]) / 10, int(words[k + 3]) / 10))
        if word == "size":
            print(f"overlay motion: 窓の中 {words[k + 1]}x{words[k + 2]}")
    if not rows:
        raise SystemExit("overlay motion: 結果が無い:\n" + out)
    fps = [r[0] for r in rows]
    cpu = [r[1] for r in rows]
    print(f"overlay motion: {len(rows)} 秒、fps 平均 {sum(fps) / len(fps):.1f} (最低 {min(fps):.1f})、CPU 平均 {sum(cpu) / len(cpu):.1f}% (最大 {max(cpu):.1f}%)")


def main():
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    seconds = int(option("--seconds", "60"))
    scene = option("--scene", "motion")
    with tempfile.TemporaryDirectory(prefix="kega-overlay-motion-") as tmp:
        work = Path(tmp).resolve()
        exe = Path(option("--exe", "")) if "--exe" in sys.argv else build(work)
        ssh(host, "mkdir kega-motion 2>nul & del /q kega-motion\\*", check=False)
        subprocess.run(["scp", "-q", str(exe), f"{host}:kega-motion/motion.exe"], check=True)
        try:
            if "--shots" in sys.argv:
                dest = Path(option("--shots", ""))
                dest.mkdir(parents=True, exist_ok=True)
                ssh(host, f"kega-motion\\motion.exe shots kega-motion\\ {scene}")
                for n in range(12):
                    subprocess.run(["scp", "-q", f"{host}:kega-motion/motion{100 + n}.raw", str(dest)], check=True)
            if seconds > 0:
                times = option("--times", "")
                report(measure(host, seconds, scene, times))
                if times:
                    sys.stdout.flush()
                    subprocess.run(["scp", "-q", f"{host}:kega-motion/times.txt", times], check=True)
                    subprocess.run([sys.executable, str(ROOT / "tools/frame_times.py"), times], check=True)
        finally:
            ssh(host, "rmdir /s /q kega-motion", check=False)


if __name__ == "__main__":
    main()
