# ゲームにシェーダーを足す

ゲームの `kizu.toml` と同じ階層に `shaders/` を作り、効果ごとにファイルを置く。番号は 1〜9999 の整数で、先頭の 0 は付けない。材質の `.material`・`.surface` と画面の `.post` は別々に採番する。`./kega` がファイル名から登録し、同じ式を Metal、Direct3D 11、WebGL 2 に組み込む。ゲームの外からは従来どおり `./kega build <ゲーム> web`、ゲームのルートでは `./kega/kega build . web` で作る。

通常の 3D の描画設定を使う。Web で hello を雛形にした場合は、まず `web/main.js` の `scene: false` を外す。既存の Web 専用 `config.materials` と `material_custom` の番号はこの登録に使わない。Roblox ではこの拡張を描画しない。

## 照明の前に材質を変える

`shaders/3.material` に書き、`add_mesh` の直後に `set_mesh_shader(var frame.scene, 3, params)` を呼ぶ。照明の前に `baseColor` (線形 RGB)、`normalDir` (ワールド空間)、`roughness`、`metallic`、`materialAO` (間接光に掛ける係数) を更新できる。同じ番号の `.surface` があれば照明後に続けて実行する。どちらか一方だけでも使える。`Look` の `reflect_image` (風景写真の映り込み) は、ここで決めた粗さと金属らしさで映る。

```glsl
baseColor *= mix(vec3(0.2), vec3(1.0), smoothstep(0.3, 0.7, meshUV.y));
roughness = 0.7;
```

両方で `meshUV` (vec2) は GLB の TEXCOORD_0。基本色のテクスチャに別の UV や KHR_texture_transform を指定しても変わらない。頂点色または別の基本色 UV がある模型だけ KMSH v4 に焼く。コードで作った形では頂点データの 6、7 番目 (色・粗さの係数) が届く。

## 時間と半径で発光色を変える

[虹彩の見本](../engine/tests/shaders/shaders/1.surface) を短くした例。回転軸が Y のメッシュ用に、ゲームの `shaders/1.surface` に書く。

```glsl
float r = length(localPos.xz);
float phase = p.x + 7.0 * r;
vec3 hue = 0.55 + 0.45 * cos(vec3(phase, phase + 2.1, phase + 4.2));
float ring = exp(-80.0 * abs(r - 0.82));
rgb = rgb * 0.15 + hue * ring * p.y;
```

ゲームの描画関数で `add_mesh` の直後に渡す。秒数はゲームが tick から決める。絵を止めたときは色も止まる。

```kizu
let seconds = cast<f64>(tick) / 60.0;
let ok = engine::set_mesh_shader(var frame.scene, 1, [4]f64{ seconds, 1.35, 0.0, 0.0 });
```

通常のライティングを受けるメッシュの各部分に適用される。`rgb` は照明と発光を計算した線形 RGB。1 を超える値も書ける。霞、トーンマップ、にじみは後でかかる。`localPos` は配置前のメッシュ座標、`worldPos` は配置後の座標、`normalDir` は面の法線、`viewDir` は面からカメラに向かう単位ベクトル。後者の二つはワールド空間。形の `add_shape`、非照明材質、透過専用の処理は対象外。

## 面の奥の絵と深さを読む

水・氷・陽炎のように奥が透ける面は、[shaders/2.surface](../engine/tests/shaders/shaders/2.surface) のように奥を読んで書く。

```glsl
vec3 here = screenAt(worldPos);
float deep = max(behindDepthAt(here.xy) - here.z, 0.0);
vec3 through = behindAt(here.xy + normalDir.xz * p.x) * exp(-p.y * deep * vec3(0.9, 0.35, 0.2));
rgb = mix(through, rgb, p.z);
```

| 使える値 | 意味 |
| --- | --- |
| `behindAt(q)` | 画面の位置 q (`uv` と同じ、左上が (0,0)) にある、この種の面を除いた絵。霞を除いた線形 RGB |
| `behindDepthAt(q)` | 同じ場所の不透明面の視線方向の距離 (m)。背景は遠クリップ面 |
| `screenAt(v)` | ワールドの点 v の画面の位置 (xy) と視線方向の距離 (z)。z が 0 以下なら後ろにある |

この 3 つのどれかを使う材質のメッシュは、ほかの不透明な物の後に `set_mesh_shader` を呼んだ順で描く。影を落とさず、`depthAt`・遮蔽の暗がり・`behindAt` にも入らない (同じ種類の面どうしは透けて見えない)。`screenAt` で反射の向きへ点を進め、`behindDepthAt` と比べれば画面の中の映り込みも書ける。使わないゲームの絵と描画の回数は変わらない。`post_style_compatibility()` では色の持ち方が違うので使わない。

## 深度の霞を入れ、次のパスで色をずらす

[shaders/1.post](../engine/tests/shaders/shaders/1.post) に背景ほど濃くなる霞を書く。

```glsl
float haze = smoothstep(p.x, p.y, depth);
vec3 tint = mix(vec3(0.045, 0.08, 0.17), vec3(0.28, 0.62, 0.78), uv.y);
rgb = mix(rgb, tint, haze * p.z);
```

[shaders/2.post](../engine/tests/shaders/shaders/2.post) は直前の絵の別の場所から赤と青を読む。簡略版を示す。

```glsl
vec2 delta = (uv - 0.5) * p.x;
rgb.r = colorAt(uv + delta).r;
rgb.b = colorAt(uv - delta).b;
```

```kizu
let fog = [4]f64{ 5.0, 9.0, 0.84, 0.0 };
let shift = [4]f64{ 0.012, 2.5, 0.0, 0.0 };
let applied = engine::add_pre_lens_pass(var frame.scene, 1, fog);
engine::set_film_lens(var frame.scene, engine::film_lens(4.7));
let shifted = engine::add_post_pass(var frame.scene, 2, shift);
```

描画順は **3D の仕上げ → pre_lens → 既存の光学処理 → post → 2D の文字やボタン**。各グループ内は呼んだ順で、同じ番号を何度でも使える。光学処理が無ければ二つのグループは直接つながる。両方を `add_post_pass` にすると、呼ぶ順番を替えるだけで結果を比べられる。

| 画面パスで使える値 | 意味 |
| --- | --- |
| `rgb`、`colorAt(q)` | 直前の表示用 RGB。q は vec2 で、舞台の端に寄せて線形補間する。各段の出力は 0〜1 |
| `uv`、`pixel` | 左上が (0,0)、右下が (1,1)。`dFdy` も下が正。1 画素ぶんの幅と高さが pixel |
| `depth`、`depthAt(q)` | 不透明面の視線方向の距離 (m)。背景は遠クリップ面 |
| `normalDir` | 深度の右と下の差から復元する視点空間の法線。右・上・手前が正。輪郭では隣の面を拾う。法線マップの細部は含まない |
| `motion` | 現在位置から前姿勢の位置への UV 差。右と下が正。指定のない面ではゼロ |

深度・法線・移動量は元の 3D の位置で読む。先に画像を歪めるときは、深度を使う処理を先に済ませるか、`depthAt` に同じ変換をかけた位置を渡す。

## 物体だけの動きを読む

`add_mesh` の直後に `engine::set_mesh_previous(var frame.scene, oldX, oldY, oldZ, oldBasis, oldScale)` を呼ぶ。引数の単位と行列の並びは `add_mesh` と同じ。今のカメラで前姿勢の同じ点を投影するので、物体の平行移動、回転、拡縮が画素ごとに反映される。前のモーフ重み、揺れ、カメラ自体の移動は含まない。カメラのブラーには [set_camera_blur](code-notes.md#カメラの移動で流す) を使う。最初のフレームやカット直後は前姿勢を省く。

たとえば `shaders/5.post` を作り、前姿勢へ寄せた色を混ぜる。ゲーム側で 5 番のパスを追加し、`p.x` に露光の割合を渡す。

```glsl
vec2 offsetUv = motion * p.x;
rgb = (rgb + colorAt(uv + offsetUv * 0.5) + colorAt(uv + offsetUv)) / 3.0;
```

## 書ける式とエラーの調べ方

- 一つのファイルに、材質の値か `rgb` を更新する関数本体を GLSL の書き方で書く ([使える関数を全部呼ぶ見本](../engine/tests/shaders/shaders/5.post))。どれかの環境で通らない関数・型・名前は、どの環境のビルドでも、行と代わりの書き方を出して止まる。変数の名前は予約語でもよい (GPU のエラーには頭に `own` が付いて出る)。小数は `1.0` のように書く。
- `p` は各呼び出しの 4 成分。±2,000,000 に収め、0.001 刻みでゼロに向けて丸める。完全な GLSL の変換器ではないので、実際に配る環境でコンパイルと絵を確かめる。
- 毎フレーム設定する。画面パスは前後合わせて 8 回、材質は 1024 メッシュ、前姿勢は 256 メッシュまで。同じメッシュに再指定すると最後の指定が残る。未登録番号、対象メッシュなし、上限超過では関数が `false` を返し、`scene.shaders_lost` が増える。
- 0 での割り算、負の数の `sqrt`・`pow`、長さ 0 のベクトルの `normalize` は NaN になる。`max(x, 0.0001)` などで避ける。`.surface`・`.material` が出した NaN と負は、にじみの入口で 0 に、大きすぎる値は上限に直すので、周りの画素へは広がらない。壊れた画素そのものの色は環境ごとに違う。
- 型と引数の数の誤り (`float x = 1;` など) は GPU プログラムのコンパイル時に出る。デスクトップの標準出力やブラウザのコンソールで `shaders/番号.種類` と行番号を探す。作品のコードとして信頼できるファイルだけを同梱する。

## 見本を試す

`./kega serve engine/tests/shaders` で見本を起動し、A〜P キーで切り替える。URL に `?at=4` を付けてもよい。

| キー | 絵 |
| --- | --- |
| A、B、C | 拡張なし、虹彩、時刻を変えた虹彩 |
| D、E、F | 霞、霞の後に色補正、逆順 |
| G、H | 移動量、復元した法線 |
| I、J、K、L | E の再描画、解除、前姿勢なし、FilmLens を挟んだ合成 |
| M、N | 奥をそのまま写す面 (見えない)、奥を曲げて色を付けた面 |
| O | 頂点の UV を照明前と照明後の両方で読む |
| P | 使える関数の全部と、予約語の変数名 |

[ゲーム側のコード](../engine/tests/shaders/src/main.kizu) と [各シェーダー](../engine/tests/shaders/shaders/) を変更してから、ビルドし直す。検査方法とコストは [描画パスの実装](code-notes.md#ゲームのシェーダー) にまとめた。
