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
        hlsl, spec = win_shaders.game_hlsl_and_spec(game)
        gen_hlsl = shaders_tool.extract_win_hlsl(gen)
        if hlsl != gen_hlsl:
            raise SystemExit("win_shaders.game_hlsl_and_spec() diverged from shaders.prepare() HLSL")
        if spec != win_shaders.GAME_SURFACE_SHADERS + win_shaders.GAME_POST_SHADERS:
            raise SystemExit(f"unexpected game shader spec: {spec}")
        fake_blobs = [b"DXBC" + bytes(32) for _ in spec]
        archive = win_shaders.build_archive(hlsl, fake_blobs, shaders=spec)
        win_shaders.verify_archive_bytes(archive, source_bytes=hlsl, shaders=spec)
        win_shaders.verify_archive_structure(archive)
        try:
            win_shaders.verify_archive_bytes(archive, source_bytes=hlsl + b" ", shaders=spec)
        except win_shaders.ShaderError:
            pass
        else:
            raise SystemExit("verify_archive_bytes accepted mismatched game HLSL")
    win_gpu_src = (ROOT / "engine/kizu/engine/win_gpu.kizu").read_text(encoding="utf-8")
    if 'win_asset("shaders", "win_game_sm50", ".dxbc")' not in win_gpu_src:
        raise SystemExit("win_gpu.kizu must load shaders/win_game_sm50.dxbc for custom game shaders")
    if "win_dxbc_lookup(gpu.game_dxbc_data, gpu.game_dxbc_size, name, stage, variant)" not in win_gpu_src:
        raise SystemExit("win_gpu.kizu must look up custom shaders in game_dxbc_data before D3DCompile")


def check_loop_materials():
    with tempfile.TemporaryDirectory(prefix="kega-material-") as tmp:
        work = Path(tmp).resolve()
        game = work / "demo"
        shaders = game / "shaders"
        shaders.mkdir(parents=True)
        modules = os.path.relpath(ROOT / "engine/kizu", game)
        (game / "kizu.toml").write_text(f'[modules]\npaths = ["{modules}"]\n', encoding="utf-8")
        (shaders / "1.material").write_text(
            "float kegaMaterialMatched = 0.0;\n"
            "for (int sampleIndex = 0; sampleIndex < 12; sampleIndex++) {\n"
            "    kegaMaterialMatched += sin(meshUV.x + float(sampleIndex) * p.x);\n"
            "}\n"
            "roughness = clamp(kegaMaterialMatched * 0.04 + 0.5, 0.1, 0.9);\n",
            encoding="utf-8",
        )
        (shaders / "2.material").write_text(
            "float kegaMaterialMatched_ = meshUV.y;\nmetallic = clamp(kegaMaterialMatched_, 0.0, 1.0);\n",
            encoding="utf-8",
        )
        out = work / "prepared"
        shaders_tool.prepare(game, out)
        hlsl, spec = win_shaders.game_hlsl_and_spec(game)
        assert spec == win_shaders.GAME_SURFACE_SHADERS
        assert hlsl == win_shaders.extract_hlsl(out / "shader_modules/engine/win_gpu.kizu")
        material = hlsl.decode().split("bool game_material(", 1)[1].split("float3 game_surface(", 1)[0]
        flag = re.search(r"\bbool (\w+) = false;", material)
        assert flag and flag[1] not in ("kegaMaterialMatched", "kegaMaterialMatched_"), material
        assert material.count("return ") == 1 and f"return {flag[1]};" in material, material
        assert material.count(f"{flag[1]} = true;") == 2, material
        assert 'if (shaderId == 1) {\n#line 1 "shaders/1.material"' in material
        assert 'else if (shaderId == 2) {\n#line 1 "shaders/2.material"' in material
        if "--windows" in sys.argv:
            blobs = win_shaders._compile_blobs(hlsl, spec, warnings_as_errors=True)
            assert len(blobs) == len(spec) and all(blob.startswith(b"DXBC") for blob in blobs)


def main():
    check_runtime_compile_flags()
    check_custom_shader_dxbc_preservation()
    check_loop_materials()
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
