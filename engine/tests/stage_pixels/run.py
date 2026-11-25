#!/usr/bin/env python3
"""Verify event_stage_pixels (the pixels the stage is drawn with).

Without flags: the shared rule (tell_stage_pixels) on the Mac: one event at the start, none while the rounded size stays,
one per change.
--window: also opens one Mac window (it takes the focus), asks note_window_size twice, and checks that the stage pixels
arrive at the start and after each change and are the asked size x backingScaleFactor. The window closes itself after
240 frames.
--windows: cross-builds the probe with llvm-mingw and runs the rule and the same window check on the Windows machine
(KEGA_WIN_HOST, default mywin): the window opens on the signed-in desktop through a scheduled task with a hidden
console, the expected size is the asked size x the system DPI / 96 (physical pixels), and the task, the probe and its
folder are removed afterwards."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
EVENT = 36
ASPECT = 1778
TASK = "kega-stage-pixels"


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


def package(work):
    src = work / "package/src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / "main.kizu", src / "main.kizu")
    shutil.copy(HERE / "probe.kizu", src / "engine/zz_stage_pixels_probe.kizu")
    (work / "package/kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return work / "package"


def check_unit(out, label):
    words = out.split()
    at = words.index("unit")
    count = int(words[at + 1])
    got = [tuple(int(w) for w in words[at + 2 + k * 3:at + 5 + k * 3]) for k in range(count)]
    want = [(EVENT, 1280, 720), (EVENT, 2560, 1440), (EVENT, 2560, 1439), (EVENT, 1280, 720)]
    if got != want:
        raise SystemExit(f"stage pixels {label}: tell_stage_pixels gave {got}, want {want}")
    print(f"stage pixels {label}: tell_stage_pixels sends {len(got)} events for 6 sizes (only changes)")


def fit(width, height):
    wide = height * ASPECT / 1000
    if wide <= width:
        return wide, height
    return width, width * 1000 / ASPECT


def check_window(out, label, client):
    words = out.split()
    if "end" not in words:
        raise SystemExit(f"stage pixels {label}: the window did not run to the end:\n{out[-2000:]}")
    told = []
    asks = []
    k = 0
    while k < len(words):
        if words[k] == "pixels":
            told.append((int(words[k + 1]), int(words[k + 2]), int(words[k + 3])))
            k += 4
        elif words[k] == "asked":
            asks.append((int(words[k + 1]), int(words[k + 2])))
            k += 3
        else:
            k += 1
    if not told or told[0][0] > 1:
        raise SystemExit(f"stage pixels {label}: no event at the start: {told}")
    for before, after in zip(told, told[1:]):
        if before[1:] == after[1:]:
            raise SystemExit(f"stage pixels {label}: the same size was sent twice: {told}")
    for frame, width in asks:
        w, h = fit(*client(width, width * 9 // 16))
        want = (int(w + 0.5), int(h + 0.5))
        later = [t for t in told if frame < t[0] <= frame + 30]
        if not later or later[-1][1:] != want:
            raise SystemExit(f"stage pixels {label}: after asking {width} pt/logical at frame {frame}, got {later}, want {want}")
        print(f"stage pixels {label}: asked {width}x{width * 9 // 16} at frame {frame} -> {later[-1][1]}x{later[-1][2]} at frame {later[-1][0]}")
    print(f"stage pixels {label}: start {told[0][1]}x{told[0][2]}, {len(told)} events, no repeats")


def number_after(out, word):
    words = out.split()
    return int(words[words.index(word) + 1])


def ssh(host, command, check=True):
    return subprocess.run(["ssh", host, command], check=check, capture_output=True, text=True, encoding="utf-8", errors="replace")


def powershell(host, script, check=True):
    return ssh(host, "powershell -NoProfile -NonInteractive -Command \"" + script.replace('"', '\\"') + "\"", check)


def windows(kizu, work):
    mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
    env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
    exe = work / "pixels.exe"
    subprocess.run([kizu, "build", "--target", "native", "--opt", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package(work / "win"))], check=True, env=env)
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    ssh(host, "rmdir /s /q kega-pixels", check=False)
    ssh(host, "mkdir kega-pixels")
    try:
        subprocess.run(["scp", "-q", str(exe), f"{host}:kega-pixels/pixels.exe"], check=True)
        check_unit(ssh(host, "kega-pixels\\pixels.exe").stdout, "windows")
        action = "$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd /c kega-pixels\\pixels.exe window > kega-pixels\\out.txt 2>&1 & echo done>> kega-pixels\\out.txt' -WorkingDirectory $env:USERPROFILE"
        settings = "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 60) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries"
        principal = "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive"
        powershell(host, f"{action}; {settings}; {principal}; Register-ScheduledTask -TaskName {TASK} -Action $a -Settings $s -Principal $p -Force | Out-Null; Start-ScheduledTask -TaskName {TASK}")
        try:
            deadline = time.time() + 60
            out = ""
            while time.time() < deadline:
                time.sleep(2)
                out = ssh(host, "type kega-pixels\\out.txt", check=False).stdout
                if "done" in out.split():
                    break
            else:
                raise SystemExit("stage pixels windows: the window did not finish:\n" + out)
        finally:
            powershell(host, f"Stop-ScheduledTask -TaskName {TASK} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName {TASK} -Confirm:$false -ErrorAction SilentlyContinue; Stop-Process -Name pixels -Force -ErrorAction SilentlyContinue", check=False)
        dpi = number_after(out, "dpi")
        print(f"stage pixels windows: system DPI {dpi} ({dpi * 100 // 96}%)")
        check_window(out, "windows", lambda w, h: (w * dpi // 96, h * dpi // 96))
    finally:
        ssh(host, "rmdir /s /q kega-pixels", check=False)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-stage-pixels-") as tmp:
        work = Path(tmp).resolve()
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package(work / "mac"))], check=True)
            check_unit(subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout, "mac")
            if "--window" in sys.argv:
                out = subprocess.run([str(exe), "window"], check=True, capture_output=True, text=True, timeout=120).stdout
                scale = number_after(out, "scale") / 100
                print(f"stage pixels mac: backingScaleFactor {scale}")
                check_window(out, "mac", lambda w, h: (w * scale, h * scale))
        if "--windows" in sys.argv:
            windows(kizu, work)


if __name__ == "__main__":
    main()
