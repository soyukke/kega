#!/usr/bin/env python3
import ast
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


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
    check_shaders_utf8()
    check_win_shaders_and_video()
    check_win_music_cap()
    print("audit_medium: ok")


if __name__ == "__main__":
    main()
