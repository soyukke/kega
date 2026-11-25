#!/usr/bin/env python3
"""字の幅のイベントが 1 フレームの Events (10240 個) に入らないゲーム (文言 2800 個・書体 3 つ) でも、Windows の host
(`win_begin`) がフレームに分けて全部の幅・区切り・埋める印の形を届けるか、Windows 機 (KEGA_WIN_HOST、既定 mywin) で確かめる (#189)。
probe はログオン中の画面にタスク スケジューラで窓を出し、幅が揃ってから 30 フレームで自分で閉じる。
同じ書体と文言を Mac の headless (`measure_widths`) で測った幅と比べる。タスク・probe・フォルダは後で消す。"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / "engine/tests"))
from text_width import find_kizu, gpos, gsub, kern_table, make_font  # noqa: E402

TASK = "kega-measure-host"
FOLDER = "kega-measure-host"


def ssh(host, command, check=True):
    return subprocess.run(["ssh", host, command], check=check, capture_output=True, text=True, encoding="utf-8", errors="replace")


def powershell(host, script, check=True):
    return ssh(host, "powershell -NoProfile -NonInteractive -Command \"" + script.replace('"', '\\"') + "\"", check)


def build(work, kizu, triple=None):
    package = work / ("package-win" if triple else "package")
    shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
    shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
    (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    env = os.environ
    args = [kizu, "build", "--target", "native", "--opt"]
    if triple:
        mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
        env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
        args += ["--triple", triple]
    exe = work / ("measure.exe" if triple else "measure")
    subprocess.run(args + ["-o", str(exe), str(package)], check=True, env=env)
    return exe


def write_fonts(folder):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "a.ttf").write_bytes(make_font(12, 1000, {"GPOS": gpos(), "GSUB": gsub(), "kern": kern_table()}))
    (folder / "b.ttf").write_bytes(make_font(4, 2048))
    (folder / "c.ttf").write_bytes(make_font(12, 1000))


def run(host):
    action = f"$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd /c {FOLDER}\\measure.exe > {FOLDER}\\out.txt 2>&1 & echo done>> {FOLDER}\\out.txt' -WorkingDirectory $env:USERPROFILE"
    settings = "$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 60) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries"
    principal = "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive"
    powershell(host, f"{action}; {settings}; {principal}; Register-ScheduledTask -TaskName {TASK} -Action $a -Settings $s -Principal $p -Force | Out-Null; Start-ScheduledTask -TaskName {TASK}")
    try:
        deadline = time.time() + 60
        out = ""
        while time.time() < deadline:
            time.sleep(2)
            out = ssh(host, f"type {FOLDER}\\out.txt", check=False).stdout
            if "done" in out.split():
                return out
        raise SystemExit("measure-host win: 終わらなかった:\n" + out)
    finally:
        powershell(host, f"Stop-ScheduledTask -TaskName {TASK} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName {TASK} -Confirm:$false; Stop-Process -Name measure -Force -ErrorAction SilentlyContinue", check=False)


def main():
    host = os.environ.get("KEGA_WIN_HOST", "mywin")
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-measure-host-") as tmp:
        work = Path(tmp).resolve()
        mac = build(work, kizu)
        write_fonts(Path(str(mac) + "-assets") / "fonts")
        want = [line.strip() for line in subprocess.run([str(mac)], check=True, capture_output=True, text=True).stdout.splitlines() if line.strip()]
        exe = build(work, kizu, "x86_64-w64-windows-gnu")
        write_fonts(work / "win" / "fonts")
        ssh(host, f"rmdir /s /q {FOLDER}", check=False)
        ssh(host, f"mkdir {FOLDER}\\fonts")
        try:
            subprocess.run(["scp", "-q", str(exe), f"{host}:{FOLDER}/measure.exe"], check=True)
            subprocess.run(["scp", "-q", *[str(p) for p in sorted((work / "win" / "fonts").iterdir())], f"{host}:{FOLDER}/fonts/"], check=True)
            out = run(host)
        finally:
            ssh(host, f"rmdir /s /q {FOLDER}", check=False)
    lines = [line.strip() for line in out.splitlines() if line.strip() and line.strip() != "done"]
    frames = next((line for line in lines if line.startswith("frames ")), "")
    got = [line for line in lines if line.startswith(("lost ", "font ", "last "))]
    print("measure-host mac: " + " / ".join(want))
    print("measure-host win: " + " / ".join(lines))
    if not frames or int(frames.split()[1]) < 2:
        raise SystemExit(f"measure-host win: 幅が 2 フレーム以上に分けて届いていない ({frames or '揃わない'})")
    if want[0] != "lost 0 0 0" or got != want:
        raise SystemExit("measure-host win: Windows の host で届いた幅が Mac の headless と違う (上の行)")
    print(f"measure-host win: 文言 2800 個・書体 3 つの幅が {frames.split()[1]} フレーム目で揃い、Mac の headless と同じ")


if __name__ == "__main__":
    main()
