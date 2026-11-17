# kega

[kizu](https://github.com/kizu-lang/kizu) で書く、ミニゲーム用の小さなエンジンです。
ゲームを kizu で 1 回書けば、**Web と Roblox の両方で同じに動きます**。

同じ入力からは、どちらのターゲットでも必ず同じ結果になります。
そのため、プレイの入力ログ 1 つでリプレイ・動画の撮り直し・バグの再現ができます。

## 同梱のゲーム

| ゲーム | 種類 | 中身 |
| --- | --- | --- |
| ハロー怪我 (`games/hello`) | 最小の見本・テンプレート | 駒を病院まで歩かせるだけ。ただし怪我が無いと入れてもらえない。新しいゲームはこれを写して始める |
| 倍々ころころ (`games/tilt`) | 3D の見本 | ボードを傾けてボールを転がし、×10・×3・×2・×0 などの穴に入れてボールを増やす。増えるほどボードが広がって穴も増える (上限 20,000 球) |

## 動かす

用意するもの:

- kizu v0.6.0 ([release](https://github.com/kizu-lang/kizu/releases/tag/v0.6.0) から macOS arm64 / Linux / Windows 版を取れます)
- Python 3
- Node.js (テストを回す場合)

操作はすべて `./kega` コマンドで行います (kega 自身も kizu で書いてあり、初回に自動でビルドされます)。
kizu が PATH に無ければ、`KIZU=<kizu の場所> ./kega ...` で渡します。

```sh
./kega serve hello   # ハロー怪我を http://localhost:8767 で開く
./kega serve tilt    # 倍々ころころを http://localhost:8768 で開く
```

Roblox で動かすには、[Rojo](https://rojo.space) で place を作り、Roblox Studio で開いて Play します。

```sh
./kega build hello roblox   # build/hello.rbxlx ができる
```

ブラウザも Studio も開かずに、ロジックだけを回すこともできます。

```sh
./kega run hello RRDD                      # この入力で歩かせた結果
./kega video hello 1 RRDD build/hello.mp4  # 同じ入力からプレイ動画を作る
./kega test hello                          # native・Web・Roblox (Luau) で結果が一致するか
```

`./kega` だけを打つと、コマンドの一覧が出ます。

## 新しいゲームを作る

```sh
./kega new my-game      # games/hello を写して games/my-game を作る
./kega serve my-game    # Web 版を開く
./kega test my-game     # native・Web・Roblox (Luau) で同じに動くか
```

手順と、どのファイルに何を書くかは [docs/guide.md](docs/guide.md) にあります。

ゲームは kega の外にも置けます。ゲームの git の中に kega を submodule で置き、コマンドにフォルダを渡します (`./kega/kega verify .`)。kega のバージョンはゲームの commit に残ります。

## しくみ

```
games/<名前>/src        ゲームの中身 (kizu)。状態と入力から、1 フレームの描画・音を返すだけ
games/<名前>/kega.json  そのゲームだけの設定 (テストの一覧など)
engine/kizu             ゲームに依存しない kizu のコード (入力・描画の形・カメラ)
engine/web              Web の host (wasm + three.js / canvas)
engine/roblox           Roblox の host (Luau)。ゲームは kizu から Luau に変換して載せる
engine/cli              kega コマンド (kizu)
```

host は入力を渡して、返ってきた描画をそのまま写すだけです。ゲームのルールも画面の文字もボタンも、すべて kizu の側にあります。

## もっと知る

- `docs/adr/`: 設計上の決定とその理由
- `AGENTS.md`: AI エージェント向けの開発ルール
