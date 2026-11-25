# コードの覚え書き

コードから移したコメント。ファイルと関数ごとに、何をしているかの説明を残す。

## browser/browser.kizu

-  次の説明

```text
browser binding (wasm の export)。画面の流れ・時間・画面の文字とボタンは App (game/app.kizu) が決め、App は wasm の heap に置く。
host (engine/web/host.js) は毎フレーム app_event / app_frame を呼び、app_emit でフレームの出力を extern の呼び出しで
受け取る (engine/kizu/engine/emit.kizu)。文言の表 (texts)・音の名前 (sounds) も渡す。
ここは host との受け渡しだけで、Luau には変換しない (Roblox の host は App を直接呼ぶ)。新しいゲームでも、ほぼこのまま使える。
```

- 音の名前の表 (効果音 bump と曲 theme)。
- 文言の表を番号の順に全部渡す (host が始めに 1 回呼んで、言語ごとの表を作る)。
- --- App ------------------------------------------------------------------- App は wasm の heap に 1 つ置き、その番地を host に渡す。host は番地を持ったまま毎フレーム呼ぶ。 (kizu には書き換えられる大域の値が無いので、フレームをまたぐ状態はこうして持つ。)
- App を作って番地を返す (作れなければ 0)。
- level の回 (入力列は read_actions) を開く。record なら録画。
- level の回 (入力列は read_actions) の、最初の shown 手までを 1 コマだけ描く (camera は使わない)。
- 入力の数 (テストが native と比べる)。
- いまのボードのハッシュ (headless と同じ)。
- 録画を終えてよいか (最後まで見せて少し止めた)。
- いまのフレームを host に渡す (engine/kizu/engine/emit.kizu)。
- 今の回の入力 (URL の hash と共有のリンクを作る)。i 番目の入力を「番号 i、入力の番号 (U D L R の順に 0..3)、0」で give_action に渡し、面 (このゲームは 0) を返す。
- URL の hash に書く今の回の操作列 (読みやすい形 #<面>:<操作列> の操作列。UDLR の文字) を give_link で渡し、面 (このゲームは 0) を返す。 host はこれがあれば、共有の記号の代わりにこの形で書く。
- 画像にする画像 (このゲームは画面のまま)。
- 共有の文 (このゲームは無い)。

## desktop/desktop.kizu

- desktop binding (Mac と Windows)。ウィンドウを開いて App を回す: 毎フレーム、host (engine の mac_*・win_*) から入力と経過時間を受け取って App に渡し、 App のフレームを描かせる。文言の表は `game::texts()` (`text.kizu`。key・日本語・英語と言語ごとの書体) を `mac_use_texts`・`win_use_texts` に渡し、host がプレイヤーの言語 (と `web/texts/<言語コード>.txt` があればその言語) から引く。shot・clip・layout・play は `system_words` で作った表を `*_words` の関数に渡す。 保存は `mac_use_save`・`win_use_save` にゲームの名前を渡して受けさせる。ここは host との受け渡しだけで、Luau には変換しない。新しいゲームでも、ほぼこのまま使える。
- `bundled`: ウィンドウで遊ぶ起動か (Mac は .app の中から、Windows はエクスプローラーから開かれた)。
- `saves`: dir の保存を読んで場所と値を出し、slot に value を書く (`tests/app.mjs` が開き直しを確かめる)。
- `clip`: 入力列 log の回を first から last まで every 手ごとに描き、`mac_shots_*`・`win_shots_*` で続けて撮る (動画のコマ)。
- `shot`: 入力列 log の回の、shown 手まで進めたボードを描き、ピクセル (1280x720 の BGRA) を path に書く (確かめ用)。
- `play`: AI が止めた画面を見ながら遊ぶ (./kega play。engine の mac_play)。session は遊びの記録で、呼ぶたびに最初から流し直し、 引数 (first から) の動きを足す。ウィンドウの host と同じ入力を同じ順で渡すので、画面の流れもウィンドウで遊ぶのと同じになる。

## game/app.kizu

-  次の説明

```text
画面の流れと時間。Web と Roblox の host は同じ App を動かすだけ。
host は new_app で App を作り、毎フレーム「起きた入力」を app_event で順に渡してから、経過時間 (マイクロ秒) で
app_frame を呼ぶ。その後、app.frame (画面に重ねる 2D の描画コマンド・知らせ。engine/kizu/engine/frame.kizu) を読む。
時間は渡された経過時間だけで数えるので、同じ経過時間と入力の列からは、どのターゲットでも同じフレームの列になる。
流れ: 遊ぶ (矢印キー / WASD で動かす、R でやり直し) → 「リプレイ」で入力列を最初から 1 手ずつ見せる。
壁にぶつかった・病院に断られたことは、ひとこと (say) で見せる。
共有のリンク (#1:<入力列>) や録画 (app_open) も同じ入力列から同じ回を作る。
```

- `phase_play`: 段階
- `phase_replay`: 入力列を最初から 1 手ずつ見せる (「リプレイ」と、録画)。
- `phase_still`: 1 コマだけ描いて止める (見た目の確かめ用。app_still)。
- `button_restart`: ボタンの番号
- `max_inputs`: 長さ
- `replay_step_seconds`: リプレイで 1 手を見せる間 (秒)。録画は始めと終わりに少し止める。
- `say_seconds`: ひとことを出しておく間 (秒)。
- `max_frame_seconds`: 1 フレームの経過時間の上限 (秒)。タブが裏にあった後などに大きく飛ばない。
- `App`: App
- `App`: 次の説明

```text
world はいまのボード、log と count は押した入力の列、clock は始めからの秒。replay_* はリプレイ (shown 手まで見せた、
full 手を見せる、at は最後の手を見せた時刻、end はすべて見せた時刻)。recording は録画中 (最後まで見せて少し止めたら done)。
best は病院までの最少の歩数 (0 はまだ。保存する)、cleared_at は入院した時刻。say はひとこと (文言の番号、無ければ -1)、
said_at はそれを言った時刻。bump_* は最後にぶつかった・断られた向き (x, y は -1・0・1) と、怪我をしたか、その時刻。
aspect は画面の幅 (高さ 1000 とした単位)、pointer_* はポインタの位置、hover_button はポインタの下のボタン、
buttons は前のフレームのボタンの場所。frame はこのフレームの出力。
```

- `new_app`: avatar は host が体 (アバター) を持っているなら true (このゲームは使わない)。0 の値で App を作って `init_app` を呼ぶ。
- `init_app`: 置いてある App をその場で始めの値にする (field の値はここにだけ書く)。browser の `app_new` は `heap_zeroed` の領域にこれで App を作る (値で返すと wasm の stack を超える。docs/code-notes.md の「wasm の stack」)。
- `level_count`: 面の数 (このゲームは 1 面。共有のリンクは #1:<入力列>)。
- `app_event`: 入力
- `press_key`: キー: 矢印 / WASD で動かす、R でやり直し、T で全部の音の速さを 0.45 と 1 で替える (`sound_speed` の見本。右上のボタン・パッドの Y でも)、L で言語を替える (`note_language`。今の言語は `event_language` で受けて language に持つ)、F で全画面とウィンドウを替える (`note_fullscreen`。今の形は `event_fullscreen` で受けて fullscreen に持つ)。
- `press_pad`: ゲームパッド: 十字キーで動かす、start でやり直し、Y で音の速さを替える。
- `stop_replay`: リプレイを止める (そこまで見せた手が入力列になる)。録画は止めない。
- `press`: 1 手押す。入院した後は残さない。初めて入院した時と歩数を縮めた時は、最少の歩数を保存する。
- `apply`: world を 1 手進め、起きたことをひとことにする。
- `bump`: ぶつかった向きを覚える (draw がそちらへ駒を突き出して跳ね返す)。コントローラーを最後に使ったパッドで揺らす (`rumble`。怪我をした時は強く 0.18 秒、入れなかった時は弱いモーターだけ 0.08 秒。パッドが無ければ host が何もしない)。効果音 bump を鳴らす (入れなかった時は高さ 1.5)。
- `rebuild`: 入力列の最初の n 手を流したボードにする。
- `start_replay`: 入力列を最初から 1 手ずつ見せる。
- `read_log`: 入力列の文字列 (UDLR の文字) を読む。読めない文字は飛ばす。
- `app_open`: 共有のリンクや録画で text の回を開く (面が 1 つなので level は使わない)。record なら最初から 1 手ずつ見せ、 最後に少し止めたら done。record でなければ、その回の最後のボードをすぐ見せる。
- `app_still`: text の回の、最初の shown 手 (負なら全部) までを 1 コマだけ描く (level は使わない)。
- `app_input_count`: 今の回の入力の数と、i 番目の入力の番号 (U D L R の順に 0..3。共有のリンクを作る)。
- `app_frame`: 時間。毎フレーム曲 theme を頼み (同じ曲なら何もしない)、音の速さ (slow なら 0.45、ほかは 1) を `sound_speed` に入れる (host がなめらかに寄せるので、毎フレーム入れてよい)。
- `advance_replay`: 1 手の間が過ぎるたびに 1 手見せる (ひとことが出た手の後は、それを読める間だけ待つ)。全部見せたら、リプレイは遊べるボードに戻り、録画は少し止めてから done。
- ひとことが出たら、読み終わるまで次の手を待つ。
- `app_say`: いま出しているひとこと (無ければ -1)。
- `app_fingerprint`: フレームのハッシュ (段階・入力列・ボード・描画コマンド・知らせ)。native・wasm・Luau で同じ App の動きになるかを比べる。
- `sound_count`: 音の表 (host は始めに読む)。音は web/audio の wav (bump は短い「ボン」、bgm_theme は 2 小節 4 秒で回る曲。どちらもこの見本のために合成した音) で、manifest.json の bar は 2 秒。Web は最初のコマの後に裏で読む (main.js の `first`)。

## game/draw.kizu

- 画面: ボード・駒・病院・ひとこと・文字・ボタンを、画面に重ねる 2D (overlay の四角と文字) で描く。3D は使わない。 座標は画面の高さを 1000 とした単位 (幅は app.aspect)。key はフレームをまたいで同じ物に同じ番号を付ける (Roblox は key ごとに GUI を使い回す)。
- `cell_size`: 1 マスの大きさと、ボードの左上。
- 盤の右上に音の速さのボタン (`button_slow`。今の速さを「音 ×1 (T)」「音 ×0.45 (T)」で出し、0.45 の間は色を付ける)。
- ぶつかった時: 駒はその向きへ素早く突き出して戻る (lunge は 0 から 1 へ上がって 0 へ戻る)。怪我をした時は ボードごと揺れ、ぶつかった所に火花が散る。断られた時は軽く押し返されるだけ。
- ボードと病院 (白い建物に赤い十字)。
- 駒。怪我の数だけ絆創膏を貼る (3 枚まで)。入院した直後は少し弾ませる (放物線で膨らんで戻る)。
- ぶつかった瞬間は、ぶつかった向きに潰れて横に広がる。
- 痛みで赤くなり、すっと引く。
- 絆創膏 (テープと、真ん中のガーゼ)。1 枚ごとに場所と向きを変える。貼った直後の 1 枚は大きく出て縮む。
- 目。ぶつかってしばらくは、ぎゅっとつぶった「><」。
- 火花 (ぶつかった所から放射状に飛ぶ線と、白い光)。
- ひとこと (駒の上の吹き出し。一番上の行では下に出し、ボードの左右からはみ出さない)。
- 文字。
- 怪我の数は、増えた時に赤く膨らむ。
- ボタン (押されると host が event_button で番号を返す)。録画では出さない。
- `button`: key と key + 1 を使うボタン (中心 x, y、幅 w)。

## game/screens.kizu

- 画面の段 (`screen`): タイトル・ゲーム・設定・終了の確認。`App.menu` (engine の `Menu`。ボタンの番号は 100 から) を段ごとに作り直す。`new_app` はタイトルで始まり、`app_open`・`app_still` (リンク・録画・リプレイ・画像) はゲームの段で始まる。
- `open_title`: はじめる・設定と、host が `feature_quit` を送った時だけ終了。はじめるは今の盤面のまま遊び始める (作り直さない)。
- `open_settings`: 言語 (`note_language`)・全画面 (`note_fullscreen`)・ウィンドウ (host が `feature_window_size` を送った時だけ。1280×720・1600×900・1920×1080 を `note_window_size` で頼み、全画面の間は押せない。`event_window_size` の幅で今の値を合わせる)・FPS 上限 (host が `feature_max_fps` を送った時だけ。制限なし・30・60・120・144・240 を `max_fps` で頼み、保存の場所 3 に選んだ番号を残す。読んだ時にも `max_fps` を出す)・BGM・効果音 (0..100 を 10 ずつ。`music_volume`・`effects_volume` に入れ、保存の場所 1・2 に残す)・戻る。ゲームから開いた時 (Esc・パッドの Start。遊んでいる段だけ) はタイトルへも出し、後ろにゲームを描く。host から言語と全画面が返ったら `screens_sync` が値を合わせる。
- タイトルの右下の日時: host の `event_now` を `App.now` (`WallClock`) に持ち、届いている時だけ `civil_time` で「年/月/日 時:分」(文言 `now`) を描く。headless は届かないので、shot と検査の絵は変わらない。
- 終了の確認: はいで `note_quit`。いいえと戻るはタイトルの終了にフォーカスを戻す。
- headless の `states` のボットは、回ごとに設定・終了の確認・一時停止・タイトルへを通る (`screen` のステートマシンの遷移を全部通す)。

## game/text.kizu

- `Text`: 画面に出す文言の表 (日本語と英語)。host は始めに text_entry を全部読んで、プレイヤーの言語の表を作り、 画面の文字 (overlay の text) を番号で引く。{0} は数で埋める。
- `text_ouch`: 駒と病院のひとこと。

## game/world.kizu

-  次の説明

```text
ゲームのルール: 8 x 5 マスのボードで、駒を上下左右に 1 マスずつ動かして病院まで行く。
壁 (ボードの外も) にぶつかると、動かずに怪我が 1 つ増える。病院は怪我の無い人を入れない (「どこも悪くないですね」)。
host にも時間にも依存しない。同じ入力列からは、どのターゲットでも同じボードになる (再現性)。
入力は 1 文字: U (上) D (下) L (左) R (右)。
```

- `moved`: 1 手で起きたこと (step が返す)。
- `bumped`: 壁にぶつかった (怪我が増えた)。
- `refused`: 病院に入ろうとして、怪我が無いので断られた。
- `admitted`: 病院に入った (クリア)。
- `nothing`: 何も起きなかった (クリアの後、読めない入力)。
- `row`: ボードの 1 行 (# 壁、. 床、S はじめの場所、H 病院)。
- `World`: x, y は駒の場所、moves は動けた数、hurt は怪我の数、cleared は入院したか。
- `step`: 1 手進めて、起きたことを返す。
- `replay`: 入力列を最初から流したボード。
- `fingerprint`: ボードのハッシュ (native・wasm・Luau で同じボードになったかを比べる)。

## headless/headless.kizu

-  次の説明

```text
headless (native) の入口。host 無しでロジックだけを回す (テスト・AI・調べ物用)。
  hello [入力列]              入力列 (UDLR の文字) を流し、決着・場所・歩数・怪我の数・ハッシュを出す
  hello texts                 文言の表 (番号、key、日本語、英語)
  hello sounds                音の名前の表 (効果音と曲)
  hello window                ウィンドウで遊ぶ (Mac は engine の mac_*、Windows は win_*。./kega build hello mac の .app と win の exe はこれを開く)
  hello play <記録> [動き...]  止めた画面を見ながら遊ぶ (AI 用。動きは engine の mac_play.kizu。./kega play hello <記録> …)
  hello shot <出力> <入力列> <手数>   その手数のボードをウィンドウを出さずに描き、1280x720 の BGRA のピクセルを書く (確かめ用)
  hello clip <出力> <入力列> <始め>,<終わり>,<間>,<幅>,<高さ>   始めから終わりまで間の手ごとのボードを、準備を 1 回にして続けて撮る (出力が .bgra なら 1 本の生のピクセル、ほかは <出力>1NNNNN.png の連番)
  hello states [回数]         でたらめに打つボットで回数だけ遊び、状態の移り変わりを出す (./kega states hello の元。engine の states.kizu)
  hello app <台本> [入力列]   App を台本どおりに動かし、フレームごとに「段階、入力の数、ハッシュ」を 1 行ずつ出す。
    台本は「フレーム数,経過時間,入力…;…」。入力は「種類,a,b,c」の 4 つずつ (種類は engine の event_*、900 は app_open
    (a 面、b 録画なら 1)、901 は app_still (a 面、b 見せる手数))。最後に今の回の入力の数と番号、ボードのハッシュを出す。
kizu ir は native の main から届く関数しか出さないので、Roblox の host が呼ぶ関数 (App・文言・音の表) はここから呼ぶ。
```

- `read_numbers`: text の中の整数 (負も可) を順に out に読む。読んだ数を返す。
- `state_names`: 状態の移り変わり (./kega states hello)
- `state_names`: 見るステートマシン: 0 は画面の段階、1 は体 (遊んでいる間だけ見る)。1000 からはきっかけの名前 (StatesNow の note)。
- `new_machines`: 回ごとに種の違う乱数で矢印を打ち (入院するか 200 手まで)、最後にリプレイを見る。

## main.kizu

- .app (./kega build hello mac) から起動されたらウィンドウで遊ぶ。ほかは headless。
- エクスプローラーから開かれたら (./kega build hello win の exe) ウィンドウで遊ぶ。ほかは headless。
