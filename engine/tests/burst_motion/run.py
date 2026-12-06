#!/usr/bin/env python3
"""Verify set_burst_motion, set_burst_floor and set_burst_blend: 90 bursts (over the old limit of 64) with no motion
given, with the default motion given and with heavy falling fragments that bounce on the floor, rising added flames
and gold drops that stop on the floor, shot by the Mac shots, by the Web look (look.js in Chrome and, when kugi pins
it, WebKit) and with --windows by the Windows shots on the Windows machine over ssh (KEGA_WIN_HOST, default mywin).
check.mjs compares them (Mac is the reference)."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
NAMES = ["base.raw", "same.raw", "tuned.raw", "empty.raw"]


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


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-burst-motion-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        pictures = []
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("burst_motion: GPU が無いので Mac は飛ばした")
                return
            pictures += [str(mac), "mac"]
        else:
            print("burst_motion: 基準の Mac の絵が撮れないので飛ばした")
            return
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "burst-motion.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-burst-motion.exe"], check=True)
            subprocess.run(["ssh", host, "mkdir kega-burst-motion 2>nul & kega-burst-motion.exe kega-burst-motion\\"], check=True)
            win = work / "win"
            win.mkdir()
            for name in NAMES:
                subprocess.run(["scp", "-q", f"{host}:kega-burst-motion/{name}", str(win / name)], check=True)
            subprocess.run(["ssh", host, "del kega-burst-motion.exe & rmdir /s /q kega-burst-motion"], check=True)
            pictures += [str(win), "windows"]
        if "--no-web" not in sys.argv:
            web = work / "web"
            subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(web / "dist"), str(package)], check=True)
            shutil.copy(HERE / "browser.html", web)
            shutil.copy(ROOT / "engine/web/look.js", web)
            shutil.copytree(ROOT / "engine/web/vendor", web / "vendor")
            if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
                command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            else:
                command = ["node", str(HERE / "browser.cjs"), str(web), str(work / "shots")]
            probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
            if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
                print("burst_motion: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            else:
                subprocess.run(command, timeout=180, check=True, cwd=ROOT)
                for name in ["chrome", "webkit"]:
                    if (work / "shots" / name / NAMES[0]).is_file():
                        pictures += [str(work / "shots" / name), name]
        subprocess.run(["node", str(HERE / "check.mjs"), *pictures], check=True)


if __name__ == "__main__":
    main()
