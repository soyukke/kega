# ゲームの直しが要る変更

ゲームが使う kega の版を上げる時に読む。engine・host・道具の変更のうち、**今のゲームをそのままでは通らなくする物** (名前や引数の変更、消した物、既定の動きの変更) だけを、新しい順に 1 行ずつ書く: 入れた commit の日付・何が変わったか・ゲームの直し方。足しただけの変更は書かない (commit の履歴で足りる)。

- 2026-11-11 光と空 (`Look`) は kizu の 1 か所に書き、Web も wasm から受け取る。`start` の `look` は消した (渡すと止まる)。ゲームは `src/game` に `pub fn look() -> engine::Look` (`default_look()` から替える項目だけ入れる) を置き、browser の binding に `export "browser" fn look() -> void { let look = game::look(); engine::emit_look(&look); }` を足し、desktop の binding の `mac_use_look`・`win_use_look` (shot は `*_shot_meshes`) にも同じ `game::look()` を渡す。JS の `look` の項目は `Look` の `sun_color`・`sun_power`・`ambient_sky`・`ambient_ground`・`ambient`・`sky_*`・`cloud_*`・`fog_color`・`exposure`・`shadow_size`・`shadow_far`・`lift` などへ移す (色は 0xRRGGBB の数、`finish: null` は既定の値、`occlusion: null` は `occlusion = 0.0`)。`Look { ... }` を全部の項目で組み立てているゲームは `default_look()` から始める。
- 2026-11-11 作業を終える時に検査を流す hook と `tools/verify_changed.py` を消した。ゲームの `.claude/settings.json` にこの hook があれば消す (検査は区切りで手で流す)。
- 2026-11-11 ゲームは kega の外に置き、命令にフォルダを渡す (`./kega/kega verify .`)。engine を指す所 (`kizu.toml` の paths・テストの import・Roblox の project) は `kega/` を通す。
