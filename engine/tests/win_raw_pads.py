#!/usr/bin/env python3
"""Windows Raw Input の WM_INPUT バッファリングと Switch Pro 0x30 / Switch 2 Pro 0x05 レポート解析を検証する。"""

import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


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
    wrapper = ROOT / "tools/kizu"
    if wrapper.is_file():
        return str(wrapper)
    return "kizu"


def check_wnd_proc_order():
    source = (ROOT / "engine/kizu/engine/win_window.kizu").read_text(encoding="utf-8")
    proc_match = re.search(
        r'export "c" fn win_wnd_proc\([^\n]*\n(.*?)\n\}\n',
        source,
        re.DOTALL,
    )
    if not proc_match:
        raise SystemExit("win_wnd_proc not found in win_window.kizu")
    proc_body = proc_match.group(1)
    wm_input_match = re.search(
        r"if msg == 255 \{(.*?)\n        \}",
        proc_body,
        re.DOTALL,
    )
    if not wm_input_match:
        raise SystemExit("WM_INPUT (msg == 255) branch not found in win_wnd_proc")
    block = wm_input_match.group(1)
    capture_pos = block.find("win_raw_input_capture(")
    def_pos = block.find("DefWindowProcW(")
    if capture_pos < 0 or def_pos < 0 or capture_pos > def_pos:
        raise SystemExit(
            "WM_INPUT must call win_raw_input_capture before DefWindowProcW inside win_wnd_proc"
        )
    if "win_raw_pads_input(" in source:
        raise SystemExit("win_window.kizu must not call GetRawInputData after WndProc returns")


def main():
    check_wnd_proc_order()
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-win-raw-pads-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "win_raw_pads.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        done = subprocess.run([str(exe)], capture_output=True, text=True)
        if done.returncode != 0:
            raise SystemExit(f"win_raw_pads failed ({done.returncode}):\nstdout:\n{done.stdout}\nstderr:\n{done.stderr}")
        assert "win_raw_pads ok" in done.stdout, done.stdout
        print("win_raw_pads: ok")


if __name__ == "__main__":
    main()
