#!/usr/bin/env python3
"""?dev オーバーレイ・シーク決定性・操作引き継ぎ・ブックマーク保存・ホットリロード復帰を実ブラウザで検証する。"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def main():
    if not os.environ.get("PLAYWRIGHT_CORE") and shutil.which("kugi"):
        command = ["kugi", "exec", "--", "node"]
    else:
        command = ["node"]
    if subprocess.run(command + ["-e", "require(process.env.PLAYWRIGHT_CORE || 'playwright-core')"], cwd=ROOT, capture_output=True).returncode != 0:
        print("dev web: playwright-core が無いので飛ばした")
        return

    with tempfile.TemporaryDirectory(prefix="kega-dev-web-") as tmp:
        copy = Path(tmp).resolve() / "hello"
        shutil.copytree(
            ROOT / "games/hello",
            copy,
            ignore=shutil.ignore_patterns("dist", "engine", "bookmarks"),
        )
        # kizu.toml の paths は相対パスのため、テンポラリコピー配下へ engine/kizu を symlink する。
        os.symlink((ROOT / "engine/kizu").resolve(), copy / "engine_kizu")
        toml_path = copy / "kizu.toml"
        toml_text = toml_path.read_text(encoding="utf-8")
        toml_text = toml_text.replace("../../engine/kizu", "engine_kizu")
        toml_path.write_text(toml_text, encoding="utf-8")

        subprocess.run([str(ROOT / "kega"), "_verify-build", str(copy), "web-fast"], cwd=ROOT, check=True)
        subprocess.run(command + [str(HERE / "web.cjs"), str(copy), str(ROOT)], cwd=ROOT, timeout=300, check=True)


if __name__ == "__main__":
    main()
