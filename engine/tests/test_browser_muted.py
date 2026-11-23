#!/usr/bin/env python3
"""Ensure automated browser tests and headless captures stay muted (Chrome --mute-audio + WebKit Web Audio guard)."""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TARGETS = sorted(
    [*(ROOT / "tools").glob("*.py"), *(ROOT / "tools").glob("*.cjs"), *(ROOT / "engine/tests").rglob("*.cjs")]
)


def main():
    bad = []
    for path in TARGETS:
        if path.resolve() == Path(__file__).resolve():
            continue
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines()
        for idx, line in enumerate(lines, 1):
            if "--headless=new" in line:
                window = "\n".join(lines[max(0, idx - 2):min(len(lines), idx + 6)])
                if "--mute-audio" not in window:
                    bad.append(f"{path.relative_to(ROOT)}:{idx}: --headless=new に --mute-audio が無い")
            if re.search(r"chromium\.launch\s*\(", line):
                window = "\n".join(lines[max(0, idx - 1):min(len(lines), idx + 4)])
                if "--mute-audio" not in window:
                    bad.append(f"{path.relative_to(ROOT)}:{idx}: chromium.launch に --mute-audio が無い")
    touch_run = (ROOT / "tools/touch_run.py").read_text(encoding="utf-8")
    if "?mute=1" not in touch_run or "__kegaMute" not in touch_run:
        bad.append("tools/touch_run.py: WebKit を含む自動操作テストの無音化 (?mute=1 / __kegaMute) が無い")
    audio_js = (ROOT / "engine/web/audio.js").read_text(encoding="utf-8")
    if "isForcedMute" not in audio_js:
        bad.append("engine/web/audio.js: 自動テスト用の強制ミュート (isForcedMute) が無い")
    if bad:
        for item in bad:
            print(item)
        sys.exit(1)
    print("test_browser_muted: all automated browser launches and Web Audio guards are muted")


if __name__ == "__main__":
    main()
