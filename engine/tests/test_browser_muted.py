#!/usr/bin/env python3
"""Ensure automated browser launches stay muted and use chrome-headless-shell without stealing focus."""

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import chrome as chrome_tool  # noqa: E402

PY_TARGETS = sorted((ROOT / "tools").glob("*.py"))
CJS_TARGETS = sorted([*(ROOT / "tools").glob("*.cjs"), *(ROOT / "engine/tests").rglob("*.cjs")])


def check_python_tools(bad):
    allowed_chrome_ref = {ROOT / "tools/chrome.py", ROOT / "tools/verify_cache.py"}
    for path in PY_TARGETS:
        text = path.read_text(encoding="utf-8")
        if path in allowed_chrome_ref:
            continue
        for idx, line in enumerate(text.splitlines(), 1):
            if "Google Chrome.app" in line:
                bad.append(f"{path.relative_to(ROOT)}:{idx}: Google Chrome.app を直書きせず tools/chrome.py を使う")
            if "--headless=new" in line:
                bad.append(f"{path.relative_to(ROOT)}:{idx}: --headless=new を直書きせず tools/chrome.py の chrome_headless_args を使う")


def check_cjs_scripts(bad):
    helper = ROOT / "tools/browser.cjs"
    for path in CJS_TARGETS:
        if path == helper:
            continue
        text = path.read_text(encoding="utf-8")
        for idx, line in enumerate(text.splitlines(), 1):
            if re.search(r"chromium\.launch\s*\(", line):
                bad.append(f"{path.relative_to(ROOT)}:{idx}: chromium.launch を直呼びせず tools/browser.cjs の launchChromium を使う")
            if re.search(r'channel\s*:\s*["\']chrome["\']', line):
                bad.append(f"{path.relative_to(ROOT)}:{idx}: channel: \"chrome\" を直指定せず tools/browser.cjs の launchChromium を使う")


def check_helpers(bad):
    with tempfile.TemporaryDirectory() as tmp:
        fake_shell = Path(tmp) / "chrome-headless-shell"
        fake_shell.write_text("#!/bin/sh\n", encoding="utf-8")
        old_chrome = os.environ.get("CHROME")
        old_shell = os.environ.get("KEGA_CHROME_HEADLESS_SHELL")
        try:
            os.environ.pop("CHROME", None)
            os.environ["KEGA_CHROME_HEADLESS_SHELL"] = str(fake_shell)
            resolved = chrome_tool.chrome_binary()
            if resolved != str(fake_shell):
                bad.append(f"tools/chrome.py: KEGA_CHROME_HEADLESS_SHELL が優先されない ({resolved})")
            args = chrome_tool.chrome_headless_args(resolved, "--window-size=1280,720")
            if args[:3] != [str(fake_shell), "--headless", "--mute-audio"]:
                bad.append(f"tools/chrome.py: chrome-headless-shell の引数が不正 ({args})")
            fallback_args = chrome_tool.chrome_headless_args(chrome_tool.DEFAULT_CHROME)
            if fallback_args[:3] != [chrome_tool.DEFAULT_CHROME, "--headless=new", "--mute-audio"]:
                bad.append(f"tools/chrome.py: fallback Chrome の引数が不正 ({fallback_args})")
        finally:
            if old_chrome is None:
                os.environ.pop("CHROME", None)
            else:
                os.environ["CHROME"] = old_chrome
            if old_shell is None:
                os.environ.pop("KEGA_CHROME_HEADLESS_SHELL", None)
            else:
                os.environ["KEGA_CHROME_HEADLESS_SHELL"] = old_shell

        env = {k: v for k, v in os.environ.items() if k != "CHROME"}
        env["KEGA_CHROME_HEADLESS_SHELL"] = str(fake_shell)
        probe = subprocess.run(
            [
                "node",
                "-e",
                f'const {{ chromiumLaunchOptions }} = require({json.dumps(str(ROOT / "tools/browser.cjs"))});'
                'console.log(JSON.stringify(chromiumLaunchOptions({ channel: "chrome", args: ["--use-angle=swiftshader"] })));',
            ],
            capture_output=True,
            text=True,
            env=env,
        )
        if probe.returncode != 0:
            bad.append(f"tools/browser.cjs: 検証失敗: {probe.stderr.strip()}")
        else:
            opts = json.loads(probe.stdout)
            if opts.get("executablePath") != str(fake_shell):
                bad.append(f"tools/browser.cjs: KEGA_CHROME_HEADLESS_SHELL が優先されない ({opts})")
            if "channel" in opts:
                bad.append(f"tools/browser.cjs: channel が残っている ({opts})")
            if "--mute-audio" not in opts.get("args", []):
                bad.append(f"tools/browser.cjs: --mute-audio が付与されない ({opts})")
            if opts.get("headless") is not True:
                bad.append(f"tools/browser.cjs: headless が true でない ({opts})")

        if sys.platform == "darwin":
            cache_home = Path(tmp) / "xdg-cache"
            cache_home.mkdir()
            old_home = os.environ.get("HOME")
            old_xdg = os.environ.get("XDG_CACHE_HOME")
            try:
                os.environ["HOME"] = str(tmp)
                os.environ["XDG_CACHE_HOME"] = str(cache_home)
                py_root = chrome_tool._shader_cache_root(str(fake_shell))
                node_env = {**os.environ, "HOME": str(tmp), "XDG_CACHE_HOME": str(cache_home)}
                key_probe = subprocess.run(
                    [
                        "node",
                        "-e",
                        f'const m = require({json.dumps(str(ROOT / "tools/browser.cjs"))});'
                        f'console.log(m._shaderCacheRoot({json.dumps(str(fake_shell))}));',
                    ],
                    capture_output=True,
                    text=True,
                    env=node_env,
                )
                if key_probe.returncode != 0 or key_probe.stdout.strip() != str(py_root):
                    bad.append(f"chrome.py と browser.cjs のシェーダキャッシュ鍵が不一致: py={py_root} node={key_probe.stdout.strip()} {key_probe.stderr.strip()}")
                with chrome_tool.chrome_profile(use_gpu=True, binary=str(fake_shell)) as prof1:
                    (prof1 / "Default/GPUCache").mkdir(parents=True)
                    (prof1 / "Default/GPUCache/data_0").write_bytes(b"shader-bytes" * 1024)
                    (prof1 / "Default/Cache").mkdir(parents=True)
                    (prof1 / "Default/Cache/http_entry").write_bytes(b"http-cache")
                    if not chrome_tool.save_shader_cache(prof1, binary=str(fake_shell)):
                        bad.append("tools/chrome.py: save_shader_cache が初回保存に失敗")
                with chrome_tool.chrome_profile(use_gpu=True, binary=str(fake_shell)) as prof2:
                    if not (prof2 / "Default/GPUCache/data_0").is_file():
                        bad.append("tools/chrome.py: seed_shader_cache が GPUCache を引き継がない")
                    if (prof2 / "Default/Cache").exists():
                        bad.append("tools/chrome.py: seed_shader_cache が HTTP Cache まで引き継いだ")
            finally:
                if old_home is None:
                    os.environ.pop("HOME", None)
                else:
                    os.environ["HOME"] = old_home
                if old_xdg is None:
                    os.environ.pop("XDG_CACHE_HOME", None)
                else:
                    os.environ["XDG_CACHE_HOME"] = old_xdg


def main():
    bad = []
    check_python_tools(bad)
    check_cjs_scripts(bad)
    check_helpers(bad)

    kugi_toml = (ROOT / "kugi.toml").read_text(encoding="utf-8")
    if "[assets.chrome_headless_shell]" not in kugi_toml or "KEGA_CHROME_HEADLESS_SHELL" not in kugi_toml:
        bad.append("kugi.toml: chrome_headless_shell と KEGA_CHROME_HEADLESS_SHELL の固定が無い")

    touch_run = (ROOT / "tools/touch_run.py").read_text(encoding="utf-8")
    if "?mute=1" not in touch_run or "__kegaMute" not in touch_run:
        bad.append("tools/touch_run.py: WebKit を含む自動操作テストの無音化 (?mute=1 / __kegaMute) が無い")
    if "&mute=1" not in (ROOT / "tools/video.py").read_text(encoding="utf-8"):
        bad.append("tools/video.py: 録画 URL に mute=1 が無い")
    if '"--disable-gpu"' not in (ROOT / "tools/text_card.py").read_text(encoding="utf-8"):
        bad.append("tools/text_card.py: Canvas 2D のみの描画で --disable-gpu が無い")

    if bad:
        for item in bad:
            print(item)
        sys.exit(1)
    print("test_browser_muted: all automated browser launches are muted and use chrome-headless-shell")


if __name__ == "__main__":
    main()
