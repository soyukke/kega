# kega

kizu で書く決定的なミニゲーム用エンジン (公開リポジトリ soyukke/kega)。
1 回書いたゲームロジックを Web・Mac・Windows・Roblox で同じ結果になるよう動かす。同梱の見本は 2D 最小・テンプレート元の games/hello と 3D 見本の games/tilt の 2 本のみ。

## 最初に読む場所 (docs を見ずに調べる)

API の一覧や使い方はここに並べない。必要な情報は次のコードと見本から直接読む。

| 知りたいこと | 見る場所 |
| --- | --- |
| 全コマンドと引数 | ./kega (実体は engine/cli/src/main.kizu の usage) |
| エンジン API (型・関数・定数) | engine/kizu/engine/*.kizu (input・frame・scene・overlay・look・sound・notes・mesh・water・assets・menu・languages 等) |
| 2D / テンプレート / 3D の見本 | games/hello・engine/template・games/tilt |
| 検査ルールと各種 JSON の形式 | engine/rules/*.json・tools/verify.py 先頭・tools/tla.py 先頭 |
| Web host の start 設定 | engine/web/host.js の config 説明 |
| 破壊的変更・残りタスク・設計判断 | docs/changes.md・docs/tasks.md・docs/adr/ |

## 開発の運用

### main と worktree

- ルートフォルダは常に main を出したままにし、未 commit の変更を置かない (外部ゲームや別作業がここを参照する)。
- kega を変える時は worktree を切る。1 つの worktree には 1 つの話題だけを入れ、未 commit のまま何日も放置しない。

```sh
git worktree add ../kega-<話題> -b <話題> main
```

- 作業後に ./kega verify hello と ./kega verify tilt (触った機能を使う外部ゲームがあれば ./kega verify <ゲームのフォルダ> も) を通して commit する。
- ルートフォルダで git merge --no-ff <話題> し、git worktree remove ../kega-<話題> と git branch -d <話題> で片付ける。

### ゲームの配置と submodule の役割分担

- kega 内に置くゲームは games/hello と games/tilt だけ。外部ゲームは別リポジトリに kega を submodule (kega/) で置き ./kega/kega new . で作る (kizu.toml・tests・roblox のパスと .gitignore・AGENTS.md も自動生成)。以降の操作は ./kega/kega <コマンド> . を使う (引数に / または . / .. を含むと外部扱い)。
- ゲームを作るセッション (ゲームのフォルダ) は中の kega/ を直に編集せず issue を立てる。kega を作るセッション (kega のルート) が issue だけを見て汎用機能として実装する。ゲームの事情を engine に混ぜない。
- kega に足りない機能・不具合が出た時の手順 (1・3・5 はゲーム側、2・4 は kega 側):
  1. gh issue create -R soyukke/kega (.github/ISSUE_TEMPLATE/request.md に沿って中立な例で書く)。
  2. kega 本体の worktree で実装する。既存ゲームの修正が要る変更は docs/changes.md に 1 行足し、./kega verify hello と ./kega verify tilt を通して commit する。
  3. main に入れる前にゲーム側で試す。この間は rules の kega-pin だけ「main に無い版」で落ちるのが正常。この版のままゲームを commit しない。

     ```sh
     git -C kega fetch <kega worktree のパス> <話題> && git -C kega checkout --detach FETCH_HEAD
     ./kega/kega verify .
     ```

  4. kega 本体で git merge --no-ff <話題> → git push origin main → worktree とブランチを削除し、issue を閉じる。
  5. ゲーム側で main に固定し直し、./kega/kega verify . を全部通して git add kega とゲーム変更を commit する。

     ```sh
     git -C kega fetch origin && git -C kega checkout --detach origin/main
     ./kega/kega verify .
     ```

- 既存ゲームの kega を上げる時は上の手順 5 と同様に origin/main へ合わせ、前の版からの docs/changes.md を読んで ./kega/kega verify . を通してから commit する。落ちたらゲームを直すか issue にして git submodule update で元に戻す。
- ルール kega-pin (tools/pin_check.py) が、submodule の kega に未 commit の変更が無いことと origin/main に入っていることを自動検査する。

### 公開リポジトリと非公開情報

- kega は公開リポジトリ。issue・PR・コード・docs・commit メッセージに非公開のゲーム名・ローカルの絶対パス・個人名を書かず、中立な例に置き換える。
- ルール leak-check (tools/leak_check.py) が管理ファイル・未追跡ファイル・全 commit メッセージを検査する。
- 非公開のノウハウ (../game-knowhow。手元では docs/knowhow/ に symlink、git 管理外) の中身を公開側へ書かない。

## ビルドと検査のループ

- kizu のバージョンは engine/cli/src/main.kizu の kizu_version (現在 v0.48.0) と kugi.toml に固定する。kugi sync で導入し ./kega check で確かめる。手元の kizu を試す時は KIZU=<パス> ./kega ... を使う。
- kizu の native build を直接並列実行すると一時 dir と cache が競合して落ちる (kizu-lang/kizu#2132)。必ず ./kega (内部で tools/kizu を経由) を使う。
- GitHub Actions や自動 git hook は置かない。ローカルでの ./kega verify を唯一の必須ゲートにする。

| 場面 | コマンド | 内容 |
| --- | --- | --- |
| コア層だけ反復 | ./kega verify --core <ゲーム> | engine 非リンクで src/core/ 境界ルールと tests/core/ の kizu test を実行 (--full で全件) |
| 全体反復 | ./kega verify --fast <ゲーム> | wasm-opt や重い全数検査を省き、ビルド・高速ルール・コア・Koto・test・replays・assets を実行 |
| commit / merge 前 (必須) | ./kega verify <ゲーム> | 実ブラウザ無しの全検査 (ルール・コア・native/wasm/Luau 差分テスト・予算・素材・レイアウト・状態・固定リプレイ・Koto/TLA+・MBT・バランス)。kega 本体は hello と tilt の両方を通す |
| Web リリース前 | ./kega verify --web <ゲーム> | 通常検査に加え Chrome と Playwright WebKit のタッチ操作・初回読み込み予算・ブラウザ必須ルールを実行 (Safari も試す時は KEGA_WEBKIT=1) |
| Roblox host 検査 | ./kega lint <ゲーム> | luau-lsp と engine/roblox/tests を実行 (LUAU_LSP=<dir>) |
| ウィンドウ無しの画面確認 | ./kega run <ゲーム> shot <出力.png> <入力列> <tick> | オフスクリーン描画 (KEGA_LANG=ja|en。入力列はゲーム固有の記号で src の read_log / input_* が正)。対話確認は ./kega play <ゲーム> <記録> ... |

- リプレイの追加・更新は python3 tools/verify.py record / update-replays、コード由来のステートマシン更新は python3 tools/tla.py code <ゲーム> <headless> update、ランダム入力失敗の縮約は python3 tools/shrink.py を使う。
- 整備の残課題は docs/tasks.md を開始前に確認し、進めたら同じ commit で更新する。

## 最優先の価値: 再現性

同じ状態と同じ入力列からは、どのターゲットでも同じ結果が出る。これを壊す変更はしない。プロモ動画の撮り直し、入力ログ 1 本でのバグ再現・二分探索、パラメータ違いの比較、headless でのバランス検証と AI 自律プレイはすべてこれに依存する。

- 固定 tick の決定的な更新関数で進める。I/O・現在時刻・グローバル乱数は使わず、乱数は状態内の std::rand::Rng、時間は tick 数で数える。
- 非決定的な host イベント (event_now・event_music 等。headless・?record・?at・?verify では届かない) は表示や演出だけに使い、ゲームの計算や入力ログに混ぜない。
- 最初から headless 実行・状態 snapshot (std::json / clone)・共通形式の入力ログを用意する。

## アーキテクチャとターゲット

- 状態 struct + 2 層分離: ECS やシーンツリーは使わず、ゲーム状態を 1 つの struct に持つ。新規ゲーム (./kega new <名前>) は games/hello に engine/template/ を重ねた 2 層分離で生成する。純粋な状態遷移 (State + Command → Effects) を src/core/、単体テストを tests/core/*_test.kizu、入力変換と描画・音声出力を薄い層として src/game/ に置く。src/core/ の境界は core-no-* ルールが機械的に強制する。
- host はゲーム非依存: 境界はデータだけ (host → event、ロジック → 1 フレームの Frame 出力)。ピクセル単位の描画 API は Roblox に写せないため作らない。engine の 3D は汎用プリミティブと汎用材質に留め、特定ゲーム固有の部品はゲーム側 host (web/main.js・roblox/src) へ置く。
- 1 ゲーム = 1 kizu package。ゲーム非依存の engine/kizu/engine/ は kizu.toml の [modules] paths に足して <ゲーム>::engine として使う。Vec2・Rect・AABB・入力状態などは engine に置き、kizu std には入れない。
- ゲームごとの設定 (port・luau_roots・tests・targets・stack_mb) は kega.json に書く。targets に roblox が無ければ Luau 変換と .luau テストを飛ばす。

| ターゲット | 構成・出力 | 備考 |
| --- | --- | --- |
| Web | kizu wasm32-browser (--opt + wasm-opt -Oz) + engine/web | 基準ターゲット。?verify#<面>:<入力列> で 2 回描画の決定性を確認できる |
| Mac | kizu native + AppKit / Metal / CoreText (外部ライブラリ無し) | build/<ゲーム>.app を生成 (macOS 13〜、ad-hoc 署名) |
| Windows | kizu native (x86_64-w64-windows-gnu、llvm-mingw) + Win32 / D3D11 / GDI+ (外部ライブラリ無し) | build/<ゲーム>-win/<ゲーム>.exe + .pak (GUI) と build/<ゲーム>-win-cli.exe (CLI) を生成。効果音は .wav のみ、BGM は .wav / bgm_*.mp3 |
| Roblox | kizu ir → Luau (tools/luau/kizu2luau.py) + engine/roblox | Web と同じ結果・見た目を揃える。build/<ゲーム>.rbxlx を生成 |

## ロジックが使ってよい範囲

Luau へ変換し全ターゲットで結果を一致させるため、ゲームロジック (src/core/・src/game/) は次を守る。

- raw pointer・extern・unsafe・allocator・std::fs / net / process / thread / coro / io / time を使わない (Luau には線形メモリが無い)。
- host との境界 (extern "browser" 等) はターゲットごとの binding 層 (src/browser/・src/desktop/) に閉じる。binding 層は unsafe を使ってよいが Luau 変換の対象にしない。
- 整数は 2^53 未満で使い、wrap 前提の i64 演算をしない (Luau の数値は f64 のみ)。
- 乱数は std::rand、数学関数は std::math を使う (bit 単位で一致する)。
- Luau 変換の制約: kizu ir は native の main から届く関数しか出さないため、Luau から呼ぶ関数は headless のサブコマンドから到達させ kega.json の luau_roots に書く (new_app・app_event・app_frame・文言と音の表は自動追加)。制御フローや型変換の詳細は tools/luau/kizu2luau.py 先頭を見る。

## よくある罠

- Wasm の shadow stack 上限: 大きな App や Frame は値で返さず init_app・reset_frame でその場初期化し、browser.kizu は heap_zeroed・heap_box・mem::leak で借りて渡す (見本: games/hello/src/browser/browser.kizu。wasm_stack_kb 予算が検査)。
- 入力イベント: event_key の修飾キーは engine::key_has_*、削除は engine::key_backspace() と engine::key_delete() の両方を受ける (Mac の delete キーは key_backspace で届く)。event_pointer_down は右・中ボタンも届くため pointer_pressed 等で分ける (game-key-*・game-pointer-main が検査)。
- アセット配置: パスは直書きせず web/{fonts,audio,images,models,texts,licenses} に置き Assets 等で渡す (言語別画像は images/ja・en。.png の隣の .webp は Web だけが読む。Windows 効果音は .wav のみ)。
- engine の ID 定義: note_*・event_*・feature_* の番号は engine/kizu/engine/ids.kizu だけに書く (ids-unique が重複と Web・Roblox の食い違いを検査)。
- テンプレートの元は games/hello: ./kega new は games/hello に engine/template/ を重ねて作る (変更時は ./kega verify hello の core-separation-test で確認)。

## 説明・ルール・コメントの方針

- ミスを見つけたら直すだけで終わらせず、engine/rules/<id>.json・games/<ゲーム>/rules/<id>.json・verify.json の予算へ落とす (書式は tools/verify.py 先頭)。
- 仕様や使い方は docs に足さず、名前・型・見本・ルール・エラー文で伝える (コードから読めない外部制約だけ残す)。
- docs 制限 (docs-no-growth): AGENTS.md は 16 KB 以下。README.md・AGENTS.md・docs/changes.md・docs/tasks.md・docs/adr/ を除く *.md は main より増やせず新規追加も禁止 (足すなら同量削る)。
- コメントは SAFETY:・WHY: の 1 行だけ (先頭行の GENERATED: と gitleaks:allow は例外。comments-* が検査)。

## ADR

docs/adr/<topic>.md に現在有効な決定だけを残す (番号なし、1 topic 1 ファイル)。

- 追加・変更・削除する前に必ずユーザーに確認する。
- 書く対象: 戻すコストが大きい決定 / コードから読めない外部制約や実測根拠 / 放っておくと再提案される不採用案。コードや AGENTS.md で分かること、1 ゲーム内で閉じる判断、すぐ変えられる判断は ADR にしない。
- 書くのは「決定」と「理由」だけ (必要時のみ「選ばなかった案」を 1 行)。決定が変わったら最新の内容で上書きし、不要なら削除する (経緯は git 履歴に残す)。

## kizu 本体 (tiny-safe) との関係

- 必要な機能はまず kega で作って形を固めてから kizu 本体へ還流する (変換や実装に進めない情報不足だけ最小限を先に入れる)。Luau 専用機能は kizu std に入れない。
- kizu のバグは kega で回避せず、見つけたらすぐ kizu 本体で直す。
- kega が使う kizu は release 版に固定する。更新が必要な時は本体で修正・release 後に、kizu_version (engine/cli/src/main.kizu)・README.md・kugi.toml / kugi.lock を 1 commit で上げ全検査を通す (release 待ち中は手元で KIZU= を使ってよいが、版を上げる前に commit しない)。
- 本体の issue・PR・commit には kega のゲーム内容を書かず、中立な例に置き換える。
