"""ゲームの指し方: games/ の下の名前か、kega の外に置いたゲームのフォルダ (/ を含む文字)。

道具は引数を named に通して名前にする (フォルダなら kizu.toml のパッケージ名にして、その場所を覚える)。場所は game_dir、メッセージに出す場所は shown、コマンドの例に書く指し方は given、ファイルの場所は place。
"""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTSIDE = {}


def package_of(folder):
    section = ""
    try:
        lines = (Path(folder) / "kizu.toml").read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in lines:
        text = line.strip()
        if text.startswith("["):
            section = text
        found = re.match(r'name\s*=\s*"([^"]+)"', text)
        if found and section == "[package]":
            return found.group(1)
    return None


def named(given):
    if "/" not in given:
        return given
    path = Path(given).resolve()
    name = package_of(path) or path.name
    OUTSIDE[name] = path
    return name


def game_dir(game):
    return OUTSIDE.get(game, ROOT / "games" / game)


def given(game):
    return str(OUTSIDE[game]) if game in OUTSIDE else game


def shown(game):
    return str(OUTSIDE[game]) if game in OUTSIDE else f"games/{game}"


def place(path):
    return str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)
