"""Resolve headless Chromium binary and launch arguments without stealing macOS focus."""

import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
_cached_kugi_shell = None


def _parse_export(output, key):
    match = re.search(rf"^export {re.escape(key)}=(.+)$", output, re.M)
    if not match:
        return None
    parts = shlex.split(match.group(1).strip())
    return parts[0] if parts else None


def _kugi_shell():
    global _cached_kugi_shell
    if _cached_kugi_shell is not None:
        return _cached_kugi_shell or None
    kugi = shutil.which("kugi")
    manifest = ROOT / "kugi.toml"
    if not kugi or not manifest.is_file():
        _cached_kugi_shell = ""
        return None
    env_cmd = [kugi, "env", "--manifest", str(manifest)]
    done = subprocess.run(env_cmd, capture_output=True, text=True)
    path = _parse_export(done.stdout, "KEGA_CHROME_HEADLESS_SHELL") if done.returncode == 0 else None
    if path and Path(path).is_file():
        _cached_kugi_shell = path
        return path
    synced = subprocess.run([kugi, "sync", "--manifest", str(manifest)], capture_output=True, text=True)
    if synced.returncode == 0:
        again = subprocess.run(env_cmd, capture_output=True, text=True)
        path = _parse_export(again.stdout, "KEGA_CHROME_HEADLESS_SHELL") if again.returncode == 0 else None
        if path and Path(path).is_file():
            _cached_kugi_shell = path
            return path
    _cached_kugi_shell = ""
    return None


def chrome_binary():
    explicit = os.environ.get("CHROME")
    if explicit:
        return explicit
    shell = os.environ.get("KEGA_CHROME_HEADLESS_SHELL")
    if shell and Path(shell).is_file():
        return shell
    resolved = _kugi_shell()
    if resolved:
        return resolved
    return shutil.which("google-chrome") or shutil.which("chromium") or DEFAULT_CHROME


def headless_flag(binary):
    name = Path(binary).name.lower()
    if "headless-shell" in name or "headless_shell" in name:
        return "--headless"
    return "--headless=new"


def chrome_gl_flags():
    if sys.platform == "darwin":
        return ["--use-angle=metal", "--ignore-gpu-blocklist"]
    return ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def chrome_headless_args(binary, *extra):
    return [binary, headless_flag(binary), "--mute-audio", *extra]
