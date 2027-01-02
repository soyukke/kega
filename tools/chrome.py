"""Resolve headless Chromium binary and launch arguments without stealing macOS focus."""

import contextlib
import hashlib
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SHADER_CACHE_DIRS = (
    "Default/GPUCache",
    "Default/DawnGraphiteCache",
    "Default/DawnWebGPUCache",
    "GrShaderCache",
    "GraphiteDawnCache",
    "ShaderCache",
)
_cached_kugi_shell = None


def kega_cache_dir():
    home = os.environ.get("HOME", "")
    if sys.platform == "darwin" and home:
        mac = Path(home) / "Library" / "Caches"
        if mac.is_dir():
            return mac / "kega"
    xdg = os.environ.get("XDG_CACHE_HOME", "")
    if xdg:
        return Path(xdg) / "kega"
    if home:
        return Path(home) / ".cache" / "kega"
    return Path(tempfile.gettempdir()) / f"kega-{os.getuid()}"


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


def _shader_cache_root(binary=None):
    target = binary or chrome_binary()
    try:
        resolved = os.path.realpath(target)
        st = os.stat(resolved)
        sig = f"{resolved}\0{st.st_size}\0{int(st.st_mtime)}\0{os.uname().release}"
    except OSError:
        sig = f"{target}\0{sys.platform}"
    key = hashlib.sha256(sig.encode("utf-8")).hexdigest()[:16]
    return kega_cache_dir() / "chrome-gpu-cache" / key


def _dir_bytes(path):
    if not path.is_dir():
        return 0
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            try:
                total += os.stat(os.path.join(root, name)).st_size
            except OSError:
                pass
    return total


def _shader_bytes(profile):
    base = Path(profile)
    return sum(_dir_bytes(base / rel) for rel in SHADER_CACHE_DIRS)


def _copy_tree(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if sys.platform == "darwin":
        done = subprocess.run(["cp", "-cR", str(src), str(dst)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if done.returncode == 0:
            return
        shutil.rmtree(dst, ignore_errors=True)
    shutil.copytree(src, dst, dirs_exist_ok=True)


def seed_shader_cache(profile, binary=None):
    if sys.platform != "darwin":
        return False
    try:
        current = _shader_cache_root(binary) / "current"
        if not current.is_dir():
            return False
        base = Path(profile)
        copied = False
        for rel in SHADER_CACHE_DIRS:
            src = current / rel
            if src.is_dir():
                _copy_tree(src, base / rel)
                copied = True
        return copied
    except OSError:
        return False


def save_shader_cache(profile, binary=None):
    if sys.platform != "darwin":
        return False
    try:
        base = Path(profile)
        new_size = _shader_bytes(base)
        if new_size <= 0:
            return False
        root = _shader_cache_root(binary)
        root.mkdir(parents=True, exist_ok=True)
        current = root / "current"
        old_size = _shader_bytes(current) if current.is_dir() else 0
        if current.is_dir() and new_size <= old_size + 4096:
            return False
        snap = root / f"snap-{os.getpid()}-{int(time.time() * 1000)}"
        snap.mkdir(parents=True, exist_ok=True)
        copied = False
        for rel in SHADER_CACHE_DIRS:
            src = base / rel
            if src.is_dir() and _dir_bytes(src) > 0:
                _copy_tree(src, snap / rel)
                copied = True
        if not copied:
            shutil.rmtree(snap, ignore_errors=True)
            return False
        tmp_link = root / f".current-{os.getpid()}-{threading.get_ident()}"
        try:
            tmp_link.unlink(missing_ok=True)
            os.symlink(snap.name, tmp_link)
            os.replace(tmp_link, current)
        finally:
            tmp_link.unlink(missing_ok=True)
        keep = {snap.name}
        try:
            keep.add(os.readlink(current))
        except OSError:
            pass
        now = time.time()
        snaps = sorted((p for p in root.iterdir() if p.is_dir() and p.name.startswith("snap-")),
                       key=lambda p: p.stat().st_mtime, reverse=True)
        for old in snaps[2:]:
            if old.name not in keep and now - old.stat().st_mtime > 60:
                shutil.rmtree(old, ignore_errors=True)
        return True
    except OSError:
        return False


@contextlib.contextmanager
def chrome_profile(use_gpu=True, binary=None):
    profile = Path(tempfile.mkdtemp(prefix="kega-chrome-"))
    try:
        if use_gpu:
            seed_shader_cache(profile, binary=binary)
        yield profile
    finally:
        shutil.rmtree(profile, ignore_errors=True)
