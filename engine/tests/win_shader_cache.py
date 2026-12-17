#!/usr/bin/env python3
"""Verify Windows DXBC shader cache hashing, blob validation, disk round-trip, and custom-shader DXBC fallback."""

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import shaders as shaders_tool
import win_shaders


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


def check_runtime_compile_flags():
    source = (ROOT / "engine/kizu/engine/win_gpu.kizu").read_text(encoding="utf-8")
    m = re.search(r"fn win_shader_make\([^)]*\) -> usize \{(.*?)\n\}\n", source, re.DOTALL)
    if not m:
        raise SystemExit("win_shader_make not found in win_gpu.kizu")
    body = m.group(1)
    if "let flags: u32 = 0;" not in body:
        raise SystemExit("win_shader_make must use D3DCOMPILE_OPTIMIZATION_LEVEL1 (flags = 0)")
    if "32768" in body:
        raise SystemExit("win_shader_make must not pass D3DCOMPILE_OPTIMIZATION_LEVEL3 (32768)")


def check_custom_shader_dxbc_preservation():
    base_fnv = win_shaders.fnv1a_64(win_shaders.extract_hlsl())
    want_expr = f"(cast<u64>({base_fnv >> 32}) << 32) | cast<u64>({base_fnv & 0xFFFFFFFF})"
    with tempfile.TemporaryDirectory(prefix="kega-shader-prep-") as tmp:
        work = Path(tmp).resolve()
        game = work / "game"
        (game / "src").mkdir(parents=True)
        (game / "shaders").mkdir(parents=True)
        (game / "kizu.toml").write_text(
            f'[package]\nname = "demo"\nversion = "0.1.0"\n[modules]\npaths = ["{ROOT / "engine/kizu"}"]\n',
            encoding="utf-8",
        )
        (game / "shaders/1.surface").write_text("rgb = rgb * 0.5;\n", encoding="utf-8")
        (game / "shaders/1.post").write_text("rgb = rgb * 0.8;\n", encoding="utf-8")
        out = work / "prepared"
        shaders_tool.prepare(game, out)
        gen = (out / "shader_modules/engine/win_gpu.kizu").read_text(encoding="utf-8")
        if want_expr not in gen:
            raise SystemExit("tools/shaders.py did not preserve win_dxbc_base_fnv()")
        if "fn win_has_game_surface() -> bool {\n    return true;\n}" not in gen:
            raise SystemExit("tools/shaders.py did not mark win_has_game_surface()")
        if "fn win_has_game_post() -> bool {\n    return true;\n}" not in gen:
            raise SystemExit("tools/shaders.py did not mark win_has_game_post()")


def main():
    check_runtime_compile_flags()
    check_custom_shader_dxbc_preservation()
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-win-shader-cache-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "win_shader_cache.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)
        cache_root = work / "cache_root"
        done = subprocess.run([str(exe), str(cache_root)], capture_output=True, text=True)
        if done.returncode != 0:
            raise SystemExit(f"win_shader_cache failed ({done.returncode}):\nstdout:\n{done.stdout}\nstderr:\n{done.stderr}")
        assert "win_shader_cache ok" in done.stdout, done.stdout
        cache_dir = cache_root / "kega/shader-cache"
        leftover_tmp = list(cache_dir.glob("*.tmp"))
        assert not leftover_tmp, f"leftover temp files: {leftover_tmp}"
        dxbc_files = list(cache_dir.glob("*.dxbc"))
        assert len(dxbc_files) == 1, f"expected 1 cached dxbc file, got {dxbc_files}"
        print("win_shader_cache: ok")


if __name__ == "__main__":
    main()
