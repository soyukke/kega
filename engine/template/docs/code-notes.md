# コードの覚え書き

状態遷移コア層 (`src/core/`) とビジュアル・入出力層 (`src/game/`) の 2 層分離構成。

## core/state.kizu

- `engine`・`unsafe`・`allocator`・I/O に一切依存しない純粋な状態遷移コア層。
- `State` にボード上の状態、`Command` に抽象化された操作、`Effects` に 1 手で起きた演出・音声・クリアの合図をまとめる。
- `step(var state, command) -> Effects` で状態を決定的に更新し、副作用は返り値の `Effects` として表す。
- `replay`・`fingerprint`・`state_problem` でヘッドレス検証とリプレイ再現を支える。

## game/app.kizu

- 入力イベント (`event_key`・`event_pad_down`・`event_button`) を `core::Command` へ変換し、`core::step` が返した `core::Effects` を音声 (`engine::play`)・振動 (`engine::rumble`)・保存 (`note_save`)・演出タイマーへ反映する薄いプレゼンテーション層。

## game/draw.kizu

- `app.state` (`core::State`) と演出タイマーを読み取り、`engine::Overlay` に描画コマンドを積む。

## tests/core/state_test.kizu

- `engine` をリンクせずに `src/core/` だけを単体コンパイル・実行して検証するヘッドレス状態遷移テスト (`./kega verify --core <ゲーム>`)。
