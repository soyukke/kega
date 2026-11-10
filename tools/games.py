"""ゲームの指し方: games/ の下の名前か、kega の外に置いたゲームのフォルダ (/ を含む文字)。

道具は引数を named に通して名前にする (フォルダならその場所を覚える)。場所は game_dir、メッセージに出す場所は shown、コマンドの例に書く指し方は given、ファイルの場所は place。
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTSIDE = {}


def named(given):
    if "/" not in given:
        return given
    path = Path(given).resolve()
    OUTSIDE[path.name] = path
    return path.name


def game_dir(game):
    return OUTSIDE.get(game, ROOT / "games" / game)


def given(game):
    return str(OUTSIDE[game]) if game in OUTSIDE else game


def shown(game):
    return str(OUTSIDE[game]) if game in OUTSIDE else f"games/{game}"


def place(path):
    return str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)
