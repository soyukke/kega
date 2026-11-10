# ゲームの直しが要る変更

ゲームが使う kega の版を上げる時に読む。engine・host・道具の変更のうち、**今のゲームをそのままでは通らなくする物** (名前や引数の変更、消した物、既定の動きの変更) だけを、新しい順に 1 行ずつ書く: 入れた commit の日付・何が変わったか・ゲームの直し方。足しただけの変更は書かない (commit の履歴で足りる)。

- 2026-11-11 作業を終える時に検査を流す hook と `tools/verify_changed.py` を消した。ゲームの `.claude/settings.json` にこの hook があれば消す (検査は区切りで手で流す)。
- 2026-11-11 ゲームは kega の外に置き、命令にフォルダを渡す (`./kega/kega verify .`)。engine を指す所 (`kizu.toml` の paths・テストの import・Roblox の project) は `kega/` を通す。
