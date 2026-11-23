#!/usr/bin/env python3
"""set_break_middle: the Mac (and, with --windows, the Windows) build of main.kizu prints each text broken by the
shared kizu code, measure_text and the width of the widest drawn line, and the text_width and text_break events its
host sends. web.mjs loads the same package as wasm, breaks the emitted overlay with engine/web/overlay.js, sends the
widths with engine/web/font-widths.js and must print the same lines. KEGA_WIN_HOST picks the Windows machine (mywin)."""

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


def same(label, got, want):
    if got == want:
        return
    for k, (a, b) in enumerate(zip(got, want)):
        if a != b:
            sys.exit(f"middle_break: {label} の {k + 1} 行目が違う:\n  {a}\n  {b}")
    sys.exit(f"middle_break: {label} の行の数が違う ({len(got)} と {len(want)})")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-middle-break-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        shutil.copytree(ROOT / "engine/kizu/engine", package / "src/engine")
        shutil.copy(HERE / "main.kizu", package / "src/main.kizu")
        (package / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        exe = work / "probe"
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package)], check=True)
        native = subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout.splitlines()
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for p in sorted((ROOT / "build/toolchain").glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            win_exe = work / "middle-break.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(win_exe), str(package)], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(win_exe), f"{host}:middle-break.exe"], check=True)
            windows = subprocess.run(["ssh", host, "middle-break.exe"], check=True, capture_output=True).stdout.decode().replace("\r\n", "\n").splitlines()
            subprocess.run(["ssh", host, "del middle-break.exe"], check=True)
            same("Windows と Mac", windows, native)
            print("middle_break: Windows は Mac と同じ")
        dist = work / "dist"
        subprocess.run([kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "-o", str(dist), str(package)], check=True)
        web = subprocess.run(["node", str(HERE / "web.mjs"), str(dist)], check=True, capture_output=True, text=True).stdout.splitlines()
        same("Web と Mac", web, native)
        if os.environ.get("KEGA_MIDDLE_BREAK_SHOW"):
            print("\n".join(native))
        print(f"middle_break: Mac と Web で {sum(1 for line in native if not line.startswith(('event', 'width')))} 個の文が同じ所で分かれ、measure_text も同じ")


if __name__ == "__main__":
    main()
