#!/usr/bin/env python3
"""Verify inline ruby in overlay text ({ruby:base:reading}): the same frame shot by the Mac shots, by the Web overlay
(Chrome and, when given, WebKit) and, with --windows, by the Windows shots on the Windows machine over ssh.
KEGA_RUBY_KEEP=<dir> keeps the PNGs."""

import os
import shutil
import subprocess
import sys
import tempfile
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


def check_raw(raw, label, order="bgra"):
    subprocess.run(["node", str(HERE / "raw.mjs"), str(raw), label, order], check=True)


def keep_raw(raw, label, order="bgra"):
    keep = os.environ.get("KEGA_RUBY_KEEP")
    if not keep or not shutil.which("ffmpeg"):
        return
    Path(keep).mkdir(parents=True, exist_ok=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", order, "-s", "1280x720", "-i", str(raw), str(Path(keep) / f"{label}.png")], check=True)


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-ruby-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        mac_raw = None
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
            mac = work / "mac"
            mac.mkdir()
            done = subprocess.run([str(exe), str(mac) + os.sep], check=True, capture_output=True, text=True)
            if "no GPU" in done.stdout:
                print("inline_ruby: GPU が無いので Mac は飛ばした")
            else:
                mac_raw = mac / "ruby.raw"
                keep_raw(mac_raw, "mac")
                check_raw(mac_raw, "mac shot")
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_dir = work / "kega-ruby"
            win_dir.mkdir(parents=True, exist_ok=True)
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(win_dir / "ruby.exe"), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["ssh", host, "rmdir /s /q kega-ruby 2>nul & exit 0"], check=True)
            subprocess.run(["scp", "-q", "-r", str(win_dir), f"{host}:kega-ruby"], check=True)
            subprocess.run(["ssh", host, "kega-ruby\\ruby.exe kega-ruby\\"], check=True)
            win = work / "win"
            win.mkdir()
            subprocess.run(["scp", "-q", f"{host}:kega-ruby/ruby.raw", str(win / "ruby.raw")], check=True)
            subprocess.run(["ssh", host, "rmdir /s /q kega-ruby"], check=True)
            keep_raw(win / "ruby.raw", "windows")
            check_raw(win / "ruby.raw", "windows shot")
        if "--no-web" in sys.argv:
            return
        dist = work / "web"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist / "dist"), str(package)], check=True)
        for name in ["browser.html", "check.mjs"]:
            shutil.copy(HERE / name, dist)
        shutil.copy(ROOT / "engine/web/overlay.js", dist)
        shutil.copy(ROOT / "engine/web/panorama.js", dist)
        shutil.copy(ROOT / "engine/web/photo.js", dist)
        shutil.copy(ROOT / "engine/web/font-widths.js", dist)
        shutil.copy(ROOT / "engine/web/text-lines.js", dist)
        if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
            command = ["kugi", "exec", "--", "node", str(HERE / "browser.cjs"), str(dist)]
        else:
            command = ["node", str(HERE / "browser.cjs"), str(dist)]
        web = work / "web-shot"
        web.mkdir()
        command.append(str(web))
        probe = command[:command.index(str(HERE / "browser.cjs"))] + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"]
        if subprocess.run(probe, cwd=ROOT, capture_output=True).returncode != 0:
            print("inline_ruby: playwright-core が無い (kugi が無い) ので Web は飛ばした")
            return
        subprocess.run(command, timeout=180, check=True, cwd=ROOT)
        web_raw = web / "ruby.raw"
        if web_raw.exists():
            keep_raw(web_raw, "web", "rgba")
            if mac_raw and mac_raw.exists():
                subprocess.run(["node", str(HERE / "raw.mjs"), "cross", str(mac_raw), "bgra", str(web_raw), "rgba"], check=True)


if __name__ == "__main__":
    main()
