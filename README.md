# <img src="docs/icon.svg" width="40" height="40" valign="middle" alt="kega"> kega

**[Kizu](https://github.com/kizu-lang/kizu) 言語で書かれた、AI ネイティブ・ヘッドレス決定論ファーストのゲームエンジン。**

動作確認やテストのたびにウィンドウを開いたりマウスフォーカスを奪ったりしません。
裏の CLI コマンドだけで、**0.1 秒台のオフスクリーン描画（`shot` / `shots`）**、**AI 向けステップ実行（`play`）**、**高速プレイ動画出力（`video`）**、**状態遷移網羅図（`states`）**、**Koto と TLA+ の仕様検証を含む自動テスト（`verify`）** まで完結します。

同じ入力列からは、どのターゲットでも同じ結果が再現されます。そのため、入力ログ 1 つでリプレイ・バグ再現・プレイ動画の撮り直し・AI による自律検証がすべて成り立ちます。

## なぜヘッドレス決定論ファーストか

AI エージェントと一緒にゲームを作るうえで最大のボトルネックは「画面を見たり動作確認したりするたびに GUI ウィンドウが開き、人間の操作を奪うこと」と「実行結果が毎回ぶれて検証できないこと」です。`kega` はゲーム開発のループ全体を CLI で完結できるように設計しています。

| コマンド | 何ができるか（すべてウィンドウ不要） |
| --- | --- |
| `./kega run <game> shot` / `shots` | Metal / D3D11 WARP によるオフスクリーン静止画を 0.1 秒台で一括レンダリング |
| `./kega play <game> <log> ...` | 時刻を止めたまま入力を 1 手ずつ送り、画面画像とテキストを取りながら AI が自律プレイ |
| `./kega video <game> <scene> <log> <out.mp4>` | 同じ入力列から決定的なプレイ動画（音声付き MP4）を高速ストリーミング出力 |
| `./kega states <game>` | ボットで状態空間を自動探索し、状態遷移図と各状態の画面キャプチャ一覧 HTML を生成 |
| `./kega verify --core <game>` | エンジンなしでコアを検査。新規ゲームの `tests/core/*_test.kizu` は Kizu が変更の影響を受けたテストと再利用できないテストだけを実行。末尾に `--full` で全件実行 |
| `./kega verify <game>` | フォーマット・禁止パターン・予算・差分テスト・レイアウト・タッチ操作・Koto・TLA+ モデル検査・MBT まで一括検証 |

## Showcase（Made with kega）

### ブラウザで公開中のゲーム（[play.soyukke.com](https://play.soyukke.com/)）

ダウンロード不要・ブラウザですぐ遊べる `kega` 製の Web ゲームです（PC / スマホ対応）。

| タイトル | 種別 | 概要 | プレイ |
| --- | --- | --- | --- |
| **VOID STRIP** | 3D | スワイプで街ごと空間を切除して敵を巻き込むアクション。街が圧縮されるほどスコア倍率が跳ね上がる | [遊ぶ](https://play.soyukke.com/void-strip/) |
| **バーガサウルスの楽園** | 3D | ごまバンズとポテトの恐竜になって 6 つの島をのんびりお散歩。レアポテトに首を交換したり、ドリンクのフタで大滑空したりできる | [遊ぶ](https://play.soyukke.com/burgersaurus-paradise/) |
| **積層! ディノダルマ!** | 3D | 恐竜のしっぽでビル街をだるま落とし。飛び散ったビルや車を腹に吸収して歪な怪獣に育つアクション | [遊ぶ](https://play.soyukke.com/stack-dino-daruma/) |
| **Capsulitas（体験版）** | 2D | 引いたアイテムをケースに詰めて効果をつなげ、稼いだコインで遊園地を建てるローグライク | [遊ぶ](https://play.soyukke.com/capsulitas-demo/) |
| **終電ローリング** | 2D | 酔っ払いの傘を転がって避け、水を飲ませて眠らせながら、終電までに駅へ向かう横スクロールアクション | [遊ぶ](https://play.soyukke.com/shuden-rolling/) |
| **ころがし日和** | 3D | 粘着ローラーで部屋を少しずつきれいにする、急がないお掃除ゲーム | [遊ぶ](https://play.soyukke.com/korogashi-biyori/) |

### Steam 配信中のタイトル（kega 移植版）

- **[Capsulitas](https://store.steampowered.com/app/4222380/)** — kega への移植完了・アップデート配信準備中（ブラウザ体験版は [play.soyukke.com/capsulitas-demo/](https://play.soyukke.com/capsulitas-demo/) で公開中）
- **[トロッコ問題は、問題じゃない。](https://store.steampowered.com/app/5321580/)** — kega への移植完了・アップデート配信準備中

## 対応ターゲット

ゲームロジック・UI・カメラ・演出・音の発火タイミングは Kizu で 1 回だけ書き、各プラットフォームは薄い host 層で描画・入力・再生を行います。

| ターゲット | 実装方式 | 状態 |
| --- | --- | --- |
| **Web** | Wasm (`wasm32-browser` + `wasm-opt -Oz`) + WebGL / Canvas (`engine/web`) | アクティブ運用中 |
| **macOS** | ネイティブバイナリ + AppKit / Metal / CoreText（外部ライブラリなし・`.app` 生成） | アクティブ運用中 |
| **Windows** | ネイティブバイナリ + Win32 / Direct3D 11 / GDI+（外部ライブラリなし・`.exe` と同名の `.pak` を生成） | アクティブ運用中 |
| **Roblox** | `kizu ir` → Luau 変換 (`tools/luau/kizu2luau.py`) + Luau host (`engine/roblox`) | 設計上対応（※最近は実機・Studio での動作確認をしていないため未確認） |

## 同梱のサンプルゲーム

| ゲーム | 種類 | 中身 |
| --- | --- | --- |
| ハロー怪我 (`games/hello`) | 2D・最小見本 / テンプレート | 駒を病院まで歩かせる最小構成（怪我が無いと入れてもらえない）。`./kega new` の元テンプレート |
| 倍々ころころ (`games/tilt`) | 3D 見本 | ボードを傾けてボールを転がし、倍率の穴に入れて増やす 3D ゲーム。増えるほどボードが広がり穴が増える（上限 20,000 球） |

## クイックスタート

### 必要なもの

- **[Kizu](https://github.com/kizu-lang/kizu) v0.48.0**（`kugi sync` で固定版を導入し、`./kega check` で確認できます。手動導入なら `KIZU=<kizu のパス> ./kega ...`）
- kugi（Koto のソースを固定し、初回の仕様検査で Kizu から自動ビルドします。高速検査では Koto と Python、通常検査では利用可能な TLC も使います）
- **Python 3**
- **Node.js**（テスト・Web 検証を回す場合）

操作はすべてルートの `./kega` コマンドで行います（`./kega` 自体も Kizu で書かれており、初回に自動でビルドされます）。

```sh
# 開発サーバで Web 版を開く
./kega serve hello   # http://localhost:8767
./kega serve tilt    # http://localhost:8768

# ウィンドウを開かずに CLI でロジック実行・静止画・動画・状態図・全検証
./kega run hello RRDD
./kega run tilt shot build/tilt.png '42,7,0;48,6,0;54,8,0' 120
./kega states tilt
./kega video hello 1 RRDD build/hello.mp4
./kega verify hello
./kega verify tilt
```

新しいゲームを作る場合:

```sh
./kega new my-game      # games/hello を複製して games/my-game を作成
./kega serve my-game
./kega verify my-game
```

`./kega` だけを実行すると全コマンド一覧が表示されます。外のリポジトリにゲームを置き、`kega` を git submodule として固定して使うこともできます（`./kega/kega new .` で作り、`./kega/kega verify .` で確かめます）。詳しくは [docs/guide.md](docs/guide.md) を参照してください。

## アーキテクチャ

ECS やシーンツリーは使わず、ゲーム状態を 1 つの `struct` にまとめ、固定 tick の決定的な関数で進めます。

```kizu
fn update(world: &var World, input: &Input) -> void { ... }  // 固定 tick・決定的
fn draw(world: &World, out: &var Frame) -> void { ... }      // 描画・音コマンドを返すだけ
```

```text
games/<name>/src        ゲームのロジック・UI・binding (Kizu)
games/<name>/kega.json  そのゲーム固有の設定（テスト一覧・ポートなど）
engine/kizu             ゲーム非依存のエンジン本体（入力・3D/2D 描画命令・Mac/Win host）
engine/web              Web host (Wasm + WebGL / Canvas)
engine/roblox           Roblox host (Luau)
engine/cli              ./kega CLI 本体 (Kizu)
engine/rules            verify が適用する共通ルール定義
tools/                  検証・Koto・TLA+・状態遷移図・動画出力などの補助ツール
```

## OSS としてのスタンス

`kega` は**作者自身のゲーム制作ワークフローに完全最適化するために育てているエンジン**です。

- 保守負債を抱えないため、必要に応じて**破壊的変更を躊躇なく行います**。後方互換の維持や汎用サポートは目的にしていません。
- `kega` を自分のゲーム制作に使いたい場合は、**リポジトリを clone（または fork）し、ご自身のワークフローや好みに合わせて自由に改造しながら使うこと**を強くおすすめします。
- 素のまま使ってみて「ここがちょっと不便」「こういう環境で引っかかった」といった気づきがあれば、**GitHub Discussions** に投稿していただければ今後の設計や改善の参考にします（すべての要望への対応や個別サポートはお約束できませんが、目を通します）。

## ドキュメント

- [docs/guide.md](docs/guide.md) — ゲームの作り方・各 API の使い方
- [docs/adr/](docs/adr/) — 設計上の決定とその理由
- [docs/changes.md](docs/changes.md) — 既存ゲームの修正が必要な変更履歴
- [AGENTS.md](AGENTS.md) — AI エージェント向けの開発ルール・仕様まとめ

## ライセンス

[MIT License](LICENSE)
