#!/usr/bin/env python3
import ast
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import shaders as shaders_tool


def check_hlsl_vectors():
    assert shaders_tool.hlsl_vectors("vec3(0.5).x") == "((float3)(0.5)).x"
    assert shaders_tool.hlsl_vectors("vec3(vec2(1.0).x)") == "((float3)(((float2)(1.0)).x))"
    assert shaders_tool.hlsl_vectors("vec3(a, b, c)") == "vec3(a, b, c)"
    assert shaders_tool.hlsl_vectors("vec3(f(a, b)).xy") == "((float3)(f(a, b))).xy"
    out = shaders_tool.dispatch({1: "rgb = vec3(0.5).xyz + vec3(1.0, 2.0, 3.0);"}, "post", "win")
    assert "((float3)(0.5)).xyz" in out
    assert "float3(1.0, 2.0, 3.0)" in out


def check_shaders_utf8():
    src = (ROOT / "tools/shaders.py").read_text(encoding="utf-8")
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr in ("read_text", "write_text"):
                kw_names = {kw.arg for kw in node.keywords}
                assert "encoding" in kw_names, f"missing encoding in {node.func.attr} at line {node.lineno}"


def check_win_shaders_and_video():
    ws = (ROOT / "tools/win_shaders.py").read_text(encoding="utf-8")
    assert '"scp"' not in ws
    assert "resolved" not in ws
    assert "rmdir /s /q" not in ws
    assert "echo " not in ws
    assert "tempfile.gettempdir()" in ws
    assert "shutil.rmtree" in ws
    vid = (ROOT / "tools/video.py").read_text(encoding="utf-8")
    tree = ast.parse(vid)
    found_rmtree_in_finally = False
    for node in ast.walk(tree):
        if isinstance(node, ast.Try):
            for stmt in node.finalbody:
                if "rmtree" in ast.dump(stmt):
                    found_rmtree_in_finally = True
    assert found_rmtree_in_finally, "shutil.rmtree(work) must be inside finally in tools/video.py"


def check_win_music_cap():
    wm = (ROOT / "engine/kizu/engine/win_music.kizu").read_text(encoding="utf-8")
    assert "pcm: [512]usize" in wm
    assert "math::min<i64>(count, 64)" in wm


def main():
    check_hlsl_vectors()
    check_shaders_utf8()
    check_win_shaders_and_video()
    check_win_music_cap()
    print("audit_medium: ok")


if __name__ == "__main__":
    main()
