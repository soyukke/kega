#!/usr/bin/env python3
"""Verify event_key / event_key_up from the Mac and Windows hosts: the key numbers, the modifier bits (1 Shift, 2 Alt,
4 Ctrl, 8 Meta), key_delete and the Mac's Cmd+Q. No window opens.

Mac: real NSEvents made from detached CGEvents go through key_pressed and key_released of mac_window.kizu. The characters
come from the keyboard layout in use, so the cases keep to keys that US and JIS keyboards share.
Windows: win_key_pressed of win_window.kizu runs on a stand-in for the Win32 keyboard calls (fake_win32.kizu).
--windows also cross-builds the probe with llvm-mingw and runs the same cases on the real keyboard calls of the Windows
machine over ssh (KEGA_WIN_HOST, default mywin)."""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SHIFT, ALT, CTRL, META = 1, 2, 4, 8
KEY, KEY_UP = 1, 11
DELETE = 127
MAC_FLAGS = {SHIFT: 1 << 17, ALT: 1 << 19, CTRL: 1 << 18, META: 1 << 20}

MAC = [
    ("Z", 6, 0, 90),
    ("Shift+Z", 6, SHIFT, 90),
    ("Ctrl+Z", 6, CTRL, 90),
    ("Cmd+Z", 6, META, 90),
    ("Cmd+Shift+Z", 6, META | SHIFT, 90),
    ("Ctrl+Opt+Cmd+Shift+Z", 6, SHIFT | ALT | CTRL | META, 90),
    ("Ctrl+1", 18, CTRL, 49),
    ("Cmd+1", 18, META, 49),
    ("Cmd+.", 47, META, 46),
    ("Ctrl+.", 47, CTRL, 46),
    ("Ctrl+/", 44, CTRL, 47),
    ("Cmd+/", 44, META, 47),
    ("Ctrl+-", 27, CTRL, 45),
    ("Cmd+-", 27, META, 45),
    ("Ctrl+Shift+1", 18, CTRL | SHIFT, 33),
    ("Cmd+Shift+1", 18, META | SHIFT, 33),
    ("Opt+Enter", 36, ALT, 13),
    ("Cmd+Enter", 36, META, 13),
    (".", 47, 0, 46),
    ("Backspace", 51, 0, 8),
    ("Delete", 117, 0, DELETE),
    ("Shift+Delete", 117, SHIFT, DELETE),
    ("Cmd+Delete", 117, META, DELETE),
    ("Q", 12, 0, 81),
    ("Ctrl+Q", 12, CTRL, 81),
]

WIN = [
    ("Z", 90, 0x2C, 0, 90),
    ("Shift+Z", 90, 0x2C, SHIFT, 90),
    ("Ctrl+Z", 90, 0x2C, CTRL, 90),
    ("Ctrl+Shift+Z", 90, 0x2C, CTRL | SHIFT, 90),
    ("Ctrl+Alt+Z", 90, 0x2C, CTRL | ALT, 90),
    ("Win+Z", 90, 0x2C, META, 90),
    ("Ctrl+1", 49, 0x02, CTRL, 49),
    ("Ctrl+Shift+1", 49, 0x02, CTRL | SHIFT, 33),
    (".", 190, 0x34, 0, 46),
    ("Ctrl+.", 190, 0x34, CTRL, 46),
    ("Ctrl+/", 191, 0x35, CTRL, 47),
    ("Ctrl+[", 219, 0x1A, CTRL, 91),
    ("keypad .", 110, 0x53, 0, 46),
    ("Alt+Enter", 13, 0x1C, ALT, 13),
    ("Ctrl+Enter", 13, 0x1C, CTRL, 13),
    ("Backspace", 8, 0x0E, 0, 8),
    ("Ctrl+Backspace", 8, 0x0E, CTRL, 8),
    ("Delete", 46, 0x153, 0, DELETE),
    ("Shift+Delete", 46, 0x153, SHIFT, DELETE),
    ("Ctrl+Delete", 46, 0x153, CTRL, DELETE),
    ("Shift alone", 16, 0x2A, SHIFT, 16),
    ("Ctrl alone", 17, 0x1D, CTRL, 0),
]


ALT_GR = ("AltGr symbol (@ on a German keyboard) is still typed", (81, 0x10, CTRL | ALT, 0), [(KEY, 64, CTRL | ALT)], 0)


def mac_flags(mods):
    return sum(flag for bit, flag in MAC_FLAGS.items() if mods & bit)


def mac_cases():
    cases = [(name, (code, mac_flags(mods), 0), [(KEY, key, mods), (KEY_UP, key, 0)], 0) for name, code, mods, key in MAC]
    cases.append(("Cmd+Q", (12, mac_flags(META), 0), [(KEY_UP, 81, 0)], 1))
    cases.append(("Cmd+Z repeat", (6, mac_flags(META), 1), [(KEY_UP, 90, 0)], 0))
    return cases


def win_cases():
    cases = [(name, (vk, scan, mods, 0), [(KEY, key, mods)] if key else [], 0) for name, vk, scan, mods, key in WIN]
    cases.append(("Ctrl+Z repeat", (90, 0x2C, CTRL, 1), [], 0))
    return cases


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    return str(ROOT / "tools/kizu")


def table(name, cases, width):
    rows = ", ".join(f"[{width}]i64{{ {', '.join(str(v) for v in case[1])} }}" for case in cases)
    return (
        f"pub fn {name}_count() -> i64 {{\n    return {len(cases)};\n}}\n"
        f"pub fn {name}(k: i64) -> [{width}]i64 {{\n    let all = [{len(cases)}][{width}]i64{{ {rows} }};\n    return all[k];\n}}\n"
    )


def package(work, fake):
    src = work / "package/src"
    shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
    shutil.copy(HERE / "main.kizu", src / "main.kizu")
    shutil.copy(HERE / "probe.kizu", src / "engine/zz_keys_probe.kizu")
    (src / "cases").mkdir()
    (src / "cases/cases.kizu").write_text(table("mac", mac_cases(), 3) + table("win", win_cases() + [ALT_GR] * fake, 4))
    if fake:
        shutil.copy(HERE / "fake_win32.kizu", src / "cases/fake_win32.kizu")
        for name in ("win_window.kizu", "zz_keys_probe.kizu"):
            part = src / "engine" / name
            part.write_text(part.read_text().replace('@link_library("user32")\n', ""))
    (work / "package/kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
    return work / "package"


def check(output, groups):
    values = iter(int(line) for line in output.split())
    bad = []
    if (got := next(values)) != DELETE:
        bad.append(f"key_delete() = {got}, want {DELETE}")
    for mods in range(16):
        want = mods + (16 if mods & (CTRL | META) else 0)
        if (got := next(values)) != want:
            bad.append(f"key_has_* of {mods} = {got:05b}, want {want:05b}")
    for label, cases in groups:
        for name, _, want, quits in cases:
            got = [tuple(next(values) for _ in range(3)) for _ in range(next(values))]
            quit_now = next(values)
            if got != want or quit_now != quits:
                bad.append(f"{label} {name}: got {got} quit {quit_now}, want {want} quit {quits}")
    if bad:
        raise SystemExit("keys:\n" + "\n".join(bad))
    for label, cases in groups:
        print(f"keys {label}: {len(cases)} keys ok")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-keys-") as tmp:
        work = Path(tmp).resolve()
        if sys.platform == "darwin":
            exe = work / "probe"
            subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(package(work / "mac", True))], check=True)
            out = subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout
            check(out, [("mac", mac_cases()), ("windows (stand-in)", win_cases() + [ALT_GR])])
        if "--windows" in sys.argv:
            mingw = os.environ.get("LLVM_MINGW") or next((str(p) for root in (ROOT / "build/toolchain", Path.home() / ".local/opt") for p in sorted(root.glob("llvm-mingw-*")) if p.is_dir()), "")
            env = {**os.environ, "PATH": f"{mingw}/bin:{os.environ['PATH']}"} if mingw else os.environ
            exe = work / "keys.exe"
            subprocess.run([kizu, "build", "--target", "native", "--triple", "x86_64-w64-windows-gnu", "-o", str(exe), str(package(work / "win", False))], check=True, env=env)
            host = os.environ.get("KEGA_WIN_HOST", "mywin")
            subprocess.run(["scp", "-q", str(exe), f"{host}:kega-keys.exe"], check=True)
            out = subprocess.run(["ssh", host, "kega-keys.exe & del kega-keys.exe"], check=True, capture_output=True, text=True).stdout
            check(out, [("windows", win_cases())])


if __name__ == "__main__":
    main()
