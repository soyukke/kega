# 新しいゲームを作る

最小のゲーム ハロー怪我 (`games/hello`。駒を病院まで歩かせる。怪我が無いと入れてもらえない) を土台にした 2 層分離テンプレート (`src/core/` と `src/game/`) から作り始めます。

タイトル画面 (はじめる・設定・終了)・設定 (言語・全画面・BGM・効果音)・遊んでいる時の Esc の一時停止・終了の確認も最初から入っています (`src/game/screens.kizu`。engine の `menu.kizu` を使う)。項目を足すには `open_title`・`open_settings` に項目を足し、`screens_act`・`changed` で受けます。BGM と効果音の大きさは保存の場所 1・2 に残します。

```sh
./kega new my-game             # 2 層分離テンプレートを games/my-game に生成し、名前を置き換える
./kega verify --core my-game   # engine をリンクせず src/core/ と tests/core/state_test.kizu だけ高速検証する
./kega serve my-game           # Web 版を開く (ポートは games/my-game/kega.json の port)
```

外のゲームは、ゲームの git に kega を submodule で置き、そこで `./kega/kega new .` を打つと作れます。

## どこに何を書くか

| ファイル | 中身 |
| --- | --- |
| `src/core/state.kizu` | 状態遷移コア層。`State` + `Command` → `Effects` を返す純粋な `step` (`engine`・`unsafe`・I/O に非依存) |
| `src/game/app.kizu` | 薄いプレゼンテーション層。入力を `Command` に変換し、`State` と `Effects` を音声・振動・保存・演出へ反映 (`init_app`・`app_event`・`app_frame`) |
| `src/game/draw.kizu` | 画面。`app.state` を読んで四角と文字とボタンを並べる |
| `src/game/text.kizu` | 画面に出す文言 (日本語と英語) |
| `src/headless/headless.kizu` | ブラウザ無しで回す入口 (`./kega run my-game ...`) |
| `src/browser/browser.kizu` | Web の host との受け渡し。ほぼこのまま使える |
| `web/` / `roblox/` | Web と Roblox の入口。ゲームの名前を渡して始めるだけ |
| `tests/core/state_test.kizu` | `engine` をリンクせずに `src/core/` だけを単体検証するヘッドレス状態遷移テスト |
| `tests/app.mjs` | native・Web・Roblox で同じに動くかのテスト |
| `kega.json` | kega への設定 (テストの一覧、Roblox で呼ぶ関数、ポート) |

## 1. ルールを変える (`src/core/state.kizu`)

- 状態は 1 つの struct (`State`) にまとめ、`step(var state, command) -> Effects` で進めます。`src/core/` は `engine`・`unsafe`・`extern`・allocator・I/O に一切依存せず、音や振動・クリア合図などの副作用は返り値の `Effects` として表します (`src/game/app.kizu` が入力を `Command` に変換し、`Effects` を `engine::play`・`engine::rumble`・`note_save` 等へ反映します)。
- 境界ルール (`core-no-engine`・`core-no-presentation`・`core-no-unsafe`・`core-no-extern`・`core-no-allocator`・`core-no-io`) により、`src/core/` への `engine::` 参照や I/O の混入は `./kega verify --core` と `./kega verify` の両方で機械的に落ちます。`src/core/` を持たない既存ゲームは後方互換でそのまま通ります。
- 時刻・乱数・ファイルは使いません。乱数が要るなら `State` の中に `std::rand` を持たせます。
  同じ入力列からは、どのターゲットでも同じ結果になります。これでリプレイも動画もテストも成り立ちます。
- Roblox で動かすため、ロジックは Luau に変換できる範囲で書きます (整数は 2^53 未満、bit 演算に頼らない。詳しくは [AGENTS.md](../AGENTS.md) の「ロジックが使ってよい範囲」)。
- ルールを変更したら `tests/core/state_test.kizu` に挙動ごとに `test` を足し、`./kega verify --core my-game` でエンジンをリンクせず高速に検証します。

App に field を足したら、始めの値は `init_app` に書き (その場で書く。大きな配列は要素ごとに 0 を書く)、`new_app` の App には 0 の値を入れます。Web は App を値で返さずに `init_app` で作るので、大きな App でも wasm の stack (8MB) を超えません (`./kega verify` の予算 `wasm_stack_kb` が確かめる。[docs/code-notes.md](code-notes.md) の「wasm の stack」)。

## 2. 画面を変える (`draw.kizu`)

画面は高さ 1000 の座標です (幅は `app.aspect`)。`engine::rect` (四角) と `engine::text` (文字) を出した順に重ねます。

- 1 つ 1 つに番号 (key) を付け、フレームをまたいで同じ物には同じ番号にします (Roblox が GUI を使い回すため)。
- `engine::set_button(o, 四角, ボタンの番号)` を付けた四角は押せます。押すと `app_event` にその番号が届きます。
- 文字は文言の番号で出し、`engine::set_args` で `{0}` を数で埋めます。
- 文の長さに合わせて並べるには、`App` に `widths: engine::TextWidths` を足し、`engine::new_text_widths()` で初期化して `engine::measure_event(var app.widths, kind, a, b, c)` で幅を受け取ります。字を出してから `engine::measure_text(app.widths, o, 字)` で幅を測り、`engine::set_xy`・`engine::set_size` で置き直します (枠に収めるなら `engine::fit_size`)。見出しを別の書体にするには、`font.kizu` の `fonts` に書体を足して `engine::set_font(o, 字, 1)` を付けます。

3D で描く例は 倍々ころころ (`games/tilt`) の `draw.kizu` にあります (箱・ボール・円柱とライト・カメラ、3D の点を画面の位置に写して文字を置く `engine::project`)。

作品ごとの発光や深度を使った画面効果は [ゲームのシェーダー](shaders.md) に書き方と実行できる見本があります。

## 3. 入力と流れを変える (`app.kizu`)

- キーは `engine::key_*`、ボタンは draw.kizu で付けた番号で受けます。押した入力は `log` に 1 文字ずつ残し、リプレイと共有のリンク (`#1:<入力列>`) に使います。入力を増やす時は `src/core/state.kizu` の `input_*`・`Command`・`command_from_input` と、`src/game/app.kizu` の入力変換・`read_log`・`app_input` を合わせて増やします。押した時刻が意味を持つゲームは、入力と一緒に tick も残します (`games/tilt` の `app_input_tick` が見本)。
- 時間は `app_frame` に渡される経過時間だけで数えます。
- 値を残すには `engine::note(&var app.frame.notes, engine::note_save(), 場所, 値, 0)` を出します。次に始めた時に `event_load` で返ってきます (Web は localStorage、Roblox は DataStore)。場所は 0..8191、値は |値| < 2^31 の整数で、1 フレームに出した分はまとめて書かれ、成否が `event_save_result` (`a` が `save_result_ok()` / `save_result_failed()`、`b` が最初の場所、`c` が件数) で返ります。
- 保存は、Mac・Windows では `save.dat`、Web では localStorage に、難読化した中身と検査の値を 1 つにまとめて書きます。壊れたり書き換えられたりした保存は使わず、1 つ前の控え (`save.dat.bak`) に戻します。前の版の `save.txt` と平文の localStorage はそのまま引き継ぎます。難読化はうっかりした書き換えを防ぐためで、秘密を守る暗号ではありません。localStorage を読めない頁 (Cookie を全部止めた設定など) は、保存なしで始まり、`save_result_failed()` が返ります。
- 世界ごとに自動保存の履歴を残すような大きな保存は、下の「世界ごとの履歴つき保存」を使います。

- 配布した版の異常終了を記録するには、desktop の始めに `engine::diag_open(<保存と同じ名前>)` を呼び、起動の区切りで `engine::diag_step`、窓を開いたら `mac_use_diag`・`win_use_diag` で host に渡し、ループの後で `engine::diag_close` を呼びます (hello の `desktop.kizu` が見本)。保存の場所に `crash.log` (直前のフレーム番号とパニックの文) と `startup.log` (起動の各段階と経過時間) が残ります。次の起動で前の記録は `crash-previous.log` に移ります。端末から動かす時は記録せず、`KEGA_CRASH_LOG=1` で記録します。Web はコンソールに `startup:` と `crash: frame <番号>` の行で出ます。

## 4. 確かめる

```sh
./kega verify --core my-game # engine 非リンクで src/core/ 境界ルールと tests/core/state_test.kizu を高速検証
./kega run my-game RRDD      # 入力列を流した結果 (headless)
./kega test my-game          # native・Web・Roblox (Luau) で同じフレームの列になるか
./kega verify my-game        # 変更の後に: 固定したバージョン・ルール・コア・test・予算を全部確かめる
./kega states my-game        # 状態の移り変わりを図と画面のページにする (build/my-game-states/index.html)
```

ルールや流れを変えたら、`tests/app.mjs` の `cases` (台本) と「遊びの筋」を新しいゲームに合わせて書き換えます。
見たい状態が変わったら、headless の `states` (ステートマシンと状態の名前 `state_names`、今の状態 `now_of`、ボット) も合わせます。

テストやホストで大きな構造体を一時的に使うときは、全ビットが 0 で有効な値になり、解放が必要なフィールドを持たない型に限り、次のように確保します。借りた値は領域を解放する前に使い終えます。アドレスだけを返す heap_zeroed はページやプロセスの終了まで領域が残るため、反復処理では使いません。

```kizu
var held = unsafe engine::heap_zeroed_owned<engine::MeshData>();
defer held.deinit();
if !held.allocated() {
    return;
}
var mesh = held.borrow_mut();
engine::mesh_reset(var mesh);
```

## 5. 出す

```sh
./kega video my-game 1 RRDD out.mp4   # 入力列からプレイ動画を作る (同じ入力からは同じ mp4)
./kega build my-game roblox           # Roblox の place (build/my-game.rbxlx)。Studio で開いて Play
LUAU_LSP=<luau-lsp の dir> ./kega lint my-game   # Roblox 側の型の検査
```

Web 版を `?debug` を付けて開くと (`http://localhost:<ポート>/?debug`)、起きたエラー・0.25 秒以上のコマの止まり・WebGL の context が失われたか・最後のコマからの秒数を画面の上に出します。console を見られないスマホでは、この画面を撮ってもらいます。

Roblox でテストが Luau の関数を呼ぶなら、その関数を `kega.json` の `luau_roots` に足します (Roblox の host が呼ぶ関数は kega が自分で足します)。

Roblox に出さないなら、`kega.json` に `"targets": ["web", "mac", "win"]` のように書きます。`test` と `verify` は Luau を作らず、`tests/app.mjs` には Luau の dir の代わりに `-` が渡ります (テンプレートの `app.mjs` は Luau との比べを飛ばします)。

## Web のテキスト入力

ブラウザ用 binding から `engine::web_open_text(id, initial, label, submit)` を呼ぶと、標準のテキスト欄と送信ボタンが開く。引数は `i32` の欄の ID と UTF-8 の初期値・欄名・ボタン名。スマホでキーボードをすぐ出すには、ユーザーが押したボタンの `app_event` の中で開く。同じ ID をもう一度開いても編集中の値と選択は保たれる。`engine::web_close_text()` で閉じる。

ブラウザの `app_event(address, kind, a, b, c)` に、編集の確定は `engine::event_text_edit()`、送信ボタンまたは Cmd/Ctrl + Enter は `engine::event_text_submit()` として届く。どちらも `a` が欄の ID、`b` は 0、`c` がその時点の本文全体の UTF-8 バイト数。変換の確定や通常の改行だけで送信されることはない。

binding でイベントを受けている間に、`engine::web_read_input(offset, destination)` で本文をコピーしてゲームの関数に渡す。固定長配列を使うときは、先に `let destination = buffer.as_mut_bytes();` で書き込み先を借りる。戻り値はコピーしたバイト数。長い本文はオフセットを進めて分割して読める。次のフレームで使う場合はゲーム側にコピーを残す。空の本文も届く。文字数の数え方、上限、送信後に欄を閉じるかはゲームが決める。

## Web の JSON POST とリプレイ

ブラウザ用 binding で `engine::web_post_json(id, "/api/turn", body)` を呼ぶ。body はエンコード済み JSON の UTF-8 バイト列。ID はゲームが発行する `i32` で、同じプレイ中に複数の要求を並行して出せる。リプレイ中、または同じ ID の応答がまだゲームに届いていない間は `false` が返る。受理した要求は `true` を返し、描画を続けながら同一オリジンに POST する。

結果は受信が完了した後のフレームの `app_frame` の直前に、`app_event(address, engine::event_http_result(), id, status, byte_count)` として一度届く。HTTP 429 や 500 もステータスと本文をそのまま返す。通信切断、別オリジン、リダイレクトではステータス 0・本文 0 バイトになる。本文はイベントの中で `engine::web_read_input(offset, destination)` を使って読む。再送するかどうかはゲーム側で決める。再戦では新しい ID を発行し、今待っている ID と一致する結果だけを適用する。

固定 tick の入力ログには、適用した tick、同じ tick 内の順序、要求 ID、ステータス、本文のバイト列を記録する。再生開始時に binding が `engine::web_http_live(false)` を呼ぶと、未配達の応答を破棄し、進行中の通信を中断する。記録した tick に、ゲームがライブ時と同じ結果処理を呼ぶ。新しく遊ぶときは `engine::web_http_live(true)` で再開する。`?record`、`?at`、`?verify` ではホストが通信を常に止める。HTTP の本文を共有 URL に含めるかはゲームが決める。

Web・Mac・Windows の Overlay では、`set_clip(&var overlay, i, x, y, w, h)` で項目を舞台座標の左上 (x, y) と幅・高さの矩形に切り取れる。回転する項目でも枠は固定。幅か高さが 0 の枠は空になる。

曲をすぐ 2 秒で混ぜ替えるには `music_fade(&var frame.sound, next_song, 2.0)` を呼ぶ。0 秒は即時、曲番号 -1 はフェードアウト。同じ曲を指定しても再開しない。Web・Mac・Windows と Web 録画で使える。

BGM の拍に合わせて絵や音を動かすには、`engine::watch_music(var app.frame.sound)` を 1 度呼び、host が送る `engine::event_music()` (38) を受ける。a は鳴っている曲の番号 (鳴っていなければ -1)、b は曲の土台の中の位置 (ms。繰り返しで 0 に戻る)。自分で秒を足すと BGM とずれる: Web の曲は読めた時・最初に触った時に始まり、どの host も画面が止まっている間に渡す時間は 1 コマ 100 ms までで、その間も曲は進む (Web で頁が隠れた間は、host が全部の音を止め、戻ると続きから鳴らす)。

```kizu
pub struct App {
    pub frame: engine::Frame,
    pub music: engine::MusicClock,
}

pub fn app_event(var app: App, kind: i64, a: i64, b: i64, c: i64) -> void {
    if engine::music_clock_event(var app.music, kind, a, b) {
        return;
    }
}

fn beat(app: App) -> f64 {
    if app.music.song < 0 {
        return 0.0;
    }
    return cast<f64>(app.music.ms % 500) / 500.0;
}
```

App の始めに `music: engine::new_music_clock()` を入れ、始める時 (hello の `init_app` の所) に `engine::watch_music(var app.frame.sound)` を呼ぶ (上は 1 拍 500 ms の曲の例)。値の決まり:

| 時 | 届く値 |
|---|---|
| 鳴っている間 | 毎フレーム、番号と位置。`sound_speed` と曲の速さ (`rate`) を変えると、その速さで進む |
| 次の小節を待つ間 | まだ鳴っている前の曲 |
| `music_fade` | 新しい曲が始まった所から新しい曲 (消えていく前の曲ではない) |
| `cut_music`・曲番号 -1 | -1 を 1 回 (テープが止まる音・フェードの間も) |
| ミュート・音量 0 | 鳴っている間と同じ (音が無いだけで曲は進む) |
| 読めるまで・触る前 (Web)・音の機器が無い・`?mute` | 届かない。鳴っていた曲が止まれば -1 |
| headless・`?record`・`?at`・`?verify` | 届かない |

届かない間も遊べるよう、`song` が -1 の間はゲームの時間で動かす。画面と音の機器の遅れ (数十 ms) は入っていないので、合わせるなら設定で足す。`event_now` と同じく絵と音だけに使い、遊びの計算と入力の列に入れないこと (再生の結果が変わる)。呼ばないゲームには何も届かない。誤差は数 ms。

エンジン音・風の音・回るモーター音のように、状態に合わせて大きさと高さが変わり続ける音は `loop_set(&var frame.sound, slot, id, gain, pitch)` で鳴らす。slot は 0〜7、id は効果音の表 (`sound_name`) の番号、gain と pitch は 1 が元のまま (pitch は 0.5〜2)。毎フレーム app_frame の描く所で呼ぶ。呼ばなかった slot と gain 0 の slot は止まり、`loop_stop(&var frame.sound, slot)` でも止まる。host は前のフレームから大きさと高さを滑らかに寄せ、止める時も消してから止める。`effects_volume` とミュートに従い、`?record`・`?at`・`?verify` と画像の作成の間は鳴らさない。素材は頭と終わりをそのままつないで回すので、継ぎ目は素材の側で作る。Web・Mac・Windows・Roblox で使える。

コントローラーを振動させるには `engine::rumble(&var app.frame.notes, pad, weak, strong, ms)` を出す。pad は `event_pad_connect` の番号か `engine::rumble_last_pad()` (-1。最後に使ったパッド)、weak・strong は弱い (高い音の) モーターと強い (低い音の) モーターの強さ (0..1)、ms は長さ (5000 まで)。止めるのは `engine::rumble_stop(&var app.frame.notes, pad)`。ぶつかった時のように短く揺らすのは 1 回出すだけでよく、走っている間ずっと弱く揺らすような時は 100 ms ほどの長さで毎フレーム出し直す (やめると長さが切れて止まる)。同じフレームに何度出しても最後の値で 1 回だけ送る。host が振動を出せる時は `event_feature` に `feature_rumble()` が入るので、設定に振動のオン・オフを置くゲームは、それを見て項目を出し、オフなら出さない。Windows (XInput)・Mac (GameController)・Web (Gamepad API の `vibrationActuator`。`?record`・`?at`・`?verify` では揺らさない)・Roblox (HapticService) で使える (hello の壁にぶつかった時が見本)。

3D の画面を小さな絵として取っておき、後で画面に並べる (周回ごとの画面を振り返りで見せるなど) には `engine::photo(&var app.frame.notes, slot, width, height)` を出す。slot は 0〜7 の枠、width・height は絵の画素 (1〜1024。例 320×180)。そのフレームの 3D の画面 (重ねる 2D を描く前) を、真ん中から width:height の形に切り抜いて縮め、枠に入れる。描くのは `engine::image(o, key, x, y, w, h, engine::photo_image(slot), 0xFFFFFF, 1.0)` で、撮った次のフレームから出る。枠は起動の間だけで (保存しない)、撮り直すと上書きする。撮れたかは `event_photo` (a 枠、b `photo_ok()` 0 / `photo_failed()` 1) で返るので、ゲームは頼んだ枠を覚えて描き、失敗が来た枠は描かない (撮れない Roblox などで、絵の無い枠を残さないため)。headless の shot・layout は撮らずに、どの枠も代わりの単色で描く (並べ方を確かめられる)。Mac・Windows・Web (3D を描くゲーム) で撮れる (tilt のボードが広がるたびに撮って左下に並べるのが見本)。

記録の画面に日時 (走った日など) を出すには、host が送る `engine::event_now()` (34) を受ける: a は UNIX 時刻の秒、b は地域の時差の分 (UTC からのずれ)。App に `engine::WallClock` を持ち、`app_event` の始めで `engine::wall_clock_event(&var app.now, kind, a, b)` が true なら戻る。描く時は `app.now.known` の時だけ `engine::civil_time(app.now.seconds, app.now.offset)` で年・月・日・時・分を出し、文言 (`"{0}/{1:02}/{2:02} {3:02}:{4:02}"` など) に `arg_number` で埋める。host は遊ぶ間だけ秒が変わるたびに送り、headless と Web の `?record`・`?at`・`?verify` では送らないので、日時を遊びの計算や入力の列に入れないこと (再生の結果が変わる)。残したい日時は、届いた値をゲームが保存する。Mac・Windows・Web・Roblox で届く (hello のタイトルの右下が見本)。

最大フレームレート (ノート PC の電池や発熱を抑えたい人が下げる) を選ばせるには `engine::max_fps(&var app.frame.notes, fps)` を出す。fps は 1 秒に描く数の上限で、0 が制限なし (30・60・120・144・240 など。0 以下は 0、ほかは 10..1000 に寄せる)。host は替えるまで最後の値を守るので、選んだ時と保存から読んだ時に 1 回出せばよい。垂直同期はそのままで、画面の更新頻度より速くはならない。tick は時間で進むので、上限を下げてもゲームの速さは変わらない。host が守れる時は `event_feature` に `feature_max_fps()` (8192) が入るので、それを見て設定の項目を出す。Mac・Windows (次のコマまで眠る)・Web (requestAnimationFrame を間引く。`?record`・`?at`・`?verify` では間引かない) で効き、Roblox と headless は何もしない (hello の設定の「FPS 上限」が見本)。

光るきらめき・粒・光の筋のように、下の色に足して明るく見せる部品は、返った項目番号に `engine::set_blend(o, i, engine::blend_add())` を付ける (既定は `engine::blend_normal()`)。部品の「色 × alpha」が、その下に見える色 (先に描いた 2D と 3D の画面) に足される (黒は何も変えない)。後に描いた普通の部品はその光も覆う。rect・line・text・image・ring・polygon などどれにも効き、Web・Mac・Windows と headless の shot で同じ絵になる。Roblox は普通に描く。

同じ 3D の場を別のカメラから見た絵を画面の中の枠に出す (主のカメラは全体を映し、短い間だけ右上の枠に寄りを映すなど) には、描く所で `engine::add_view(&var app.frame.scene, slot, &eye, &target, fov, width, height)` を呼ぶ。slot は 0〜3 の枠、eye・target はカメラの位置と見る先 (m)、fov は縦の画角 (rad)、width・height は絵の画素 (1〜1024)。描くのは `engine::image(o, key, x, y, w, h, engine::view_image(slot), 0xFFFFFF, 1.0)` で、絵はそのフレームのうちに出る。overlay の順番どおりに前後の部品と重なり、`set_turn` で傾き、角を切るのは下の `image_polygon` に `view_image(slot)` を渡す (UV は絵の左上 (0, 0) から右下 (1, 1))。出す間は毎フレーム呼び、呼ばないフレームは枠に何も描かない。1 枠ごとに 3D をもう 1 度描くので、使う間だけ重くなる (使わなければ今のまま)。Mac・Windows・Web (3D を描くゲーム) と headless の shot で描ける (Roblox は描かない。`event_feature` の `feature_view()` で分かる)。tilt のボードが広がった時の右上の寄りが見本。

Web・Mac・Windows の画像の破片は、輪郭に沿って並べた 3〜8 個の `image_vertex(x, y, u, v)` を `image_polygon(&var overlay, key, cx, cy, image_id, color, alpha, vertices.as_slice())` で描く。座標は中心からの舞台単位、UV は画像の左上 (0, 0) から右下 (1, 1)。単純な凹多角形も使える。返る項目番号に `set_turn` と `set_clip` が効く。Roblox は描かない。

画像を使わない単色塗りつぶしと枠線の任意 2D 多角形（凸・凹多角形対応）は、輪郭に沿って並べた 3〜`max_polygon_points()` (64) 個の `polygon_point(x, y)` を `polygon(&var overlay, key, cx, cy, color, alpha, points)` で描く (動的な頂点列を詰める固定長配列は `new_polygon_points()` で用意し `let view = pts.as_slice();` の `view[0..n]` を渡せる)。座標 `(x, y)` は基準点 `(cx, cy)` からの舞台単位。返る項目番号に `set_turn`・`set_clip`・`set_stroke`・`set_stroke_alpha`・`set_dash` が効く。`alpha` が塗りの不透明度、`set_stroke_alpha` が枠線の不透明度 (既定は `alpha` と同じ) で、`alpha` を 0.0 にして `set_stroke` と `set_stroke_alpha` を指定すると塗りなしの枠線のみ、半透明の `alpha` と不透明の `set_stroke_alpha` で半透明塗り＋くっきりした枠線を描ける。Web・Mac・Windows で同じ見た目になり、Roblox は GUI の制約上無視する。

Mac・Windows が `event_feature` に `feature_window_modes()` を含めたら、`note_window_mode()` の a で窓 (0)、枠なし窓 (1)、枠なし全画面 (2)、排他全画面 (3) を選べる。排他全画面の b・c は表示モードの幅・高さ（画素）。結果は `event_window_mode()` の a で受け取り、窓の実寸は従来の `event_window_size()` で受け取る。

字の折り返しや行の分け方を、窓に描く画素の大きさで変えたい時 (大きな窓では 1 行に多く入れるなど) は、`app_event` で `engine::event_stage_pixels()` を受けて a (幅)・b (高さ) を App に持つ。舞台の高さ 1000 の単位が b 画素に描かれる (Retina や Windows の拡大も掛けた、実際に描く画素)。host は始めた時と大きさが変わった時に送る。headless の shot・layout・play の binding では、その大きさ (shot は `engine::stage_pixels_width()`・`engine::stage_pixels_height()` の 1280×720) を自分で送るか、App の始めの値をそれにしておく。受けないゲームは何も変わらない。

Overlay は項目と引数をそれぞれ 4096 件まで本体に持ち、その先は必要な分だけページを追加する。件数を意図的に制限する場合だけ `set_overlay_limit(&var frame.overlay, 件数)` を使う。制限は次のフレームにも残る。制限に達したときや領域を確保できないときは追加関数が −1 を返す。描画数を継続して検査するにはゲームの `verify.json` に `budgets.overlay_items` を設定する。

項目 i を直接読むときは `let page = engine::overlay_page(o, i);` と `let slot = engine::overlay_slot(i);` で `page.x[slot]` などを読む。引数は `engine::overlay_argument(o, index)` で読む。`overlay_capacity()` は 1 ページの件数。`clear_frame` はページを再利用する。フレームと Overlay は参照で渡し、追加領域を持つ値の複製を別々に変更・解放しない。使い終わったら所有元で `release_overlay(&var frame.overlay)` を呼ぶ。`reset_frame` と `reset_overlay` でも追加領域を解放する。

実行時に決まる任意の UTF-8 文字列 (プレイヤー名、ファイル名、動的パラメータなど) を描くには `raw_text(&var overlay, key, x, y, size, bytes, color, alpha)` を使う。文言テーブルの `{0}` / `{name}` 置換を行わずそのまま描き、返る項目番号に対して `set_align`・`set_width`・`set_wrap`・`set_clip`・`set_shadow`・`set_turn`・`set_button` がそのまま効く (文字列プールの容量は `overlay_raw_capacity()` = 32768 バイト、1 項目あたり最大 2048 バイトで、超過分は UTF-8 文字境界で安全に切り捨てる)。Mac・Windows・Web・Roblox、`shot`、`layout`、`overlay_fingerprint` で共通に使える。

## 世界ごとの履歴つき保存

世界やキャンペーン (グループ) をいくつも持ち、それぞれに自動保存や手動保存の履歴 (スナップショット) を残すゲームは `engine::Archive` を使う。1 件は 16 MB までのバイト列で、種類・ゲームが決める版・見出し・日時が付く。一覧は中身を読まずに出る。形は場所ごとの保存と同じ (難読化・検査の値・1 つ前の控え)。

| host | 置き場 |
| --- | --- |
| Mac・Windows | 保存の場所の `archives/<グループ>/<名前>.dat` |
| Web | IndexedDB の `<name>.archives` (localStorage の約 5 MB の上限を受けない) |
| Web の `?dev`・headless | メモリだけ (起動のたびに空) |
| Web の `?record`・`?at`・`?verify`、Roblox | 無い (`feature_archive()` が届かない) |

**App (ロジック層)**: `App` に依頼と一覧を持つ `archive` と、中身を受け渡すバッファを足す。大きさはゲームの保存 1 件が入る分にする。`new_app` には `engine::new_archive()` と `[262144]u8{}` を入れ、`init_app` で `engine::reset_archive(var app.archive)` を呼ぶ。

```kizu
pub archive: engine::Archive,
pub archive_bytes: [262144]u8,
```

保存はバッファの先頭に中身を詰めてから頼む。`app.features` は `event_feature` の `a`。

```kizu
fn autosave(var app: App) -> void {
    if (app.features & engine::feature_archive()) == 0 {
        return;
    }
    let size = pack(app.state, var app.archive_bytes);
    let world = engine::archive_name("world_01");
    let name = engine::archive_numbered("auto_", app.autosaves % 20 + 1, 2);
    engine::archive_save(var app.archive, world, name, engine::archive_auto(), 1, "Day 12", size);
    app.autosaves = app.autosaves + 1;
}

fn load_newest(var app: App) -> void {
    let world = app.archive.listed;
    let newest = engine::archive_name_at(app.archive.snapshots, 0);
    app.loading = engine::archive_load(var app.archive, world, newest);
}
```

結果は次のフレーム以降に `event_archive()` で届く。`a` が依頼の番号、`b` が結果、`c` が下の表の値。読めた中身と一覧は、次の結果で上書きされるので、このイベントの中で使う。

```kizu
if kind == engine::event_archive() {
    if a == app.loading and b == engine::archive_ok() {
        unpack(var app.state, app.archive_bytes);
    }
    return;
}
```

| 依頼 (どれも番号を返す) | すること | `c` |
| --- | --- | --- |
| `archive_save(var archive, group, name, kind, version, label, size)` | バッファの先頭 `size` バイトを保存する (同じ名前は置き換え) | 0 |
| `archive_load(var archive, group, name)` | バッファに読む。控えから戻した時は `archive.recovered` が true | バイト数 |
| `archive_groups(var archive, from)` | グループの一覧を `archive.groups` に入れる | 全体の件数 |
| `archive_snapshots(var archive, group, from)` | 1 つのグループの一覧を `archive.snapshots`、グループの名前を `archive.listed` に入れる | 全体の件数 |
| `archive_delete(var archive, group, name)` | 1 件消す | 0 |
| `archive_delete_group(var archive, group)` | グループごと消す | 0 |

- 結果は `archive_ok()`・`archive_failed()` (書けない・読めない)・`archive_missing()` (無い)・`archive_damaged()` (控えも壊れている)・`archive_too_large()` (バッファに入らない。`c` は要るバイト数)。
- 番号が 0 なら断られていて、イベントは来ない。名前が使えない、値が範囲の外、1 フレームに 16 件を超えた、同じフレームに 2 つ目の `archive_save` を出した (バッファは 1 つなので) 時。まだ結果の来ていない件数は `archive.waiting`。
- 名前は `archive_name("world_01")`・`archive_numbered("auto_", 7, 2)` (`auto_07`)・`archive_name_at(一覧, 行)` で作る。英数字と `_`・`-` の 64 文字までで、大文字は小文字にそろえる。`..`・`/`・`\` の入った外へ出る名前と、Windows の予約名 (`con` など) は空の名前になり、依頼が断られる。
- 種類は `archive_manual()`・`archive_auto()`・`archive_milestone()`・`archive_other()` か、ゲームが決めた 255 までの数。版は 0 以上の `i32`、見出しは UTF-8 の 128 バイトまで (超えた分は字の切れ目で切る)。
- 一覧は新しい順に `from` から 128 件まで。`count` が入っている件数、`total` が全体の件数で、`kind`・`version`・`seconds` (UNIX 秒。`civil_time` で日時にする)・`size`・`damaged` を行の番号で読む。名前と見出しは `archive_text(archive_name_at(一覧, 行))`・`archive_label_at(一覧, 行)` で取り、`raw_text` で描ける。グループの一覧は、各グループの一番新しい 1 件の値と件数 (`snapshots`)。
- 一覧が見るのは先頭の情報だけなので、中身だけが壊れた物は読んだ時に分かる。

**binding 層**: Mac (`desktop.kizu` の `run_mac`)。Windows は `mac` を `win` に替える。名前は `mac_use_save` と同じにする。

```kizu
var store = engine::archive_store_open("my-game");
defer store.deinit();
engine::mac_use_archives(var mac, store);
while engine::mac_running(mac) {
    let micros = engine::mac_begin(var mac, app.frame);
    engine::archive_tell(var store, var mac.events, var app.archive, var app.archive_bytes);
    for 0..mac.events.count |i| {
        game::app_event(var app, mac.events.kind[i], mac.events.a[i], mac.events.b[i], mac.events.c[i]);
    }
    game::app_frame(var app, micros);
    engine::archive_hear(var store, var app.archive, app.archive_bytes.as_bytes());
    engine::mac_draw(var mac, var app.frame);
}
```

Web (`browser.kizu`) は、`app_event` で `game::app_event` の前に 1 行、`app_frame` で `game::app_frame` の後に 1 行足す。

```kizu
engine::web_archive_tell(var app.archive, var app.archive_bytes, kind);
engine::web_archive_hear(var app.archive, app.archive_bytes.as_bytes());
```

headless で試すには、`engine::archive_store_memory("my-game")` と `var events = engine::new_events()` を作り、`feature_archive()` を足した `event_feature` を送ってから、毎フレーム `events.count = 0;` の後に Mac と同じ `archive_tell`・`archive_hear` を回す (`engine/tests/archives/main.kizu` が見本)。

- Mac・Windows の保存はそのフレームのうちに書き終える (手元の Mac で 300 KB が約 6 ms)。Web は裏で書き、終わってからイベントが届く。
- `App` が大きいと、`App` を値で受ける関数を `var app` から呼ぶたびに Web のスタックへ丸ごと写る。`engine::read_only<App>(var app)` で渡すか、要る値だけを渡す (`verify` の `wasm_stack_kb` が経路を出す)。
- 整数は `engine::save_box_put(var bytes, 位置, バイト数, 値)`・`engine::save_box_get(bytes, 位置, バイト数)` で詰められる。`targets` に `roblox` があるゲームは、`[]u8` へ書く関数を Luau に変換できないので、`[262144]u8` のように配列で受けて 1 バイトずつ書く。

## 外部 URL を開く

ゲームから外部サイト (例: `https://example.com/`) を既定ブラウザで開くには、URL の表 (`fn(i64) -> []u8` と件数、最大 64 件) を各 host に渡す。Mac は `mac_use_urls(&var mac, urls, count)`、Windows は `win_use_urls(&var win, urls, count)`、Web は browser binding の `export "browser" fn urls() -> void` で `engine::emit_urls(urls, count)` を呼ぶ。有効な `http://`・`https://` の URL が 1 件以上あれば Web・Mac・Windows host は `event_feature` に `feature_open_url()` を含めて返す (Roblox と headless は含めない)。ゲームロジックは `engine::note(&var app.frame.notes, engine::note_open_url(), id, 0, 0)` で開く。`?record`・`?at`・`?verify` では Web host が自動で無視する。

## Web でゲーム固有の知らせを受ける (`config.onNote`)

結果画面などにポータル共通の DOM オーバーレイを重ねたい時は、ゲームロジックから 1000 未満の番号で `engine::note(&var app.frame.notes, kind, a, b, c)` を出し、`web/main.js` の `start({ ..., onNote(kind, a, b, c, { stage, lang, aspect, send }) { ... } })` で受ける。`config.onNote` が渡された時 (ただし `?record`・`?at`・`?verify` を除く) だけ Web host は `event_feature` に `feature_on_note()` を含めて返すので、ゲーム側はそのフラグがある時だけ結果画面を上に寄せて余白を空けられる。`#stage` の上に重ねた DOM 要素に対するクリック・ホイール・右クリックはキャンバスへ貫通しない。

## Web の共有・保存の画像 (`config.image`)

`note_image()` で保存する画像と、`note_share()` を受ける `start` の `share({ text, url, image })` の `image()` は、何も決めなければ舞台の形のまま作る (横長と正方形は 1200×675、縦長は 675×1200 の枠に収める。390×844 の電話は 554×1200)。どの端末からも同じ形の絵を出すには、`start` に画像の大きさ (画素。1〜4096 の整数) を渡す。

```js
start({ ..., image: { width: 1200, height: 675 } });
```

host は画像を作る間だけ舞台をその大きさ (画素比 1) にし、ゲームを次の順に呼ぶ。

1. `event_aspect` (1200×675 なら 1778) と `event_stage_pixels` (1200・675) を送る。今の舞台と同じ値は送らない。
2. `app_snapshot(app, 1)` を呼ぶ。ゲームはここで、画像にする絵を今の縦横比で描き直す。`app_emit` は出来ているフレームを渡すだけなので、描き直さないと元の画面の配置のまま写る。
3. 元の値の `event_aspect` と `event_stage_pixels` を送り、`app_snapshot(app, 0)` を呼ぶ。ゲームは元の画面を描き直す。

描き直しは、`app_frame` が最後に呼ぶ描く所だけを呼ぶ (時間は進めない)。browser の binding の `app_snapshot` から `on == 1` を渡す。

```kizu
pub fn app_snapshot(var app: App, on: bool) -> void {
    app.picture = on;
    paint(var app);
}
```

`paint` は `app.picture` の間、ボタンを出さずに描く。1 から 3 までは 1 つのコマの中で終わるので、途中の大きさは画面に出ない。途中で例外が出ても元の画面に戻る。この間に鳴らした音と出した知らせは捨てる。大きさの event は画像のためにも届くので、受けた時は値を持つだけにし、遊びの状態を変えないこと。

## Web の読み込み画面と進み具合 (`config.onProgress`)

`web/index.html` に置いた読み込みの表示を、実際の進み具合で動かすには `start` に `onProgress` を渡す。

```js
await start({
  ...,
  onProgress({ ratio, phase, loaded, total }) {
    bar.style.transform = `scaleX(${ratio})`;
    if (ratio === 1) loading.remove();
  },
});
```

- `ratio` は 0..1 で減らない。1 になるのは最初のコマを描いた時で、そのまま表示を消してよい (間に空の画面は出ない)。読み込みに失敗した時は `start` が落ちるので、`catch` で案内を出す。
- `phase` は今進んだ所 (`host`・`wasm`・`look`・`meshes`・`assets`・`stage`・`draw`・`ready`)、`loaded`・`total` はその中の量 (`wasm` と `meshes` はバイト、ほかは数。圧縮して配るなどで大きさが分からない模型は、`meshes` も読み終えた数で進む)。
- host.js が届くまでは何も知らせられない (遅い回線では起動の 3 分の 1 ほど)。その間も動かすには、頁のインラインの script で `new PerformanceObserver` に `resource` を数えさせ、届いたファイルの数を表示の始めの 3 割に当て、`onProgress` が来たら `ratio + (1 - ratio) * 0.3` に替える。
- 起動を速くするには、`web/index.html` の importmap の後に `<link rel="modulepreload" href="./engine/host.js">` のように、始めに読むモジュールと `<link rel="preload" as="fetch" crossorigin href="./dist/app.wasm">` を並べる。HTML を読んだ時に全部を取りに行くので、モジュールの import をたどる往復が無くなる。大きい `look.js` と three.js には `fetchpriority="low"` を付け、先に要る wasm と host を通す。書体は並べない (wasm の届くのが遅れ、かえって遅くなる)。

## Web で後から読む模型と音 (`config.first`)

最初の画面に要らない模型と音は、始めた後に裏で読める。

```js
await start({
  ...,
  first: { meshes: ["stage", "hero"], sounds: ["title"] },
});
```

- 書いた種類は、書いた物だけを読んでから始め、残りは最初のコマの後に裏で読む (書かない種類は始める前に全部読む)。読み終わる前の模型は描かず、音は鳴らさない。`?at`・`?record`・`?verify` は全部を読んでから始める。
- 後から読む模型は、`meshBundles` に書いた順、次に束に入れない模型を番号の順に、2 本ずつ取りに行く。先に要る束を先に書く。
- 後から読む模型が描けるかは `event_mesh_state()` で届く。`a` が模型の番号、`b` が下の表の値。これから届く番号は、最初のコマより前に届く。始める前に全部を読む時と Mac・Windows では何も届かないので、届かない番号は描けると見なす。

| `b` | 意味 |
| --- | --- |
| `mesh_state_coming()` | これから届く。まだ描けない (切れた通信を 60 秒まで読み直す間も) |
| `mesh_state_ready()` | 描ける。この番号を `wear` で着る形も描ける |
| `mesh_state_missing()` | 読めなかった (404 などはすぐ)。待っても来ない |

```kizu
if kind == engine::event_mesh_state() and a >= 0 and a < 32 {
    app.waiting[a] = b == engine::mesh_state_coming();
}
```

- 次に出す模型を待つ時は、遊びの時間を止めて待つ (待つ間はルールの `step` を呼ばない)。ルールの中で待つと、届いた時刻で結果が変わり、同じ入力の列でも同じ結果にならない。
- 描けるようになった模型を、出す前に 1 度だけ目立たない大きさで描いておくと、材質と絵の用意で止まるのを、場面が替わるより前に済ませられる。

## Mac・Windows のアプリアイコン

`./kega build <ゲーム> mac` と `./kega build <ゲーム> win` は、ゲームの `web/` にアイコン素材がある時だけ自動でアプリアイコンを組み込む (無ければ今までどおり OS 既定アイコンのまま)。

- 共通の元画像: `web/icon.png` (正方形の PNG、推奨 1024×1024 RGBA)。Mac 向けには複数解像度の `.icns` (`Contents/Resources/icon.icns` と `Info.plist` の `CFBundleIconFile`)、Windows 向けには複数解像度の `.ico` (16〜256px) を生成して PE リソース ID `1` に埋め込み、実行時のタイトルバー・タスクバーにも反映する。
- OS ごとに差し替えたい場合は `web/icon.icns` (Mac 優先)・`web/icon.ico` (Windows 優先) を置くと、`web/icon.png` より優先してそのまま組み込まれる。

## 動的 PCM 音声の再生

プロシージャル合成の効果音やリアルタイム合成したステレオ PCM 波形を鳴らすには、host の動的 PCM スロット (`0..max_pcm_slots() - 1`、最大 16 スロット) にインタリーブ済みのステレオ `[]f64` (`[L0, R0, L1, R1, ...]`) とサンプルレート (`8000..192000` Hz) を登録する。対応している host (Mac・Windows・Web。`?record`・`?at`・`?verify` と Roblox・headless を除く) は `event_feature` に `feature_pcm_audio()` を含めて返す。

- **バッファ登録・差し替え・解放 (binding 層)**: Mac は `mac_set_pcm_array(&var mac, slot, &samples_array, sample_rate)` または `mac_audio_set_pcm(&mac.o, &var mac.audio, slot, samples_slice, sample_rate)` / `mac_clear_pcm(&var mac, slot)`、Windows は `win_set_pcm_array(&var win, slot, &samples_array, sample_rate)` または `win_audio_set_pcm(&var win.audio, slot, samples_slice, sample_rate)` / `win_clear_pcm(&var win, slot)`、Web は browser binding から `engine::web_set_pcm(slot, samples, sample_rate)` / `engine::web_set_pcm_array(slot, &samples_array, sample_rate)` / `engine::web_clear_pcm(slot)` を呼ぶ (`Mac`・`Win` は view を内包する型のため、ローカル配列・`Array<f64>` 由来の `[]f64` スライスを直接渡すときは `pub audio` 経由の `*_audio_set_pcm` または `*_set_pcm_array` を使う)。同じスロットへ再登録すると再生中の音を止めて古いバッファを解放し、新しい波形へ差し替える (音量は維持)。
- **再生制御 (ロジック層・ワンショット送出対応)**: `engine::pcm_play(&var frame.notes, slot, start_ms, loop_audio)` (`start_ms < 0` で現在位置から再開、`>= 0` で指定ミリ秒から再生)、`engine::pcm_pause`、`engine::pcm_stop`、`engine::pcm_seek`、`engine::pcm_volume` (0.0〜2.0)。Mac・Windows は直接呼べる `mac_pcm_*` / `win_pcm_*` もある。ミュート (`frame.sound.muted`) にも連動する。
- **再生位置の通知**: 再生中の毎フレームおよび状態変化時に `app_event` へ `event_pcm_state()` (`a = slot`, `b = position_ms`, `c = 1 再生中 / 0 停止・一時停止`) が届く。デスクトップでは `mac_pcm_position_ms` / `mac_pcm_playing`・`win_pcm_position_ms` / `win_pcm_playing` でも読める。`?record`・`?at`・`?verify` と headless では実時計イベントを出さず決定性を保つ。


### 検証を繰り返すとき

`./kega verify` は検査が読むファイルの内容と実行環境を照合し、入力が同じ検査の成功結果を再利用します。`--full` ですべて実行し直せます。ルールの `command` が決定的でファイルを変更しない場合は、読むファイルをすべて `inputs` にルールの `root` からの glob の列で宣言すると、成功結果を再利用できます。スクリプト本体、読み込むモジュール、設定、生成物も含めてください。
