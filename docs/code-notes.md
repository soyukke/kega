# エンジンのコードの覚え書き

コードから移したコメント。ファイルと関数ごとに、何をしているかの説明を残す。

## engine/kizu/engine/languages.kizu

- `report_texts(&texts, &font)`: 言語ごとの書体のファイルと焼いた文言を `glyph-font`・`glyph-text` の行で出す (文言は 16 進)。ゲームの desktop の `check` が呼ぶと、`verify` の assets の段が `web/texts` の文言も合わせて、同梱の書体の cmap に字が全部あるかを確かめる (`{0:,}`・`{icon:名前}` の印と空白は見ない。`{ruby:親:読み}` は親と読みの両方の字を見る。`system_font()` の言語は飛ばす)。

## engine/kizu/engine/buttons.kizu

- 押せるボタンの場所 (前のフレームの overlay で set_button した四角)。ポインタの下のボタンを選ぶ (ポインタを乗せた ボタンを明るく描く、カーソルを指にする) のに使う。押されたかは host が event_button で知らせる。
- `remember_buttons`: 描き終えた overlay のボタンを覚える (24 を超えた分は選べない)。
- `button_at`: (x, y) のボタンの番号 (無ければ -1)。後に描いた物が上。

## engine/kizu/engine/editor.kizu

-  次の説明

```text
開始点の editor (開発ウィンドウの inspector の start のページ): 「どこから始めるか」と調整する値をマウスで選び、そこからゲームを始める。
ゲームは項目 (数・1 つ選ぶ・いくつも選ぶ) を並べ、毎フレーム今の開始点を項目の値に入れる (editor_value・editor_level)。
editor は値から開始点の文字 (「名前=値」を ; で区切る。既定の値の項目は書かない) を作る。読むのはゲーム (CLI と同じ読み手) なので、
ウィンドウで作った開始点は headless の from・shot・window にそのまま渡せる。
押した時に何をするか (始める・残す・流し直す) はゲームの desktop binding が決める (viewer_click の種類)。
binding 層の物なので、Luau には変換しない。
```

- `Editor`: 項目 k: kind は種類、value は値 (数の値か、選んだ名前の番号。0 番目は「書かない」)、base は既定の値 (同じなら書かない)。 数は low..high を step ずつ。いくつも選ぶ項目は名前ごとの Lv (level。0 は持たない、top まで) を持つ。 live なら viewer の板の調整する値の行に出す (遊びながら [-] [+] で変える)。
- `keep_words`: 文字を words に足して始まりを返す。
- `editor_number`: 数の項目 (base が既定。low..high を step ずつ。[--] [++] は 10 倍)。番号を返す。
- `editor_choice`: 1 つ選ぶ項目 (names は空白で区切る。0 番目は「書かない」の名前。例 "auto easy hard")。
- `editor_set`: いくつも選ぶ項目 (名前ごとの Lv は 0..top。2 以上なら開始点では名前の後に数を付ける。例 red,blue2)。
- `editor_top`: いくつも選ぶ項目 k の名前 item の Lv の上限。
- `editor_param`: 調整する値 (数の項目で、viewer の板にも出す。遊びながら [-] [+] で変える)。
- `editor_move`: 数の項目を amount ステップ (step の amount 倍) 動かす。
- `editor_press`: editor のボタン (番号は 10000 + 項目 * 100 + sub。sub 0..3 は [--] [-] [+] [++]、10 + i は名前 i)。
- `EditorSpec`: 開始点の文字。
- `item_name`: 項目 k の名前 item を line に足す。
- `editor_spec`: 値から開始点の文字を作る (既定の値の項目は書かない。何も無ければ最初の項目を書く)。
- `field_label`: 項目の名前 (と数なら値) の行。
- `item_width`: 名前のボタンの幅 (文字の数から見積もる)。
- `editor_paint_in`: editor を (left, top) から幅 width に描く (開発ウィンドウの inspector の start のページ)。
- 先に高さを見積もる (名前のボタンが折り返す行の数)。
- 今の開始点 (per 文字ずつ折り返す)。
- `small_button`: 小さい文字のボタン (editor の名前)。
- `editor_rows`: 項目 k が使う行の数 (名前のボタンは幅 span で折り返す)。

## engine/kizu/engine/emit.kizu

- browser binding の共通部分: 1 フレームの出力 (frame.kizu) を extern の呼び出しで Web の host (engine/web/host.js) に渡す。 ゲームの browser binding は app_emit でこれを呼ぶ。binding 層なので unsafe を使い、Luau には変換しない (Roblox の host は Frame の table をそのまま読む)。
- `emit_frame`: 描画コマンドとカメラ (draw_* / set_camera)、重ね描き (set_grid / draw_overlay)、音 (play_sound / set_music / set_sound_speed / set_loop)、ポインタの形 (set_cursor・set_cursor_picture)、知らせ (give_note) を渡し、送出済み (`frame_delivered`) にする。すでに送出済みのフレームでは効果音・`cut`・知らせを再送しない (BGM の継続状態と描画はそのまま送る)。
- ポインタの形 (`Frame.cursor`・`set_cursor_image`): `frame.cursor` は 0 ふつう・1 指。`set_cursor_image(&var frame, 画像の番号, 熱い点 x, y, 倍率)` はゲームの絵 (Assets の images) をカーソルにする (熱い点は絵の画素、倍率 1..8 は近い画素で拡大。`clear_frame` で戻るので毎フレーム出す)。Web は倍にした絵の data URL を CSS の `cursor: url(...) x y` に (絵と倍率ごとに 1 度作る)、Mac は `NSCursor` (`canvas_cursor`。ポインタが舞台の上にある間だけ set する。指も `pointingHandCursor`)、Windows は GDI+ で倍にした絵から `CreateIconIndirect` で作り、ウィンドウの class のカーソルにする (`win_canvas_cursor`。256 画素まで。指は IDC_HAND)。どちらも形が変わった時だけ作り直す。Roblox は画面に重ねる絵を描かないので、まだ。
- `heap_box<T>(address)`: `heap_zeroed` で取った場所を `mem::Box<T>` として借りる。binding は `held.borrow_mut()` をゲームの関数に渡し、終わったら `mem::leak` で場所を残す (App は消さない)。`unsafe p.*` で値を取り出して後で書き戻す形は、呼ぶたびに App を丸ごと 2 回写す: hello の App で、イベント 1 つ・1 コマ・送り出しの 3 回を合わせて 0.27 ms が 0.025 ms になった (Node の wasm、中央値)。場所も中身の並びも変わらないので、前の形の binding もそのまま動く。
- `emit_text`: 文言の表の 1 つ (host が始めに番号の順に全部受け取り、言語ごとの表を作る)。
- `emit_sound_name`: 音の名前の表の 1 つ (kind 0 は効果音、1 は BGM)。
- `web_set_pcm`・`web_set_pcm_array`・`web_clear_pcm`: ステレオ PCM (`[]f64` インタリーブまたは `&array::Array<f64>`) を `pcm_begin` / `pcm_chunk` / `pcm_end` (1024 float = 4096 byte ずつのチャンク) で Web host (`engine/web/pcm-audio.js`) の動的スロット (0..15) へ転送・解放する。`[]f64` は `-1.0..1.0` にクランプし NaN は `0.0` にする。
- `web_push_pcm_stream`・`mac_push_pcm_stream`・`win_push_pcm_stream`: 毎フレーム生成した短いステレオ PCM (`[]f32` インタリーブ) を既存スロット (0..15) へ追記し、ギャップレスに連続再生する。Web は `AudioBufferSourceNode` の時刻連結 (遅延上限 140ms・再開フェードイン 32 サンプル)、Mac は `AVAudioPlayerNode` の 8 枠リング、Windows は XAudio2 `SubmitSourceBuffer` の 8 枠リングで過遅延を防ぎ、ミュート・音量 (`pcm_volume`)・`clear`・`stop` を既存スロットと共有する。

## engine/kizu/engine/measure.kizu (字の幅)

字の幅をゲームのロジックから測る。文の中身は host だけが持つ (3 つ目からの言語はファイル) ので、host が書体のファイルの
送り幅 (cmap と hmtx) に合字と字詰めを入れて (下の「合字と字詰め」) 文言ごとの幅を作ってイベントで渡し、ゲームは `TextWidths` に貯めて引く。
どの host も同じ整数を作る (Mac・Windows・headless は `font_widths.kizu`・`mac_measure.kizu`、Web は `engine/web/font-widths.js`、
Roblox は `engine/roblox/src/Widths.luau`。`engine/tests/text_width.py` が同じ書体と文言で比べる)。

- ゲームで文字幅を使う場合は App に `widths: engine::TextWidths` (`new_text_widths()`) を持ち、`app_event` の始めで `measure_event(var app.widths, kind, a, b, c)` に渡す (true なら使った)。headless の shot・layout・clip・play は `app_frame` の前に `measure_widths(var app.widths, words, assets)` で同じ表を入れる。hello のように layout の検査だけで使う場合は、その場で表を作って `layout_report_widths` に渡す。
- `text_width(&w, 文言, 大きさ, 書体)`: 埋める印 (`{0}`・`{name}`) を除いた幅。`measure_text(&w, o, i)`: 積んだ字 i の、埋めた値・書体・大きさ込みの幅 (入る幅で縮める前)。`number_width`: 数だけの幅。`fit_size(幅, 大きさ, 入る幅)`: 入る幅に収める大きさ。幅は舞台の単位。
- 表: `widths` は書体ごとに文言の番号 0..4095 (`max_measured_texts()`) の「大きさ 1000 の時の幅 + 1」(u16。0 は無い、65534 で頭打ち)、`glyphs` は書体ごとの ASCII 32..127 の幅 (埋める数と生の文字を測る)、`shape_codes` は全部の文言の埋める印 (番号 0..4 か name・`,`・`0N`・`eN` を 14 bit で。描く時に埋める全部を出てくる順に) を `max_text_shapes()` (4096) 個まで並べ、文言ごとに `shape_from`・`shape_count` で引く。1 つの文言の印の数に上限は無い。送られていない書体の番号は番号 0 で測る。ASCII の外の生の字と、書体に無い字は見積もり (空白 0.3・U+0800 より前 0.6・ほか 1.0)。改行のある文言は一番広い行に埋めた値を足す (見積もり)。
- 上限を 4096 個にし、表を固定の大きさの配列のままにしたのは、App をその場で作るようになって (`init_app`・`heap_zeroed`) 表の大きさが wasm の 8MB の shadow stack に効かなくなり、残る重さが Mac・Windows の main thread の 16MB の stack に載る App そのものだけだから。表は文言 1 つあたり 17 バイト (書体 4 つの幅 u16・`units`・`shape_from`・`shape_count`・`break_from` の u16・`break_count` の u8) で、2048 個の 70,448 バイトから 4096 個の 105,272 バイトになる (hello の App は約 1.09MB)。ゲームごとに上限を選ぶ形 (型の引数や長さを持つ配列) は、上限の手前のゲームに要らない配線を増やすので取らない。値は u16 (65534 で頭打ち) のまま。印 (`max_text_shapes()`) と区切り (`max_text_breaks()`) の数は文言の数と別に数える。
- 上限を超える文言: host は表を空にするイベントの c に文言の数 (`GameTexts` の `count`。0 は数えない) を入れて送り、`measured_texts_lost(&w)` が上限を超えた数を返す (超えた文言の幅は 0)。host は警告を出し (Mac・Windows・headless は print、Web は console.warn、Roblox は warn)、`layout_report_widths` が `layout texts-over count=<数> max=<上限>` を出すので、`verify` の layout の段 (`tools/layout.py`) で落ちる。
- イベント: `event_text_shape` (33) の a = -1 が表を空にする (b は言語の番号 + 1024 × 後に続く幅のイベントの数 (`measure_start_value`。言語は数の区切りに使う。続く数が 0 なら空にした時に揃ったとする)、c は文言の数)、a >= 0 は文言 a の印を 3 つずつ足す (b に 1 つ目と 2 つ目、c に 3 つ目。0 は無い印。4 つ目からは同じ文言の次のイベント。host は 1 つの文言の分を続けて送る)。並べる所が尽きた印と、ほかの文言を挟んで送られた印は落として `text_shapes_lost(&w)` に数え (その文言は短く測る)、host は送る印の数が上限を超えたら警告を出す (Mac・Windows・headless は print、Web は console.warn、Roblox は warn)。`event_text_width` (32) は a = 書体、b = 文言の番号 (負なら -字の番号)、c = 幅 (65534 で頭打ち) + 65536 × 字数の印 (文言の時だけ。下の `set_break_middle`)。host は始めと言語を替えた時に、全部の書体と文言の分を送る。
- `set_break_middle` の字 (下の overlay.kizu) は、分けた後の長い方の行の幅を返す。文の中身はゲームに無いので、host が文言ごとに本文の区切り (`wrap.kizu` の `template_breaks`。Web は overlay.js の `templateBreaks`) を `event_text_break` (35) で送る: a = 文言 + 4096 (`max_measured_texts()`) × (区切りの番号 + 32 × 書体)、b = 区切りの前の字数 + 2048 × 後ろの字数 + 4194304 × 前にある埋める印の数、c = 前の行の本文の幅 (読点まで) + 65536 × 消す空白の数。埋める印の無い文言は分ける 1 つだけ (分けないなら送らない)、ある文言は全部 (32 まで) を送り、ゲームが埋めた値の字数 (数は字の数、`arg_text`・`{name}` はその文言の字数。`event_text_width` の c の上に `字数 + 16384 × 改行がある` で来る) を足して同じ規則で選ぶ。2 行目の幅は「文言の幅 − 前の幅 − 空白の幅 × 数」に後ろの埋めた値の幅を足す (区切りの前後の字詰めは数えない)。区切りは `max_text_breaks()` (2048) 個まで並べ、尽きたら `text_breaks_lost(&w)` に数える (その文言は分けずに測る)。送らない host (Roblox) の字は分けずに測る。
- `measure_lines(&w, o, i)` (#194。`text_lines.kizu`): 字 i を今の分け方・幅・大きさで並べた時の行の数。文の中身はゲームに無いので、host が文言ごとの「並び」を `event_text_pieces` (37) で送る: a = 文言 + 4096 × k、b と c = k 番目と k + 1 番目の印 (0 は無い)。印は u32 で、上の 4 bit が種類 (1 = ASCII の書記素 4 つまで (7 bit ずつ)、2 = 同じ種類の ASCII でない書記素の続き (5 bit の種類 (U+0800 より前・幅の広い字・行頭に来ない字・行末に来ない字・読点) と 23 bit の数)、3 = 埋める印、4 = `{icon:}` (幅)、5・6・7 = `{ruby:親:読み}` の親の始め・読みの始め・終わり)。並びは書体に依らない (ASCII の字は `glyphs` の表、ほかの字は見積もりの幅を使う。下の overlay.kizu の `set_wrap_mode`) ので、書体の数に関わらず文言ごとに 1 つ。`pieces` (`max_text_pieces()` = 32768 個、128KB) に並べ、尽きたら `text_pieces_lost(&w)` に数え、host が print・console.warn する (その文言は `measure_text` の幅を箱の幅で割った見積もり)。ASCII は 1 つの印に 4 字、日本語は同じ種類の字の続きで 1 つなので、文の UTF-8 のバイト数より少ない。`TextWidths` は 105,272 バイトから 252,752 バイトになる (hello の App は約 1.24MB。Mac・Windows の main thread の 16MB の stack と、`heap_zeroed` の上の wasm の App に載る)。使わないゲームの描く物は変わらない (並びは `measure_event` が受けて持つだけ)。Roblox の `Widths.luau` は送らない (`measure_lines` は見積もり)。
- 同梱しない書体 (`system_font`) は見積もり (layout の検査と同じ)。どの host も同じ数になるが、host の既定の書体とは幅が違う。
- 合字と字詰め: 描く側 (Mac の CoreText・Web の canvas・Windows の GDI+ の `GdipAddPathString`) は合字と字詰めを入れて描くので、測る時も同じに数える。文言を「埋める印・`{icon:}`・改行・書体に無い字」で切った字の列ごとに、GSUB の `liga`・`rlig` の feature が指す lookup の合字 (type 4。extension の 7 も) を lookup の番号の順に前から入れ、そのあと隣り合う字の組に GPOS の `kern` の lookup (type 2 の PairPos の format 1・2。extension の 9 も) の値 (1 つ目と 2 つ目の字の XAdvance) を足す。GPOS に kern が無ければ古い `kern` 表 (format 0 の横の組) を引く。2 つ目の字に値がある組 (valueFormat2 が 0 でない) が当たると、その lookup では次の組を飛ばす (HarfBuzz と同じ)。feature はどの script の物も使い (lookup の番号で重ねない)、lookupFlag (印を飛ばす等) と、ほかの feature (`calt`・`ccmp` など) は見ない。どちらも 32 lookup まで。
- CJK の字 (U+2E80 から) が入る組は詰めない。Chrome は文の中の日本語を詰めない (CoreText は、かなに字詰めのある書体 (Noto Sans CJK・ヒラギノなど) ではかなの組も詰める) ので、日本語の幅は今までどおり送り幅の和にする。Mac ではそういう書体の日本語を少し (組あたり 0.03〜0.04 em) 狭く描くが、はみ出す向きではない。
- 埋める値 (`{0}` など) と ASCII の外の生の字は今までどおり字ごとの幅の和 (`glyphs` の表) で、字詰めは入れない。

## engine/kizu/engine/font_widths.kizu・mac_measure.kizu

- `read_metrics`: 書体のファイル (ttf・otf・ttc の 1 つ目) の head・hhea・hmtx・cmap (format 12 か 4) と、字詰め (GPOS の kern の lookup か古い kern 表) と合字 (GSUB の liga・rlig の lookup) を探す。`font_advance` は字の送り幅 (書体の単位)、`template_width` は文言の幅 (埋める印を飛ばし、`{icon:}` は絵の縦横比に倍率を掛けた幅、書体に無い字は見積もり。字の列 (`Widther`) を貯め、切れ目で合字と字詰めを入れて (`flush_run`) 書体の単位で足し、最後に 1 度だけ丸める)。`shaped_width` は埋めた後の 1 行の幅 (大きさ 1000 の時。書体に無い字か改行があれば -1)。
- `measure_words(&words, &assets, &var queue)`: 今の言語の全部の書体と文言の幅のイベントを `MeasureQueue` に積む (書体のファイルはその時に読んで放す。`{icon:}` の絵の縦横比は PNG の頭から)。`mac_begin`・`win_begin` が始めと言語・アセットを替えた時に積み、`measure_widths` は App の表へ直に入れる (`measure_apply`)。試験は `measure_begin`・`measure_font_metrics` (書体ごと)・`measure_end` で書体の寸法から積む。
- 送り方 (#189): `MeasureQueue` は `realloc` で伸ばす heap の列 (1 つ 32 バイト。尽きることは無く、取れなかった数は `measure_queue_lost` と print)。`mac_begin`・`win_begin` は最後に `measure_send` で、そのフレームの `Events` (10240 個) の空きの分だけを渡し、残りは次のフレームに回す。文言が少ないゲームは今までどおり始めのフレームで全部届く。文言 4096 個・書体 4 つでは幅だけで 16384 個あり、`Events` を大きくすると Mac・Windows の main thread の 16MB の stack に載る `Mac`・`Win` (`events` と `raw` の 2 つ) と、値で作る時の一時領域が膨らむので、`Events` は今の大きさのまま。ゲームの App が受ける道 (`app_event` → `measure_event`) も変えない。
- 分けて届く間: 表を空にするイベントが続く数を持ち、`TextWidths` の `pending` がそれを数え、全部が届いた時に `text_measured` を true にする (届いている途中の表で測った幅は 0 か短い。`layout` の検査と、`text_measured` で見積もりに替える所は途中の表を使わない)。続く数が揃うまでのフレームは、文言 2800 個・書体 3 つで 1 フレーム (2 フレームで届く)。Web (`sendWidths`) も同じ数を入れて一度に送り (Events の上限は無い)、Roblox は送らない (0 で、空にした時に揃う)。`engine/tests/text_width.py` の crowded が、文言 2800 個・書体 3 つの event を Mac の host と同じく `Events` に分けて渡し、印の形まで届くこと・一度に入れた表と同じ幅・node の `sendWidths` と同じ event を確かめる (`--windows` で Windows 機でも)。`engine/tests/measure_host/windows.py` は同じ文言と書体を Windows 機の本物の host (`win_begin`。タスク スケジューラでログオン中の画面に窓を出し、揃ってから 30 フレームで閉じる) で受け、2 フレーム以上に分けて届いた表の幅が Mac の headless (`measure_widths`) と同じかを見る。

## engine/kizu/engine/frame.kizu

- `Frame`: 次の説明

```text
1 フレームの出力: 3D の描画コマンドとカメラ (scene)、画面に重ねる 2D (overlay)、音 (sound)、host への知らせ (notes)、
ポインタの形 (cursor: 0 ふつう、1 押せる物の上)。ゲームの App はこれを 1 つ持ち、host はフレームの後に読む。
効果音と知らせは、フレームの間に来た入力 (タップの音など) の分も入る。host がフレームを読み終えた後、次の入力か
フレームが来た時に空にする (open_frame)。scene と overlay はフレームごとに描き直す。
```

- `open_frame`: 入力かフレームを受け取る前に呼ぶ。前のフレームが閉じているか送出済みであれば、効果音・`cut`・知らせを空にする (`open_sound`・`open_notes`)。
- `close_frame`: フレームを作り終えた印 (`sent = true`) を Frame・Sound・Notes に付ける (host が読む)。
- `frame_delivered`: host への送出が終わった印 (`sent = true`・`delivered = true`) を Frame・Sound・Notes に付ける。同じフレームが再び送出されてもワンショット出力を再送せず、次のフレームの `open_frame`・`clear_frame`・`play`・`cut_music`・`note` で自動的に空になる。
- `clear_frame`: 描き直す前に `open_frame` で前フレームのワンショットを片付け、描画コマンドを空にする。overlay は `clear_overlay(&var frame.overlay)` で空にする (`frame.overlay.count = 0` と書くと、kizu は代入のたびに Overlay を丸ごとスタックへ複写し、wasm の 8MB のスタックを使い切りかけていた)。
- `reset_frame`: 置いてある Frame を `new_frame()` と同じ値にその場で戻す。Overlay と Notes は `reset_overlay`・`reset_notes` が要素ごとに 0 を書き (配列のリテラルを作らないので stack を使わない)、Scene (約 100KB) と Sound は値で入れ直す。Overlay・Notes に field を足したら、`new_*` と `reset_*` の両方に書く (`engine/tests/wasm_stack` が同じ値かを比べる)。

### wasm の stack (大きな App を作る)

kizu の wasm (v0.6.0〜v0.8.0) は、値を返す関数の中で配列・struct のリテラルと呼んだ関数の返り値をそれぞれ別の一時領域に取り、`--opt` では呼ばれた関数の frame も足す。`new_overlay` は Overlay の 2 倍、`new_frame` は Frame の 2 倍を取り、App を値で作ると `app_new` → `new_app` → `new_frame` → `new_overlay` が重なって 8MB の shadow stack を超える (`unreachable` で止まる)。native でも同じ形で一時領域を取るので、大きな App を値で作ると OS の既定の 8MB の stack を超えることがある (desktop の binding は今も `new_app` で値を作る)。そのため Mac の .app と Windows の exe は、main thread の stack を 16MB (`kega.json` の `stack_mb` で増やせる) にして作る (`tools/mac_stack.py`・`tools/win_pe.py`)。kizu の側は kizu-lang/kizu#2131 (返す値をその場に組み立てる)。直った版に上げても、`init_app` の形はそのまま使える。
そこで App は値で作らずに、host の binding が `heap_zeroed(mem::size_of<game::App>())` (`emit.kizu`。0 で埋めた領域を取って返す) の上で `game::init_app(&var app, ...)` にその場で埋めさせる。`init_app` は全部の field を書き、大きな部品は `reset_frame` などで埋める (ゲームの大きな配列も `app.big = [N]T{}` ではなく要素ごとに 0 を書く)。`new_app` は 0 の値で App を作って `init_app` を呼ぶだけにし、値はいつも `init_app` の 1 か所に書く (Luau と headless は `new_app` を使う)。App は copy data だけを持つので、0 の byte を App として読んでよい。
作った後の `app_event`・`app_frame`・`app_emit` なども、App を値で取り出さずに `heap_box` で借りて渡す (emit.kizu の `heap_box`)。写しの時間と、写しを置く stack の両方が要らなくなる。
`verify` の予算 `wasm_stack_kb` (`tools/wasm_stack.py`) は、`--opt` の wat から関数ごとの frame と export からの最も深い経路を出し、上限 (既定は kizu の上限の 3/4) を超えたら経路を出して落とす。`python3 tools/wasm_stack.py <app.wat>` で export ごとの深さと frame の大きい関数を見る。

## engine/kizu/engine/input.kizu

- `event_key`: 次の説明

```text
host からロジックへの入力。host は毎フレーム、起きた入力を event (種類と数 3 つ) で順に渡してから、
経過時間 (マイクロ秒) でフレームを進める。どのゲームでも同じ形で、何を意味するかはゲームが決める。
画面の座標は「舞台の高さを 1000」にした単位で、左上が (0, 0)、右下が (aspect, 1000)。aspect は
舞台の幅を同じ単位で数えたもの (16:9 なら 1778)。
```

- `event_key`: キーを押した (a はキーの番号: key_*、b は Shift を押していれば 1、Alt (Mac は ⌥) なら 2、Ctrl なら 4、Meta (Mac は ⌘、Windows は Windows キー) なら 8 を足した数。`key_has_shift(b)`・`key_has_alt(b)`・`key_has_ctrl(b)`・`key_has_meta(b)` で読み、やり直しなどのショートカットは Ctrl か Meta の `key_has_primary(b)` で見る)。Ctrl・Meta だけを押しても届かない。`key_f11` は Mac・Windows だけに届く (Web はブラウザが自分の全画面に使うので送らない)。Windows の Alt+Enter は WM_SYSKEYDOWN で来るので、Enter だけ通す。
- Web の `bindKeyboard`: Ctrl・Meta と Z・Y だけは、ゲームに渡すときにブラウザの既定の動きを止める (Safari の ⌘Z は閉じたタブを戻し、Chrome の ⌘Y は履歴を開く)。コピー・再読み込み・タブの操作などはブラウザに残す。macOS のブラウザは ⌘ を押している間に離したキーの keyup を送らないので、⌘ と一緒に押したキーは ⌘ を離した時に離したことにする (検査は `engine/tests/host_notes.mjs`)。
- `event_button`: 画面のボタンを押した (a はゲームが UI コマンドに付けたボタンの番号)。
- `event_pointer_move`: ポインタ (マウス・指) が動いた。a, b は画面の座標、c は押している間 1 (ボタンの上で押した指が動いても 1 なので、「押さずに動いたらマウス」と推測しなくてよい)。
- `event_pointer_kind`: ポインタの種類が変わった (a は `pointer_kind_mouse`・`pointer_kind_touch`・`pointer_kind_pen`)。Web は `PointerEvent.pointerType`、Roblox は `UserInputType`、Mac・Windows は始めに 1 度マウスと送る。Web は、指が主の端末 (`matchMedia` の `(hover: none)` と `(pointer: coarse)` がどちらも真) なら、最初のコマより前に 1 度、指と送る (`?at`・`?record` でも同じ。`?verify` の App と、App を作り直す `?dev` には送らず、次に触った時に届く)。送った種類は覚えていて、同じ種類を 2 度送らない (`createPointerKind`。検査は `engine/tests/pointer_kind.mjs` と、本物のブラウザの `engine/tests/stage_pixels/web.py`)。ゲームは `PointerKind` に `pointer_kind_event` で入れ、`pointer_is_touch` で読む。
- `event_mesh_state`: Web で後から読む模型 (`start` の `first` に書かない物) が描けるか (a は模型の番号、b は `mesh_state_coming` これから届く / `mesh_state_ready` 描ける / `mesh_state_missing` 読めなかった)。届かない番号は描けると決めてあるので、全部を読んでから始める Mac・Windows と `?record`・`?at`・`?verify` は何も送らず、ゲームに host ごとの分岐は要らない。Web は App を作った続き (最初のコマより前) に後から読む番号を全部「これから届く」と送り (`tellMeshes`)、読み終えて `wear` で着る形も組み直した後に「描ける」、束でも 1 つずつの GLB でも読めなければ「読めなかった」を送る (`settleMesh`)。`?dev` が App を作り直した時は、まだ描けない番号だけを送り直す。届く時刻は回線で変わるので、`?dev` の入力の記録には残さない。検査は `engine/tests/web_boot/later.cjs`。
- `event_touch_down`・`event_touch_move`・`event_touch_up` (40..42) と `max_touches` (8): 指ごとのタッチ入力 (a x、b y、c 指スロット 0..7)。Web host (`createTouchSlots`) が `pointerType === "touch"` の `pointerId` を最小空きスロットへ決定的に割り当て、既存の単一ポインタ `event_pointer_*` と並行して送る。フォーカス喪失時は `clear()` で残っている指をすべて離す。
- `event_pointer_down`: ポインタを押した (タップ)。a, b は画面の座標。
- `event_pointer_leave`: ポインタが舞台の外へ出た。
- `event_key_up`: キーを離した (a はキーの番号)。押し続けるキーで遊ぶゲームが使う。
- `event_pointer_up`: ポインタを離した (a, b は画面の座標、c はボタン)。`event_pointer_down` の c も同じ。Web・Mac・Windows は `pointer_main()` (左 0)・`pointer_middle()` (中 1、ホイールクリック)・`pointer_second()` (右 2) を区別する。Web は舞台上の中クリックでブラウザの自動スクロールを抑える。
- 押した・離した合図の順はどの host も同じ: 押した時に `event_pointer_move` (その位置) を送り、ボタンの上なら `event_button`、ほかは `event_pointer_down`。中クリックはボタンの上でも `event_pointer_down` を送る。離した時は (ボタンの上でも) `event_pointer_up`。押している間の動きは `event_pointer_move`。Roblox はボタンを GUI の `MouseButton1Down` で受け (押した時)、離した合図と動きは `UserInputService` の `InputEnded`・`InputChanged` で、GUI の上でも送る。
- `event_wheel`: ホイール (a は向き: 1 か -1)。
- `event_look`: 捕捉している間のポインタの動いた量 (a 横・b 縦。高さ 1000 の単位)。
- `event_capture`: ポインタを捕まえた (a = 1)・外れた (a = 0)。捕まえるのは知らせ `note_capture` で頼む (`feature_capture` のある host だけ)。
- `event_load`: 保存してあった値を読んだ (a は場所の番号、b は値)。host は始めに全部渡す。
- `event_save_result`: `note_save` の書き込み結果 (a は `save_result_ok()` = 0 成功 / `save_result_failed()` = 1 失敗、b はそのフレームで最初に出た有効な場所の番号、c は有効な `note_save` の件数)。失敗したフレームの値は host のメモリへ残さない (巻き戻す) ので、同じ値での再試行が効き、別の場所の保存に失敗した値が混ざらない。Mac・Windows・Web は書き込みの直後に返し、Roblox は DataStore へ書き出した時 (または読めず書き込めない時・値が変わらない時) に返す。
- `event_body`: host の物理で動く体 (Roblox のアバターなど) のいまの位置。a, b, c は mm。
- `event_aspect`: 舞台の幅 (a: 高さを 1000 とした単位)。大きさが変わった時に渡す。
- `event_detail`: 細かい飾りの量 (a: 1 少なめ、2 全部)。重い host は始めに 1 を渡す。
- `event_feature`: host にできること (a: feature_* の和)。始めに渡す。
- `event_pad_down`・`event_pad_up`: ゲームパッドのボタンを押した・離した (a はボタンの番号: pad_*、b はパッドの番号 0..3)。
- `event_pad_axis`: スティックの軸が変わった (a は軸: `pad_left_x`・`pad_left_y`・`pad_right_x`・`pad_right_y`、b は -1000..1000 で右と下が +、c はパッドの番号)。中心の 200 (半径) は 0、値は 50 ずつに丸める (変わった時だけ渡すので、細かい揺れで event が溢れない)。
- `event_language`: 今の言語の番号 (`languages.kizu`。`language_ja` 1・`language_en` 2・`language_zh_cn` 3・`language_zh_tw` 4・`language_ko` 5・`language_de` 6・`language_es` 7・`language_fr` 8・`language_pl` 9・`language_pt_br` 10・`language_ru` 11・`language_it` 12・`language_tr` 13・`language_uk` 14・`language_th` 15・`language_vi` 16)。host は始めた時と、知らせ `note_language` で替えた後に送る (Mac・Windows は `mac_use_texts`・`win_use_texts` (か `*_use_languages`) を呼んだ時だけ。Roblox も送る)。設定の画面で今の言語を見せるのに使う。
- `event_fullscreen`: 全画面か (a = 1 全画面・0 ウィンドウ)。host は始めた時と、変わった時 (知らせ `note_fullscreen` でも、プレイヤーが OS の操作で替えても) に送る。設定の画面で今の形を見せるのに使う。
- `event_window_size`: ウィンドウの中の大きさ (a 幅・b 高さ。OS の論理の大きさ: Mac は point、Windows は 96 dpi の画素)。Mac・Windows は始めた時と、変わった時 (知らせ `note_window_size` でも、プレイヤーが端を引いても、全画面でも) に送る。
- `event_stage_pixels` (36): 舞台を描く画素 (a 幅・b 高さ。整数に丸める)。舞台の高さ 1000 の単位が b 画素に描かれる。host は始めた時と、変わった時 (端を引いた・全画面・画面の拡大率が変わった) に送り、同じ値は送らない。Mac は舞台の point × `backingScaleFactor`、Windows は DPI の拡大を掛けた物理の画素 (クライアントの中の舞台。最小化の間は送らない)、Web は重ねる 2D の canvas の大きさ (舞台の CSS の大きさ × `min(devicePixelRatio, 上限)`。上限は `start` の `maxPixelRatio` (1..4、既定 2) で、3D の canvas・後処理・重ねる 2D に同じ比を使う。`?record`・`?verify` は録画の大きさ (既定 1280×720・`?size=`))、Roblox は `ViewportSize` (GUI の画素)。headless の shot・layout・play で使うゲームは、その大きさ (shot は `stage_pixels_width()`・`stage_pixels_height()` の 1280×720) をゲームの binding が送る。
  - 窓ではなく舞台の画素にしたのは、Mac・Windows の舞台は 16:9 のまま窓の中に置き (余りは黒)、字を塗るのも舞台の大きさの canvas だから (同じ窓でも縦長なら舞台は窓より低い)。`event_window_size` は OS の論理の大きさのまま残す (窓の大きさを替える設定はこちらを使う)。
  - 再現性: 入力の 1 つとして `app_event` に届くだけなので、ゲームが行の分け方などに使う時は、ほかの入力と同じく受けた値で決める (headless の `app` の台本・`./kega play` の `pixels <幅> <高さ>`・Web の録画は同じ値を流すので、native と wasm と Luau で同じ結果になる)。遊びの結果を変える使い方をするなら、ゲームの入力の列に残す。受けないゲームは何も変わらない。
- `stage_pixels_width`・`stage_pixels_height`: headless (shot の 1280×720) の舞台の画素。
- `event_pad_connect`: パッドをつないだ・外した (a はパッドの番号、b は 1 つないだ・0 外した、c は種類: `pad_kind_xbox`・`pad_kind_playstation`・`pad_kind_nintendo`・`pad_kind_unknown`。ボタンの案内の画像を選ぶため)。外れる時は、押していたボタンの up と 0 に戻った軸を先に渡す。
- `event_is_pad`: パッドの event か (画面の案内を最後に触った入力 (キーかパッドか) に合わせる時に使う)。
- `pad_a` ほか: ボタンの番号は Web の Gamepad API の standard mapping と同じ (位置で決まる: 0 は下の面のボタン (Xbox の A・PlayStation の ×・Nintendo の B)、1 右、2 左、3 上、4/5 肩、6/7 トリガー (半分より押したら押した)、8 select、9 start、10/11 スティックの押し込み、12..15 十字キーの上下左右、16 home)。
- 再現性: パッドの入力も host が event で渡すだけなので、ゲームがキーと同じく入力の列に入れれば、リプレイで同じ結果になる。
- `feature_share`: 共有の画面を開ける (Web の SNS への共有など)。
- `feature_image`: 画面を画像にして渡せる (画像を保存)。
- `feature_pcm_audio`: 動的 PCM バッファ再生 (1024) に対応している (Mac・Windows・Web。`?record`・`?at`・`?verify` と Roblox・headless では立てない)。
- `feature_photo` (4096)・`event_photo` (31): 3D の画面の小さな絵を撮れる・撮れたか (`photos.kizu`)。
- `feature_view` (16384): 2 つ目のカメラの絵を描ける (`views.kizu`。Mac・Windows・3D を描く Web)。
- `feature_max_fps` (8192): 最大フレームレートを守れる (`note_max_fps`。`frame_pace.kizu`)。Mac・Windows はいつも、Web は `?record`・`?at`・`?verify` を除いて立てる。Roblox と headless は立てない。ゲームはこれを見て設定の項目を出すかを決める。
- `event_music` (38): 鳴っている BGM (a = 曲の番号、鳴っていなければ -1。b = 土台の層の中の位置 ms、c = 0)。`watch_music` を呼んだゲームにだけ送る (`music_clock.kizu`)。
- `feature_rumble`: コントローラーを振動させられる (2048。`note_rumble`)。host が振動の口を持つ時に立てる: Windows は `XInputSetState` が取れた時、Mac は GCController に `haptics` があり CoreHaptics を読めた時 (macOS 11 から)、Web は `Gamepad.prototype` に `vibrationActuator` がある時 (`?record`・`?at`・`?verify` を除く)、Roblox はいつも。headless は立てない。つないだパッド自体に振動が無いかは分からない (その時は host が何もしない) ので、ゲームはこれを見て設定の項目 (振動のオン・オフ) を出すかを決める。
- `event_pcm_state`: 動的 PCM スロットの再生状態 (a スロット番号 0..15、b 現在位置 ms、c 1 再生中・0 一時停止/停止)。再生中は毎フレーム、それ以外は位置や再生状態が変わった時だけ届く (未使用スロットは送らない)。
- `key_backspace`: キーの番号。文字と数字のキーは ASCII の大文字・数字と同じ番号 (key_letter / key_digit)。
- `key_delete`: Delete キー (Mac は fn+Delete も)。Windows の VK_DELETE は 46 で `key_period` と重なるので、どの host も 127 に直して渡す。
- `key_digit`: 数字のキー (0..9)。
- `key_letter`: 文字のキー ("A" なら 0)。
- `key_period`: 記号のキー: 打った文字の ASCII (33..126 の英数字以外) をそのまま渡す。キー配列によらない。 矢印の番号と重なる 37..40 (% & ' () は渡さない。よく使うものは名前を付けておく。

## engine/kizu/engine/lines.kizu

- `Lines`: 文言をつないだ文章 (共有の文など)。1 つずつ「文言の番号 text を name (別の文言の番号) と a b c で埋めたもの」で、 host は順につなぎ、newline の後で改行する。
- `add_line`: 1 つ足す (24 を超えた分は捨てる)。

## engine/kizu/engine/mac_audio.kizu

-  次の説明

```text
Mac の効果音。アセットのルートの audio の <名前>.wav (無ければ <名前>.mp3) を ExtAudioFile で 44100Hz・2ch の PCM に読み (アセットのルートは mac_assets.kizu)、AVAudioEngine で鳴らす。声は全部の音で 32 (AVAudioPlayerNode → AVAudioUnitVarispeed → 速さの mixer) で、順に使う。
高さ (pitch) は varispeed の rate (速さと一緒に高さが変わる。Web の playbackRate・Roblox の PlaybackSpeed と同じ)。出力の機器が変わると engine が止まるので、鳴らす前に動かし直す。binding 層なので Luau には変換しない。
音の道 (`open_voices` が 1 度だけ作る): 効果音の声 32・ループの声 8 → 速さの mixer、BGM の player 16 → BGM の mixer → AVAudioUnitVarispeed (rate) → 速さの mixer、速さの mixer → AVAudioUnitVarispeed (sound_speed) → main mixer。動的 PCM は main mixer に直につなぐ (速さを掛けない)。
BGM (`MacMusic`): `mac_use_music(&var mac, 曲の名前の関数, 数)` で曲の表を受ける (64 曲まで)。層の mp3 か wav を初めて鳴らす時に効果音と同じ形の PCM に読んで持ち (1 分の層で約 10 MB。読む間はそのコマが遅れる)、空いている player に `AVAudioPlayerNodeBufferLoops` で入れて回す。層は BGM の mixer の時刻 (どの player も同じ時刻を持つ) で同じ所から始め、毎フレーム層ごとの大きさを入れる。曲を替える時は、今の曲の層 0 の再生位置 (`playerTimeForNodeTime:`。曲の中の秒なので速さを変えてもずれない) から次の小節 (audio/manifest.json の bar) の頭を求めてその時刻に始め、古い曲を bar/8 を今の速さで割った秒で消す (`now` ならすぐ)。player を止める・入れると、次に描くまで描いた時刻が読めなくなるので、時刻と再生位置は先に読む。rate は varispeed の rate で、Web・Windows・Roblox と同じく高さも一緒に変わる。
全部の音の速さ (`sound_speed`): 速さの mixer の後の varispeed 1 つの rate を、`sound_speed_step` で毎フレーム寄せて入れる。効果音・ループ・BGM の全部がその手前にあるので、鳴っている音にもすぐ効き、声ごとの高さとは掛け算になる。
鳴っている BGM の位置 (`event_music`。`mac_music_poll`) は、層 0 の再生位置を曲の長さで割った余り。AVAudioUnitVarispeed は速さによらず約 1 ms しか先を読まないので、そのまま聞こえる位置になる (AVAudioUnitTimePitch は、実時間では bypass でも 4097 サンプル (93 ms) 遅れて出し、`latency` は 0 と答え、rate を変えると読む量も rate 通りにならない。offline 描画ではこの遅れが出ないので、BGM の道に遅れるノードを足す時は実時間で測る)。engine が止まっていて動かし直す時 (`run_engine`) は、BGM とループの声を忘れて頭から鳴らし直す: 止まる前に鳴っていた player は `isPlaying` のまま音を出さない。動かし直した直後のノードの時刻は止まる前の物なので (`stale`)、曲は次に描いた後のコマで時刻を指定して始める (時刻なしの `playAtTime:` は、動いている engine では層が 1 本ごとに描画 1 回分ずつずれる)。`mac.py` は offline 描画のほかに、音量 0 の実時間でも層のずれと鳴らし直しを見る。
```

- `load_sounds`: 音の表 (番号 0..count の名前を names で引く) を読む (`mac_use_assets` から)。
- initWithContentsOfFile:byReference: (alloc で持つので解放しない)。
- `play_sounds`: このフレームの効果音を鳴らす。先に速さを寄せて varispeed に入れ、`play_loops` を呼ぶ。
- `mac_music_frame`: このフレームの BGM (曲・層の大きさ・rate・替える時の小節合わせと消し方)。曲が無く鳴ってもいなければ engine を起こさない。
- `play_loops`: 繰り返しの効果音 (`loop_set`)。slot ごとに専用の声 (AVAudioPlayerNode → AVAudioUnitVarispeed、8 つ。`open_voices` が作る) を持ち、`sound_loops_step` の結果で始める (`scheduleBuffer:atTime:options:` に `AVAudioPlayerNodeBufferLoops`)・大きさと高さを入れる・止める。engine が止まっていて動かせない時は slot を忘れ、動いたら始め直す。
- 動的 PCM (`MacPcm`・`mac_audio_set_pcm` ほか): 16 スロット分のステレオ PCM を `AVAudioEngine` 上の専用 `AVAudioPlayerNode` と `AVAudioPCMBuffer` で鳴らす (静的効果音が 0 件でも `ensure_audio_engine` が遅延起動する)。途中位置からのシーク再生は残り区間をスライスバッファに詰めてスケジュールし、ループ時は続けて全体バッファを `AVAudioPlayerNodeBufferLoops` で積むことで切れ目なく回す。同じスロットへ再登録すると古いプレイヤーを止めバッファを解放して差し替え、サンプルレートが変わった時はノードを付け直す。再生位置は `playerTimeForNodeTime:` と単調時計 (`now()`) のフォールバックで求める。

## engine/kizu/engine/mac_gpu.kizu

-  次の説明

```text
3D の描画 (Metal)。engine の Scene (形・ライト・カメラ) を、Web の host (engine/web/look.js) と同じ見た目に近づけて描く:
空のグラデーション、夕方前の太陽と半球の光、空の映り込み、点のライト、霧、ACES のトーンマップ (露出 0.95)。
描く先は sRGB の変換をしない形 (BGRA8Unorm) で、shader が sRGB にして書く。重ねる 2D (mac_overlay) を canvas と同じく
sRGB のまま混ぜるため。
形は種類ごとに 1 つの形 (箱・ボール・円柱・輪) をインスタンスで並べる。Web と同じく不透明度は使わない (どれも不透明)。
影は太陽から見た深さの画像 (2048 x 2048、見ている所の周り 90 m 四方) で付ける。Web と同じく、発光の物は影を落とさず、
影を受けるのは箱だけ (Web では並べた箱だけが影を受ける)。
```

- `instance_floats`: インスタンス 1 つの float の数 (shader の Inst)。
- `vertex_floats`: 頂点 1 つの float の数 (位置と法線)。
- 形ごとの頂点の始まりと数 (block, ball, cylinder, ring)。
- `put`: 頂点を 1 つ書き、次の位置を返す。
- `quad`: 四角を 2 つの三角形で (p0 p1 p2 p3 は周りの順)。
- `box_mesh`: 1 辺 1 の箱 (中心が原点)。
- `ball_mesh`: 直径 1 の球 (横 16・縦 12 に分ける。Web の SphereGeometry(0.5, 16, 12) と同じ)。
- `cylinder_mesh`: x 軸に沿った長さ 1・直径 1 の円柱 (周りを 18 に分ける)。
- `ring_mesh`: xz 平面に寝た輪 (外の半径 0.5。内側の頂点は y を 1 にしてフラグを付け、shader が穴の大きさに縮める)。
- MTLBlendFactorOne 1、OneMinusSourceAlpha 5
- MTLPixelFormatDepth32Float
- `shadow_pipeline`: 影の深さだけを描く (色は描かない)。`cuts`・`leaves` が無ければ fragment を付けない: 画素を捨てる命令があるだけで、奥の画素を先に落とす GPU の仕組みが効かなくなる。メッシュの影は、カット面と溶ける部分だけ `mesh_caster`、切り抜きは `leaf_caster`、ほかは `solid_caster`。
- `mesh_lit<bumpy, cuts, rich>`: メッシュの面の色。式は 1 つで、部分に要らない計算を形の引数で落とす。`cuts` はカット面と溶ける部分 (画素を捨てるのはここだけ)、`rich` は細部・コードの PBR・塗膜・壁・法線と AO の画像・ゲームの材質。`bind_part` が部分ごとに `plain`・`solid`・`mesh`・`leaf`・`relief`・`glass` を選ぶ。日や明かりの計算を定数にしたり画像の読み出しを消したりはしない: GPU のコンパイラが掛け算の順を変え、画面の色が 1 段変わる画素が出た。
- `struct Place` (fragment の buffer 5): 置き方だけを `Part` から分けて読む。材質が同じ写しは `Part` を 1 つ書けばよく、細部や PBR のように面の色が置き方を読む部分は、写しごとに場所だけを替えて描く。
- `lens_frustum`: 明かりの行列から、円錐の外にあるメッシュを影の地図に描かないための形を作る。
- `depth_texture`: 深さの画像 (Depth32Float、GPU の中だけ。usage は MTLTextureUsage の和: 読む 1、描く先 4)。
- texture2DDescriptorWithPixelFormat:width:height:mipmapped:
- MTLStorageModePrivate
- `open_gpu`: 描く用意 (pixels は描く先のピクセルの形。BGRA8Unorm = 80)。
- MTLCompareFunctionLess 1, Always 7
- newBufferWithBytes:length:options: (MTLResourceStorageModeShared 0)
- `fit_depth`: 深さの画像を描く先の大きさに合わせる。
- `Camera`: 3D の行列と向き。
- 右 = 前 × 上 (上は +y)、カメラの上 = 右 × 前。
- `uniforms`: shader の Uni (float 72 個) を書く。
- view: 行は右・上・後ろ。proj は Metal の深さ 0..1。
- view_proj の行 (列優先で書く)。
- 太陽 (高さ 24 度、方位 215 度。Web と同じ)。
- `light_matrix`: 太陽から見た正射影 (Web の影のカメラと同じ: 見ている所の真上から太陽の向きへ 120 m、±45 m 四方、深さ 1..260 m)。
- `instance`: 形 i をインスタンス k に書く (shader の Inst)。
- R = Ry(yaw) Rx(pitch) Rz(roll) (three.js の Euler "YXZ")。
- `draw_scene`: 描く先 (target: MTLTexture、width x height ピクセル) の、舞台の場所 (ピクセル、左上から) に scene を描き、layer (舞台の大きさの 重ねる 2D の MTLTexture。無ければ 0) を重ねる。外は黒。then (CAMetalDrawable。無ければ 0) があれば見せる。 描き終わるまで待つ (インスタンスと重ねる 2D の buffer を次のフレームで書き換えるため)。
- `draw_scene_with`: draw_scene と同じだが、whole なら layer は描く先の全体の大きさ (開発ウィンドウ: 舞台の外のツールパネルも layer に描いてある)。
- `draw_scene_full`・4 段リングバッファ (`instances[4]`・`puff_buffer[4]`・`ov_shapes[4]`・`ov_quads[4]`): インスタンスは `[buffer contents]` へ直接詰めてスタックゼロ埋めを避け、3D 形状・メッシュが無いフレームは影と AO パスを省く。Metal の 2D overlay パス (`ov_shape*`・`ov_quad*`) と readback (`MTLBlitCommandEncoder` による BGRA 複写、または `bgra_to_i420` コンピュートシェーダによる BT.709 YUV420p 変換) を同じコマンドバッファに載せ、連続書き出し時は `waitUntilCompleted` せずに retained なコマンドバッファを返す。
- 形を種類ごとにまとめてインスタンスにする。
- MTLLoadActionClear 2、MTLStoreActionStore 1、DontCare 0
- drawPrimitives:vertexStart:vertexCount: (MTLPrimitiveTypeTriangle 3)

## engine/kizu/engine/pictures.kizu (模型どうしで絵を共有する)

- `.mesh` は絵を中に持つので、同じ絵を使う模型の数だけ同じ PNG が並ぶ。Mac (`load_meshes`) と Windows (`win_load_model`) は、読み込みの間だけ `Pictures` に「絵の指紋 → GPU の絵」を覚え、2 度目からは展開せずに同じ絵を指す。放す時は `win_release_models`・`release_models` が同じ絵を 1 度だけ放す。
- `picture_mark`: 大きさ・色の絵か数の絵か・全部のバイトから作る 64 bit の指紋。抜き取りでは、数画素だけ違う小さな絵を同じ物と取り違える。
- 検査は `engine/tests/pictures.py`。

## engine/kizu/engine/mac_meshes.kizu (メッシュをまとめて描く)

- `mesh_frame_build`: 1 コマに 1 度だけ、メッシュごとの行列・掛ける色・外接球・種類と、一緒に描ける組の番号を作る。太陽・目の前・真上・スポットの影、奥行きの下描き、本描きの全部が同じ行を読む (前はパスごとに全部のメッシュから計算し直していた)。
- `mesh_frame_take`: リングの枠ごとの共有 `MTLBuffer` から 256 byte 境界で切り出す。256 KB から始め、足りなければ倍の物を足して、その枠が次に回って来た時に大きい方だけを残す。描くごとに `setVertexBytes:`・`setFragmentBytes:` で `Part` の 1152 byte を 2 回ずつ写していたのをやめ、buffer が同じなら `setVertexBufferOffset:` で場所だけを替える。
- `Bound`: 今つないである物 (pipeline・頂点・buffer・画像・裏の扱い) を覚え、同じ物は送らない。
- `mesh_group_of`: 材質の値 (`mesh_batches`) と鏡の向きが同じ組を hash で引く。`draw_meshes` は組を最大 64 配置ずつ 1 回で描く。順番は番号が初めて出た順、その中は組の先頭の順で、前の連結リストと同じ: 同じ奥行きの面はどちらが先かで絵が変わる。
- 影と奥行きは色を見ないので、番号ごとに最大 1024 配置をまとめ、続いている部分も 1 回にする。
- `draw_alone`: 切る・溶ける・モーフ・揺れ・塗膜・ゲームの材質のある配置は 1 つずつ描く。`Part` は最初に要るパスで 1 度だけ書き、ほかのパスも同じ物を読む。

## engine/kizu/engine/mac_pipes.kizu

- 3D の pipeline 13 本を 4 つの thread に分けて作る (重い物から順に配る)。`newRenderPipelineStateWithDescriptor:` は thread を選ばない。シェーダーの控えが無い初回の起動が 3.5 秒から 2.0 秒になった (M4 Max。2 回目からは OS の控えが効いてどちらも 0.08 秒)。

## engine/kizu/engine/vertex_stream.kizu

- 動くメッシュの頂点を写す所 (Mac と Windows で同じ物)。`pack_vertices` は 6 個ずつの列を 8 個ずつの頂点へ 4 つ組の SIMD で写しながら範囲も測る (19,481 頂点で 92 → 20 µs)。uv と係数には触らない。

## engine/kizu/engine/mac_host.kizu

- Mac の host (外部のライブラリを使わず、AppKit と Metal を直接呼ぶ)。ゲームの desktop binding は、毎フレーム mac_begin で入力と経過時間を受け取って App に渡し、mac_draw で App のフレームを描く。 binding 層なので unsafe を使い、Luau には変換しない。Apple silicon の Mac だけ。
- `open_mac`: ウィンドウを開いて描く用意をする。描けなければ gpu.failed。texts は文言の番号から文 (プレイヤーの言語。mac_japanese で選ぶ)。
- `open_mac_studio`: 開発ウィンドウ (studio.kizu): 舞台の周りにツールパネルを置く。mac_begin_studio と mac_draw_studio で回す。
- MTLPixelFormatBGRA8Unorm
- `mac_features`: この host でできること (`feature_capture`・`feature_quit`・`feature_pcm_audio`・`feature_window_size` (開発ウィンドウでは無い)、メッシュを読めたら `feature_mesh`、URL があれば `feature_open_url`)。最初の `mac_begin` で `event_feature` としてゲームに送る (Windows の `win_features` も同じ)。
- `mac_set_pcm`・`mac_set_pcm_array`・`mac_clear_pcm`・`mac_pcm_*` と `pub audio`: `MacAudio` の動的 PCM スロット操作の公開ラッパー。`Mac` は `Assets` 経由で view を内包するため、ローカル `[]f64` スライスを渡す場合は `pub audio` (`mac_audio_set_pcm(&mac.o, &var mac.audio, ...)`) または `mac_set_pcm_array(&var mac, ...)` を使う。`mac_begin` が `mac_audio_pcm_poll` で `event_pcm_state` を流し、`mac_draw` がミュート連動と `note_pcm_*` のワンショット処理を行う。
- `mac_japanese`: プレイヤーの言語が日本語か (システムの言語の一番目。環境変数 `KEGA_LANG` が `ja`・`en` ならそれ。headless の shot・layout・play の言語を決めるのに使う。Windows の `win_japanese` も同じ)。
- `mac_bundled`: .app の中から起動されたか (./kega build <ゲーム> mac で作った物)。ゲームの main はこの時だけウィンドウを開く。
- `mac_aspect`: 舞台の幅 (高さ 1000 とした単位)。始めに event_aspect で App に渡す。
- `mac_begin`: フレームの始め: 溜まった入力を events に入れ (前のフレームの画面のボタンの上で押したならボタンの番号にする)、 前のフレームからの経過時間 (マイクロ秒、最大 0.1 秒) を返す。
- `mac_begin_studio`: 開発ウィンドウの mac_begin: ツールパネルのボタン (viewer の overlay) を押したら event_button の a を viewer_button_base() + 番号、 b c を押した位置 (ウィンドウの高さを 1000 とした単位) にする。timeline は引いても同じにする。
- `overlay_button_at`: 押した所のボタン (後に描いた物が上)。無ければ -1。
- `mac_draw`: フレームを描いて見せ、未送出のワンショット出力 (効果音・`cut`・知らせ) を処理して `frame_delivered` にする。
- `mac_draw_studio`: 開発ウィンドウの mac_draw: 舞台をツールパネルの間に描き、パネル (viewer の overlay。studio_paint で積んだ物) をウィンドウの全体に描き、`frame_delivered` にする。
- `mac_studio_width`: ツールパネルの単位で見たウィンドウの幅 (ウィンドウの高さを 1000)。studio_paint に渡す。
- `mac_shot`: ウィンドウを出さずに frame を width x height で、ゲームのアセット (Assets) と Look で描き、ピクセル (BGRA、上の行から) を path に書く (確かめ用)。path が .png なら PNG で。アセットが読めなければ描かずに false。
- `mac_shots_open`・`mac_shots_frame`・`mac_shots_close`: 続けて何コマも撮る (動画のコマ)。open が GPU を開き、モデル・フォント・画像を 1 回だけ読み、GPU 専用の描く先 (`MTLStorageModePrivate`) と 4 本の線形 readback バッファを作る。frame は 1 コマを描いて path に書く: .png は PNG、.bgra (BGRA 生ピクセル) と .i420 (GPU コンピュート変換済み BT.709 YUV420p 生ピクセル、`ffmpeg -f rawvideo -pix_fmt yuv420p -s <幅>x<高さ> -r <fps> -i <file>`) は `ShotQueue` と専用スレッド (`mac_shot_writer`) 経由で GPU 描画と非同期に書き出す。アセットが読めない・GPU が無ければ ready が false で、frame は false。`mac_shot` も同じ道を 1 コマで通るので、画像は同じ。
- `mac_shot_studio`: 開発ウィンドウ (舞台とツールパネル) を width x height で撮る。viewer のパネルは studio_paint で width / height * 1000 の幅に積んでおく。
- texture2DDescriptorWithPixelFormat:width:height:mipmapped: (BGRA8Unorm)
- MTLTextureUsageRenderTarget 4、MTLStorageModeShared 0
- getBytes:bytesPerRow:fromRegion:mipmapLevel:
- `write_png`: BGRA のピクセルを PNG (RGB、8 bit) にして path に書く。

## engine/kizu/engine/mac_objc.kizu

-  次の説明

```text
Objective-C の呼び出し。AppKit・Metal・QuartzCore は Objective-C の API なので、libobjc の objc_msgSend を
メソッドごとの引数の型の C 関数ポインタにして呼ぶ (外部のライブラリは使わない)。
物 (id) とセレクタ (SEL) は usize で持つ (arm64 では pointer と同じレジスタで渡る)。
arm64 (AAPCS64) では、double 2〜4 個の構造体 (NSPoint・NSSize・NSRect・MTLClearColor) は double をその数だけ並べた
引数と同じに渡り、同じに返る。16 byte を超えるほかの構造体 (MTLViewport・MTLRegion) は写しの番地で渡る。
この host は Apple silicon (arm64) の Mac だけを対象にする。
```

- 16 byte を超える構造体 (番地で渡す)。
- 呼び出しで返ってくる物 (NSError ** など)。
- RTLD_DEFAULT は (void *)-2。
- `send_f32`: float (32 bit) を 1 つ取るメソッド (NSSound の setVolume: など)。
- `send_pair`: NSSize / CGSize (double 2 個)。
- `send_quad`: NSRect / MTLClearColor (double 4 個)。
- `send1_bool`: 引数 1 つ (物) で、戻り値が BOOL のメソッド。
- `get_u16`: 戻り値が unsigned short / unichar のメソッド (a は NSUInteger の引数。無いメソッドには 0 を渡してよい)。
- `get_float`: 戻り値が double のメソッド。
- `get_quad`: 戻り値が double 4 個以下の構造体のメソッド (NSRect なら x, y, 幅, 高さ。NSPoint なら前の 2 つ)。
- `send2_error`: 呼び出しの最後の引数が NSError ** のメソッド (a, b を渡し、error を返す)。
- `string`: NSString を作る (bytes は UTF-8)。
- initWithBytes:length:encoding: (NSUTF8StringEncoding は 4)
- `print_string`: NSString の中身 (UTF-8) を印字する (失敗の知らせ用)。
- `print_error`: NSError の説明を印字する。

## engine/kizu/engine/mac_overlay.kizu

- 画面に重ねる 2D (overlay.kizu の Overlay) を CoreGraphics と CoreText で描く。Web の host (engine/web/overlay.js) と 同じ手順で描く (canvas と同じく、色は sRGB のまま重ねる)。描く先は GPU と分け合う buffer で、Metal はそれをそのまま 画像として読む (写さない)。フォントは Web の既定と同じ Hiragino Sans の W9 (太さ 900)。ゲームがフォントを同梱していれば canvas_use_font で替える (ツールパネルの文字は既定のまま)。
- `Canvas`: 重ねる 2D の描く先 (舞台の大きさの BGRA、alpha は掛けてある)。
- 文字のフォントの名前 (NSString)、ツールパネルの文字のフォントの名前と、文字の色を描く時の設定 (CoreText に渡す)。
- `canvas_use_font`: ゲームが同梱するフォントを、このプロセスで使えるようにして、画面の文字をそのフォントで描く。
- kCTFontManagerScopeProcess は 1。2 度目は失敗を返すだけ。
- `paint_canvas`: overlay が前と同じなら描かず、一部だけ変わったならその範囲だけ描き直す (mac_painted.kizu)。開発ウィンドウ (studio) は毎フレーム全体を描く。
- `clear_canvas`: 大きさを合わせて、透明にする。
- 1 行の byte は 256 の倍数 (Metal が buffer を画像として読む条件)。
- texture2DDescriptorWithPixelFormat:width:height:mipmapped: (BGRA8Unorm)
- MTLTextureUsageShaderRead 1、MTLStorageModeShared 0
- kCGImageAlphaPremultipliedFirst 2 | kCGBitmapByteOrder32Little 8192 (= BGRA)
- 左上を原点に、y を下向きにする (canvas と同じ)。文字はその向きで正しく出るよう裏返す。
- `paint_overlay`: overlay を出した順に描く。texts は文言の番号から文 (プレイヤーの言語)。
- `paint_overlay_raw`: paint_overlay と同じだが、文言の番号 -2 - k は raw の k 行目をそのまま描く (viewer)。
- `paint_overlay_in`: overlay を canvas の中の四角 (ピクセル、左上から) に描く (開発ウィンドウで、舞台をツールパネルの間に置く)。外にははみ出さない。
- `paint_area`: 大きさ w x h (ピクセル) の面に overlay を描く (高さ 1000 の単位を h に合わせる)。
- 縦のグラデーション: 形で切り抜いてから塗る。
- 先細りの線は台形で塗る。
- `draw_shade`: 周りを暗くして、真ん中へ目を集める。
- kCGGradientDrawsBeforeStartLocation 1 | kCGGradientDrawsAfterEndLocation 2
- `raw_line`: viewer の k 行目を out に写し、長さを返す。
- `fill_text`: 文言の番号 text を name (別の文言の番号) と a b c で埋めて out に書き、長さを返す。
- `Shaped`: 1 行の文字の形 (CTLine)。幅と、基準線から上と下の長さを返す。
- 行に分ける (最大 8 行)。
- 入る幅を超えるなら小さくする。
- canvas の textBaseline "middle" と同じく、行の真ん中を y に合わせる。

## engine/kizu/engine/mac_overlay_gpu.kizu

- 通常描画 (開発ウィンドウ以外) の 2D overlay を Metal で直接描く。画像・写真・仮画像は初回だけ `MTLTexture` へ転送してキャッシュし、文字は塗った絵を覚えて使い回す (下の mac_sheets.kizu。位置・回転・透明度・クリップ・加算合成は GPU クワッド側で適用)。角丸四角・線・矢印・円弧・ビネットは解析 SDF シェーダ (`ov_shape*`) でバッチ描画し、多角形や破線のみ小さな作業用 `CGBitmapContext` へ落として、これも覚える。`prepare_gpu_canvas` が `mac_painted.kizu` の差分判定を保つため、フレーム間で変わらない overlay は再描画しない。
- `set_text_picture` の字 (上の text_picture.kizu): 絵にした部品 (`Canvas.picture`。1 つの部品の Overlay を `canvas_picture_ready` が取る) を今の字と同じ手順で作業用の `CGBitmapContext` に塗り (`draw_text_scratch`)、CPU で段を縮めて透明な枠を付けた texture を文字と同じ所に覚える (鍵は文字の鍵に段の番号を混ぜた物)。クワッドは揃えの点を中心に回転と `h / base`・`set_text_scale` の倍率を掛け、いつも bilinear で読む。開発ウィンドウ (CPU の canvas) は絵にせず、同じ大きさの字を倍率を掛けて描く (`draw_picture_text`)。

## engine/kizu/engine/mac_sheets.kizu (塗った 2D の絵を覚える)

- 絵 (sheet) 1 枚は `MTLBuffer` を画像として見せた texture で、CPU で塗った画素を 1 度写すだけで済む (`replaceRegion:` の転送が要らない)。文字・`set_text_picture` の段・多角形・破線の線と矢印が同じ所を使う。鍵は 128 bit で、色・大きさ・縁取り・影・埋めた後の文など絵が変わる値を全部混ぜる。位置は 1/4 画素の端数だけを混ぜるので、動く字も 16 枚までで使い回せる (前と同じ丸め)。
- 1024 枚まで hash の鎖で引く (前は 256 枚を端から比べた)。置ける量は 32 MB + 画面 2 枚分で、あふれたら同じ大きさの古い絵を使い回し、無ければ古い物から捨てる。GPU がまだ読んでいるかもしれない絵は、その後に 3 コマ過ぎるまで書き換えない (`done_tick`)。
- 文字の絵は 64 × 16 画素の刻みで広めに取り、値が変わって幅が少し違う字も同じ大きさの古い絵に塗り直せるようにする (回した字は縁を bilinear で読むので、ぴったりの大きさで取る)。
- 行の形 (`CTLine`) は 512 個まで覚える (`line_keys` は書体・大きさ・文)。大きさや幅を測る所と塗る所が同じ行を 2〜3 度作っていた。

## engine/kizu/engine/mac_play.kizu

-  次の説明

```text
止めた画面を見ながら遊ぶツール (./kega play)。AI に遊ばせて確かめる時に使う。
遊びの記録 (session の file) は「ウィンドウの host が渡すのと同じ入力」と「進めたフレームの数」の列で、呼ぶたびに最初から
流し直してから、引数の動き (キーを打つ・待つ) を足し、画面を PNG にしたり画面の文字を出したりする。呼ばない間は
ゲームの時間が進まないので、考えている間は止まっているのと同じになる。同じ記録からは同じ画面になる。
記録の行: `frames <数>` (60 フレームで 1 秒進める)、`event <種類> <a> <b> <c>` (engine の event_*)、`gap <数>` (次の呼び出しへ引き継ぐ)。
引数の動き:
  new             記録を空にして始める (最初に書く)
  type <キー>     キーを順に打つ。1 文字ずつ、または <Esc> <CR> <Space> <BS> <Left> <Right> <Up> <Down> <lt>。
                  1 打ごとに gap フレーム進める
  gap <数>        type の 1 打ごとに進めるフレーム (始めは 6。1 にすると連打。記録に残り、次の呼び出しでも続く)
  wait <数>       フレームを進める (<数>s なら秒)
  button <番号>   画面のボタンを押す (text が出すボタンの番号)
  pad <番号>      ゲームパッド 0 のボタンを押して 1 フレーム後に離す (番号は input.kizu の pad_*)。gap フレーム進める
  pixels <幅> <高さ>  舞台を描く画素が変わったことにする (event_stage_pixels。フレームは進めない)
  shot <出力.png> いまの画面を 1280x720 の PNG に描く
  text            いまの画面の文字を、上から順に「y x 文字」で出す (ボタンなら [button 番号] も)。前の出力から鳴った効果音も ♪ の行で
ゲームの側 (desktop binding) は play_begin で記録を開き、play_step を順に読んで App に渡す。
```

- `play_micros`: 1 フレームの経過時間 (マイクロ秒。60 フレームで 1 秒)。
- `play_aspect`: 舞台の幅 (16:9。shot の 1280x720 と揃える)。
- `Play`: text は記録と引数の動きをつないだ行 (引数の動きの行は saved から後)。
- shot で描くアセットと Look (play_use_assets)。
- `play_use_assets`: shot の画面を、ゲームのアセット (フォント・メッシュ) と Look で描く。
- `PlayHeard`: 前の shot / text から鳴った効果音 (音の番号ごとの回数)。
- `play_hear`: フレームの未送出の効果音を覚え、`sound_delivered` にする (app_frame の後に呼ぶ)。
- `PlayStep`: 1 行: kind は play_*、a b c d は数、from to は shot の出力の場所 (text の中)、next は次の行。
- `play_begin`: 記録 (path) を読み、引数 (first から) の動きを行にして足す。入力の行は記録にも書き足す。
- gap は記録に残した最後の値を引き継ぐ (連打を試す時に毎回書かなくてよい)。
- `play_last_gap`: 記録の最後の gap の行の値 (無ければ gap)。
- `play_save`: 記録に残す行 (shot と text の行は除く) を path に書く。
- `type_keys`: キーの列を「キーを押した」入力の行にする (ウィンドウの host が渡すのと同じ番号と Shift)。読めなければ false。
- 記号は打った文字のまま (US 配列で Shift が要る記号は Shift も)。
- `is_plain_symbol`: US 配列で Shift なしで打てる記号。
- `play_step`: at から 1 行読む (空の行と # の行は飛ばす)。
- `play_show`: shot と text の行を行う (frames は始めから進めたフレームの数)。
- `show_text`: 画面の文字を上から (同じ高さなら左から) 出す。座標は舞台の高さを 1000 とした単位。
- `play_later`: a を b より後に出すか (上から、同じ高さなら左から)。

## engine/kizu/engine/mac_window.kizu

- ウィンドウと入力 (AppKit)。NSApplication を自分で回し (nextEventMatchingMask で溜まった入力を取り出す)、ウィンドウの中に 16:9 の 舞台を置く。入力は engine の event (engine/kizu/engine/input.kizu) にして溜め、host がフレームの前に App へ渡す。
- `stage_aspect`: 舞台の幅 (高さ 1000 とした単位)。Web と同じ 16:9。
- `tell_stage_pixels`: 舞台を描く画素 (幅・高さを丸めた物) が told と違えば `event_stage_pixels` を足し、今の値 (幅 × 100000 + 高さ) を返す (Mac・Windows の host が毎フレーム呼ぶ)。
- ウィンドウの中身の大きさ (point) と、ピクセルへの倍率。
- 舞台の位置と大きさ (point、左下から)。
- 開発ウィンドウ (studio.kizu): 舞台の周りにツールパネルを置く。
- `open_window_with`: studio なら開発ウィンドウ (大きめに開き、舞台の周りにツールパネルを置く)。
- NSApplicationActivationPolicyRegular
- initWithContentRect:styleMask:backing:defer: (titled 1 | closable 2 | miniaturizable 4 | resizable 8、buffered 2)
- ウィンドウの大きさを変えても中身は 16:9 の舞台 (余りは黒)。小さすぎないようにする。
- `measure`: ウィンドウの中身の大きさと、舞台の置き場所を測り直す。
- ツールパネルの単位 (ウィンドウの高さを 1000) で舞台を置き、point (左下から) にする。
- `running`: ウィンドウが開いているか (閉じたら、または ⌘Q で終わる)。
- `pump`: 溜まった入力を全部取り出し、engine の event にして events に足す。キーは App に渡すだけにして AppKit へは回さない (回すと受け手の無いキーで警告音が鳴る)。
- nextEventMatchingMask:untilDate:inMode:dequeue:
- `studio_down`: ツールパネルを押した・引いた時の event の種類 (host の中だけ。App には渡さない)。
- 舞台の外 (ツールパネル) を押した・引いた: ウィンドウの高さを 1000 とした位置で渡す。
- ⌘Q だけは App に渡さずに終わる。ほかの ⌘ との組み合わせは渡す。
- 修飾キーの bit は Shift 1 << 17・Control 1 << 18・Option 1 << 19・Command 1 << 20 (NSEventModifierFlag*)。
- `is_symbol`: キーの番号 (engine の key_*)。文字と数字は打った文字から、ほかは Mac のキーの番号から。 記号 (ASCII の 33..126 の英数字以外。矢印の番号と重なる 37..40 は除く)。
- 記号は Shift も込みで打った文字から (キー配列によらない)。Ctrl・⌘ を押していると `characters` が制御文字や Shift 抜きの文字になるので、その時は `charactersIgnoringModifiers` の記号を使う (検査は `engine/tests/keys`)。

## engine/kizu/engine/menu.kizu

- タイトル・設定・確認のようなメニュー。ロジック層なので Luau に変換できる (配列は 16 項目まで)。ゲームは `new_menu(base)` を App に持ち、画面を開く時に `menu_clear` してから項目を足す。項目の番号 (id) はゲームが決める。ボタンの番号は `base` + 項目の並びで、ゲームのボタンと重ならない base を選ぶ。
- 項目: `menu_button` (押す)、`menu_choice` (値 0..count-1。名前は文言の番号 first_name + 値。端で回る)、`menu_number` (low..high を step ずつ。shown は `{0}` に値を入れる文言。端で止まる)、`menu_toggle` (オンとオフ。off_name の次の番号がオンの名前)。`menu_enable` で押せなくし、`menu_set`・`menu_value`・`menu_focus`・`menu_focused` で値とフォーカスを読み書きする。
- `menu_event`: 入力を受けて `MenuAct` (`menu_pressed`・`menu_changed`・`menu_back`・`menu_moved`・`menu_blocked` と id・値) を返す。上下でフォーカスを移し (押せない項目は飛ばす)、左右で値を変え、Enter・Space・パッドの A で押し (値の項目は 1 つ進める)、Esc・Backspace・パッドの B で戻る。左のスティックは倒した時に 1 回、0.38 秒倒し続けると 0.12 秒ごとに繰り返す (`menu_frame` が数える)。マウスを動かすとフォーカスの枠を消し、キーかパッドを使うと出す。数の項目は、ボタンの左半分を押すと下げ、右半分で上げる。
- `menu_frame`: 毎フレーム呼ぶ。押した時の沈み (0.12 秒) とスティックの繰り返しを進め、ポインタの下の項目を hover にする。
- `menu_draw`: 項目を x を中心に top から縦に並べて描き、当たりの場所を覚える (次の `menu_event` のマウスと数の左右に使う)。ボタンは側面と上面の 2 枚で、押すと沈む。値の項目は左に名前、右に `◀ 値 ▶` (数が端なら矢印を薄く)。字が入らなければ縮める。見た目は `MenuStyle` (`default_menu_style` から替える所だけ変える)。
- `menu_sound`: `MenuAct` に合わせて `MenuStyle` の音 (移る・押す・戻る・止まる。-1 なら鳴らさない) を鳴らす。
- `modal`: 画面を暗くしてパネルと見出しを描き、中身を置き始める y を返す (title が -1 なら見出し無し)。`menu_height` でパネルの高さを決める。
- `confirm_menu`: はい・いいえの 2 つにし、フォーカスはいいえに置く (誤って決定しても消えない側)。

## engine/kizu/engine/mesh.kizu (コードで作る形)

- 部品の形 (回転体・押し出し・先細りの角丸箱・管) を kizu のコードで作り、今の `add_mesh` の経路で描く。ゲームは `Look` の `mesh_data` (`fn(番号, &var MeshData)`) と `mesh_data_count` に登録する。
- 決めたことと理由:
  - 焼く段を置かない。host が始めに `mesh_data` を呼び、できた頂点をそのまま GPU の buffer にする (Mac `make_meshes`・Windows `win_make_models`・Web `emit_look` の `emit_mesh_data` → `give_mesh_data` → look.js の `addMesh`)。glb を読む番号は glb が先で、コードの形は使わない (Mac・Windows は読めた glb がある番号を飛ばす。Web は host.js が先に読む分と裏で読む分の番号を除いて `addMesh` に渡し、裏で読む番号は届くまで何も描かない)。build のたびに headless を回して `.mesh` と `.glb` を書き出す案は、形を変えてから絵が出るまでに build の段が増え、Web と Mac で別のファイルを同じに保つ検査も要るので選ばなかった。形を作るのは始めの 1 回で、4 つの形で 1 ms に満たない。
  - 登録の場所は `Look`。shot・play・ウィンドウのどの入口も Look を受け取り、ゲームは `default_look()` から作るので、field を足しても今のゲームは直さなくてよい (`Assets` はゲームが全部の field を書くので、足すと全部のゲームが直しになる)。
  - `MeshData` は固定長の配列 (頂点 32768 個 × f32 8 個、番号 196608 個、作業用の格子) で約 2.2MB。値で返さず `&var` で受けて足していく (大きな値を返すと wasm の shadow stack を超える。#120 と同じ)。host は `heap_zeroed` で 1 つ取り、番号ごとに `mesh_reset` して使い回す。allocator も `unsafe` も使わないので、ゲームの module にそのまま書ける。
  - 頂点の並びは `.mesh` と同じ長さ (位置 3・法線 3・係数 2 の f32)。末尾の 2 つは uv ではなく色と粗さの係数で、1 を足した値を掛ける (0 が元のまま。面の中で補間してから 1 を足し、0 より下は 0 にする)。色の係数は地の色と光る色の両方に、粗さの係数は `MeshData` の粗さに掛けて 0..1 に収める。Mac・Windows は `plain_part` が部分の旗に 16 を立て、shader がその部分だけ uv を係数として読む (glb の部分は今まで通り uv で絵を貼る)。Web は頂点の属性 `kegaFactor` にし、0 でない係数を持つ形だけ材質の shader を差し替える (`factorShader`。three の clone は `onBeforeCompile` を写さないので、写しには `userData` の印から付け直す)。従来の材質の地の色は `MeshData` の `color` (既定は白。光らせない時は `add_mesh` の tint が掛かり、光らせる時は地の色のまま)、金属と粗さは `MeshData` の値。Mac・Windows は `plain_part` が glb から読んだ時と同じ `Models` の表に入れ、Web は glb を読んだ時と同じ Group の下の Mesh にして同じ番号の表に入れるので、描く所 (`draw_meshes`・`setMeshes`) は変えていない。
  - glb の材質を着せる (`MeshData` の `wear`): Mac・Windows は `plain_part` が `worn_part` に回し、着る glb の最初の `MaterialEntry` を写して、始まり・長さ・両面の旗・中心だけを自分の物にする。旗 16 (係数) が無いので末尾の 2 つは uv として読まれ、shader は変えていない。テクスチャは glb と同じ物を指す (`release_models`・`win_release_models` が重複を除いて放す)。glb が無い番号は、GPU の buffer を作る前に `settle_wear` が末尾の 2 つを 0 にして無地へ戻す (glb は `mac_use_assets`・`win_use_assets` が読むので、binding のひな形の通り `use_look` より先に呼ぶ)。Web は `wornMaterial` が glb の材質の object をそのまま使い (画像・shader・まとめ描きの鍵が glb と同じになる)、形に合わない所がある時だけ glb と両面の組ごとに写しを 1 つ作る: 両面・接線の属性 (GLTFLoader は接線が無い時だけ法線の画像の縦を裏返す)・頂点の色・面ごとの法線・画像ごとの uv の番号とずらしと端の扱い (Mac・Windows はいつも繰り返す)。glb が届く前の形は `awaiting` に置いて描かず、その間の頂点の更新は取っておいて、届いた時に合わせる。来ないと分かった番号は host が `missMesh` で知らせ、無地で作る (始める前に読む分は全部読んだ後、裏で読む分は `loadLater` の後)。まとめ描きの奥行き用の材質 (`makeCrowds` の `deeps`) の鍵は画像でなく材質: 同じ画像で片面と両面の材質が並ぶ。
  - 画素ごとの細部 (`MeshData` の `detail_*`): 部分ごとの 4 つの数 (細かさ・法線の強さ・粗さの幅・種類 + 軸 × 4。`mesh_detail` が範囲に収める) を、Mac・Windows は `Part` の空いていた 4 つの w (`c0.w`・`c1.w`・`c2.w`・`t.w`。細かさが 0 より大きい時だけ計算する) で、Web は `give_mesh_data` の引数から材質の uniform `kegaDetail` で渡す (細部のある形だけ shader を差し替える `detailShader`)。fragment shader は物体の座標 (Mac・Windows は世界の座標を部分の行列で戻し、Web は頂点の位置を varying で運ぶ) に細かさを掛けた点で雑音を計算する。雑音は格子の値を補間する value noise で、格子の値は整数の座標の整数のハッシュ (どの GPU でも bit まで同じ)、補間は 5 次式で、値と一緒に勾配を式で返す (画面の微分を使わないので host で模様が変わらない)。粒は 2 段 (2 段目は座標を回して格子の向きを隠す)、筋は軸の方向に 48 倍に伸ばした粒、傷は 3 つの向きの層で、層ごとに横 1・縦 12 の区画にハッシュで 4 割だけまっすぐな線分を置く (面がその向きに沿う所だけ)。法線は、勾配から面の法線の向きの成分を除いた物を強さだけ引いて作り、粗さは頂点の係数を掛けた後に足して 0..1 に収める。模様が画素より細かい所は、1 画素あたりの格子の数 (世界の座標の画面の微分から) が 0.2 から 0.5 の間で薄めて消す (画面の微分はここだけに使う)。3 つの shader (`mac_gpu.kizu`・`win_gpu.kizu` の `detail`、`look.js` の `DETAIL_PARS`) は同じ式で、変える時は 3 つとも変える。Roblox はメッシュを描かないので何もしない。
  - 部品の三角を足す前に `mesh_set_pbr(var m, material)` を呼ぶと、次の指定までのインデックス範囲に材質を割り当てる。最初の指定より前は従来の材質。最大 8 部分で、上限に達した場合は false を返す。材質は `pbr_material(albedo, metallic, roughness)` で作る。`emissive` の色を線形にして `emission` (0..32) を掛け、既存の HDR と Bloom に渡す。
  - `pbr_panels(scale, width)` は物体座標 1 単位あたりの格子の数と溝の半幅 (格子の幅に対する比率) を指定する。溝に沿って `albedo` の割合だけ暗くし、`roughness`・`metallic` を加え、`normal` の強さで法線を傾ける。`ao_strength` は溝と凹曲率で間接光を弱める。`studio` は半球の補助光と粗さに応じて広がる 3 方向の反射を加える。`detail_*` の粒・筋・傷も併用できる。
  - 材質の範囲と値は頂点と別に保持する (Web の `give_look` は番号ごとに 128 番から 128 枠、1 部分 16 枠)。頂点の stride と glb の焼き出し形式は従来通り。撮り比べは `engine/tests/mesh_look/run.py --png-dir build/pbr-comparison`。
  - 同じ絵にする方法: 頂点は kizu の同じ関数が作る (`std::math` は native と wasm で bit まで同じ。`engine/tests/mesh_shapes` が頂点と番号の指紋を比べる)。面の式は glb のメッシュと同じ物を通る。`engine/tests/mesh_look` が Mac と Web (Chrome・WebKit) の絵を比べる。
- 4 つの形はどれも 1 つの作り方 `mesh_loft` を通る: 段 (level) × 点 (point) の格子に位置を置き、隣の段と点を四角でつなぐ。回転体は断面の点が段で軸のまわりが点、押し出しと角丸箱は高さ (と縁の丸み) が段で輪郭が点、管は経路の点が段で断面が点。
  - 法線は、その頂点を囲む四角の面の法線を面積の重みで足した物 (大きな平らな面の隣の小さな丸みの面が、平らな面の陰影を曲げない)。段と点のそれぞれに「滑らか」か「折り目」かを持ち、折り目では頂点を分けて面ごとの法線にする。滑らかかは折り目の角 (rad) と比べて決める (回転体は断面の折れ角、押し出しと管は輪郭・断面の折れ角と経路の曲がり角)。
  - 1 点に潰れた段 (回転体の極・幅 0 の上面) は、三角だけを出す。極の法線は、まわり全部の面を足した向き (軸の向き) が面の向きと折り目の半分より近ければそれにする (ドームの頂点は軸の向き、円すいの先は面ごと)。
  - 縁を丸めた時 (面取りの段が 2 以上) は、いちばん端の段の法線をふたの法線にそろえる (丸みがふたに接するので、ふたとの間に段が出ない)。
  - ふた (`mesh_cap`) は輪郭を耳切りで三角に分ける (凹んだ輪郭でよい。穴は開けられない)。面積 0 の角は三角を出さずに落とす。
  - 押し出しの面取りは、角の二等分の向きへ輪郭を内へずらす (留め継ぎ。鋭い角は伸びすぎないように止める)。輪郭の回る向きはどちらでもよい (面積の符号でそろえる)。
  - 管の断面は、経路の向きに垂直な枠 (右・上) で運ぶ。枠は曲がり角ごとに曲がった分だけ回し (ねじれを足さない)、曲がり角の輪は 2 つの向きの二等分の面で切る (留め継ぎ。太さが変わらない)。始めの上は +y (経路が真上・真下に始まる時は +x)。
- 向きの約束: 面は外から見て左回り (どの host も裏の面を描かない。`two_sided` で両面)。輪郭 (x, y) は押し出しと角丸箱で (x, 高さ, -y) に置く (上から -z を上にして見ると、書いた輪郭のまま)。回転体は断面 (半径, 高さ) を +y の軸のまわりに回し、進む向きの右が外。
- 模型の裏と表 (glb の部分もコードで作る形も): three.js と同じにする。片面の部分 (glb の材質の doubleSided が無い・`two_sided` でない) は裏の面を描かず、両面の部分は裏の面だけ法線を裏返して照らす。法線は視線では裏返さない: 粗い形に滑らかな法線を付けると、輪郭のそばの表の面でも補間した法線が視線と逆を向くので、視線で裏返すとその画素が日の当たらない下向きの面として塗られ、影の判定も内へずれて、輪郭に沿って 1〜3 画素の暗い線になる (遠くの低い丘で目立つ)。形 (`add_shape`) の `shade` は今まで通り視線で裏返す (`turn`)。
  - Windows は rasterizer の state を 4 つ持つ (`WinGpu.sides`: 面を切らない・裏を切る × 表の回り方)。色の pass で部分を描く時だけ `mesh_sides` で選び、描いた後で `solid` に戻す (影と遮りの pass は今まで通り両面を描く)。kega の行列では外から見て左回りの面が画面で左回りになるので、表は FrontCounterClockwise。Mac は同じ値を `setCullMode:`・`setFrontFacingWinding:` に渡す。shader は面の向き (`SV_IsFrontFace`・`[[front_facing]]`) で裏の面の法線を裏返す。
  - 鏡に写した置き方 (`add_mesh` の basis の行列式が負。`basis_stretch` に負の値) は表の回り方が逆になるので、`mesh_sides` が行列式の符号で表の回り方を替える (three.js も行列式が負の物は表の回り方を替える)。
  - 検査は `engine/tests/far_hill` (粗い楕円体の丘を低いカメラから霧の中に並べた絵で輪郭に暗い線が出ないこと、口の開いた碗を片面・両面・鏡に写して置いた絵で裏の面の扱いが Web と同じこと。Mac・Web (Chrome・WebKit) と `--windows` で Windows 機)。
- 上限: 輪郭・断面・経路は 256 点、1 つの部品の格子は 16384 マス、1 つの形は頂点 32768・番号 196608。超える部品は丸ごと足さず (途中までの頂点を残さない)、`lost` を 1 つ数える (host が始めに 1 行出す)。
- `mesh_fingerprint`: 頂点 (65536 倍して切り捨てた整数) と番号を混ぜた指紋 (検査が native と wasm を比べる)。

## engine/kizu/engine/notes.kizu

- `Notes`: ロジックから host への知らせ (このフレームに起きたこと)。描画コマンドに無い、host にしかできないこと (host の物理で体を飛ばす、共有の画面を開く…) を頼む。種類と数の意味はゲームが決める。
- `note`: 容量を超えた分は捨てる (知らせが多すぎるフレームは、ゲームの側の誤り)。前フレーム分が `sent` または `delivered` なら先に `open_notes` で空にする。
- `open_notes`・`notes_pending`・`notes_delivered`: 知らせのワンショット状態 (未送出か・送出済みか) を管理する。
- `note_save`: engine が決める知らせ (どの host も同じ意味。ゲームの知らせは 1000 より小さい番号にする)。 値を保存する (a 場所、b 値)。host は次に始めた時に event_load で返す。Web は localStorage、Roblox は DataStore、Mac・Windows は `saves.kizu` のファイル。決まりはどの host も同じ: 場所は 0..8191 (`max_saves()` = 8192 個)、値は整数で |値| < 2^31 (`max_save_value()`。event の値が i32 なので)。外れた物は書かずに捨てる (`save_ok` で先に確かめられる)。1 フレームに出した note_save はまとめて 1 度に書く (Mac・Windows は `save.dat.new` に書いて置き換え、Web は localStorage の 1 回、Roblox は 1 つの表で server へ送る) ので、途中で閉じてもフレームの分が半分だけ残ることは無い。知らせは 1 フレーム 1024 (`max_notes()`) まで、Mac・Windows の入力は 1 フレーム 2048 まで (起動時の event_load が全部入る)。大きな数 (桁の多い数) は、ゲームが 10^9 などの塊に分けて場所を並べて書く。
- `note_share`: 共有の画面を開く (文は app の share_lines、URL は host が今の回から作る)。
  - Web の host は今の回の記号を URL の # にも書く (読み直すと同じ回が再生される)。書くのは 1 秒に 1 回まで (`link.js` の `hashKeeper`。Safari は `history.replaceState` を 10 秒に 100 回より多く呼ぶと投げる。見張りは `engine/tests/hash.mjs`)。`start` に `hash: false` を渡すと、# に書かず、開いた時の # も読まない (共有に操作列を使わないゲーム)。
- `note_image`: 今の画面を画像 (PNG) にして保存する。大きさは Web の host が舞台の縦横比から決める (`imageSize`): 横長と正方形は 1200×675、縦長は 675×1200 の枠に、形を変えずに収める (16:9 は 1200×675、390×844 の電話は 554×1200)。`note_share` の画面に渡す `image()` も同じ。検査は `engine/tests/image_size.mjs` と、本物のブラウザで保存する `engine/tests/stage_pixels/web.py`。画像にできる host は Web だけ (`feature_image` を送る。Mac・Windows・Roblox は何もしない)。
  - 大きさを決める (`start` の `image: { width, height }`。使い方は docs/guide.md): 画像を作る間だけ、`fit` が 3D の描画先と重ねる 2D の canvas をその大きさ・画素比 1 に替えて `event_aspect`・`event_stage_pixels` を送り、`app_snapshot(app, 1)` の絵を合成してから、前の大きさと元の値に戻す。元の画面の絵を引き伸ばすのではなく、その大きさの画面で遊んだ時と同じ絵になる (`engine/tests/fixed_image` が、縦長・横長の電話とデスクトップで作った 1200×675 の画像を、1200×675 の画面の絵とバイトまで比べる)。1..4096 の整数でなければ始める時に落とす。
  - 替えるのは画面の大きさに依存する描画先だけで、影の地図は作り直さない。作る間に止まる時間は、手元の Mac で縦の電話の大きさにした tilt なら、Chrome が 10 → 33 ms、WebKit が 24 → 41 ms。`look.js` の `setSize` は `setDrawingBufferSize` で細かさと大きさを一度に替える (別々に替えると、間に「前の大きさ × 新しい細かさ」の canvas ができる。2400×1350 の画像から 3 倍の画面に戻す時は 7200×4050 になる)。
  - 元に戻すまでを 1 続きで済ませるので、途中の大きさは画面に出ない。ゲームや描画が投げても、大きさ・event・`app_snapshot(app, 0)`・描き直しまで必ず通る (`image` の `finally`)。描き直しは知らせの列 (`notes`) を空にするので、`hear` が読んでいる途中の列は取っておき、同じコマの残りの知らせも届ける。
- `note_fullscreen`: 全画面にする (a = 1) / ウィンドウに戻す (a = 0)。Mac は NSWindow の全画面 (`toggleFullScreen:`。動きの途中で届いた次の頼みは、終わるまで待たずに捨てる)、Windows は枠の無いウィンドウを今の画面いっぱいに広げ、戻す時は前の場所と大きさに戻す。Web はブラウザの全画面 (ブラウザが操作の中でしか許さない時は何も起きない)。Roblox と開発ウィンドウは対象外。何も頼まなければ今までどおりウィンドウで開く。
- `note_quit`: ゲームを終える。Mac・Windows は次の `mac_running`・`win_running` で false を返す (開発ウィンドウでは無視する)。Web と Roblox は何もしないので、ゲームは `feature_quit` が来た時だけ終了の項目を出す。
- `note_window_size`: ウィンドウの中の大きさを替える (a 幅・b 高さ。`event_window_size` と同じ単位。480×270 より小さい物と、全画面の間は無視する)。Mac は `setContentSize:` して画面のまん中へ、Windows は枠を足した大きさで `SetWindowPos` (左上はそのまま)。Web と Roblox は何もしないので、ゲームは `feature_window_size` が来た時だけ項目を出す (hello の設定の「ウィンドウ」が見本)。
- `note_open_url`: 登録した外部 URL (a 番号) を既定ブラウザで開く (`urls.kizu`・`engine/web/url.js`)。許可するのは ASCII の `http://`・`https://` (2048 byte・64 件まで、空白・制御文字・`"`・`<`・`>`・`\`・`` ` `` は不可)。Mac は `mac_use_urls` で表を渡し `NSWorkspace.sharedWorkspace.openURL:`、Windows は `win_use_urls` で表を渡し `shell32.dll` の `ShellExecuteW` (`open`)。排他全画面 (form 3) の間は窓へ戻してから開く。Web は browser binding の `urls` が `emit_urls` で表を渡し `window.open(..., "_blank", "noopener,noreferrer")` (`?record`・`?at`・`?verify` では開かない。`navigator.userActivation.isActive` が偽の時は次の `pointerup`・`touchend`・`click` で開く)。有効な URL が 1 件以上登録された Web・Mac・Windows host だけが `event_feature` に `feature_open_url` (256) を含める (Roblox と headless は含めない)。
- `note_rumble` (1016) と `rumble`・`rumble_stop`: コントローラーを振動させる。a はパッドの番号 (`event_pad_connect` の a。`rumble_last_pad()` = -1 なら最後に使ったパッド (つないだ・ボタンを押した・スティックを倒した。それが外れていれば、つながっている最初のパッド))、b は 2 つのモーターの強さ (弱い (高い音の) モーター × 10000 + 強い (低い音の) モーター。どちらも 0..1000。`rumble_pack`・`rumble_weak`・`rumble_strong`)、c は長さ (ms。0..`rumble_max_ms()` = 5000)。`rumble(notes, pad, weak, strong, ms)` は 0..1 の強さを 1000 倍して丸め、範囲の外と NaN は端に寄せる。強さが両方 0 か長さ 0 で止める (`rumble_stop`)。長さが切れると host が止めるので、ずっと揺らす時 (砂利道を走っている間など) は短い長さ (100 ms ほど) で毎フレーム出し直し、出すのをやめると止まる。止める・揺らすのオン・オフの設定はゲームが持つ (ゲームが出さなければ揺れない)。
  - 1 つのフレームに同じパッドへ何度出しても、最後の値だけを 1 回送る。同じ強さのまま出し直す間は送り直さず、終わりの時刻だけを延ばす (`rumble.kizu`)。
  - 知らせは出力なので、入力の列とリプレイには影響しない (headless の記録にも、ほかの知らせと同じく残る)。振動を出す host は Windows (XInput)・Mac (GameController)・Web (Gamepad API)・Roblox (HapticService)。
- `note_pcm_play`・`note_pcm_pause`・`note_pcm_stop`・`note_pcm_seek`・`note_pcm_volume` (`1011..1015`) と `pcm_play` ほか: 動的 PCM スロット (`0..15`) の再生制御をワンショットの `Notes` として host に送る。`start_ms < 0` は現在位置から再開 (`>= 0` はシークして再生)、`c = 1` はループ、`volume` の b はミリ単位の倍率 (`0..2000`)。`Notes` のワンショット管理を使うため未消費フレーム以外では再送されない。
- ゲーム固有の知らせ (`kind < 1000`) と `feature_on_note` (512): Web は `start` の `config.onNote(kind, a, b, c, { stage, lang, aspect, send })`、Roblox は `Host.run` の `options.onNote(kind, a, b, c, host)` が受ける (`engine/web/host-notes.js`)。`onNote` が渡された Web (ただし `?record`・`?at`・`?verify` を除く) と Roblox は `event_feature` に `feature_on_note` (512) を含める。Web の `#stage` に DOM 要素を重ねた場合、ポインタロック中でなければキャンバス以外への `pointerdown`・`pointermove`・`wheel`・`contextmenu` を舞台の入力へ流さない (`isStageSurface`)。キーボード入力 (`keydown`・`keyup`) も `#stage` 内の重ねた DOM 要素からの分だけを分離し、`window.dispatchEvent(new KeyboardEvent(...))` のような非 `Node` の `EventTarget` は `stage.contains` を呼ばずに舞台へ通す (`isStageOverlayTarget`)。
- `note_language`: 言語を替える (a は言語の番号。表の無い言語や 0 なら OS の言語に戻す)。host は文言の表・言語ごとの書体・言語ごとの画像 (images/<言語コード>) をその言語で引き、`event_language` を送る (Mac・Windows・Roblox は次のフレームから、Web は表と書体と画像を読み終えてから)。Mac・Windows は `mac_use_texts`・`win_use_texts` (2 言語の焼いた表だけなら `mac_use_languages(&var mac, 日本語の表, 英語の表)`) を呼んだ時だけ替える (呼ばなければ今までどおり OS の言語のまま)。
- 文言の表 (`languages.kizu` の `GameTexts` と、Mac・Windows の `mac_words.kizu` の `Words`): 焼いた表は `GameTexts` の `key`・`ja`・`en` (番号 → 文)、3 つ目からの言語は `web/texts/<言語コード>.txt` (UTF-8 の「key=文」の行。# の行と空の行は飛ばし、文の中の `\n` は改行、`\\` は \)。host が言語を選ぶ順は、頼まれた言語 → OS の言語 → 英語 → 表のある最初の言語 (表があるのは、ファイルがある言語と、焼いた日本語・英語に空でない文がある言語)。文を引く順は、その言語のファイル → (日本語なら) 焼いた日本語 → 英語のファイル → 焼いた英語 → 焼いた日本語 (どの host も同じ。Web は `text.js`、Roblox は `Text.luau`)。Mac・Windows は今の言語と英語のファイルだけを `malloc` に読んで持ち (`Words`。描く時は 2048 byte の buffer に写す)、言語を替えると読み直す。build は texts/ を .app・`.pak`・headless の素材の根に写し、Web は engine/texts.txt に一覧を書いて、今の言語と英語のファイルを始める前に、ほかは替える時に読む。Roblox は build (`kizu2luau.py --texts`) がゲームのモジュールの `text_files` に表を入れる。verify の assets の段はファイルの名前 (言語コード) と行の形を確かめる。言語ごとの書体は `GameTexts.font(言語)` (`same_font` ならゲームの `GameFont`。Mac は CoreText に登録し直し、Windows は GDI+ の private font、Web は FontFace で、その言語の表の字を先に読む。Roblox はまだ)。起動時の言語をプレイヤーが選んだ物にするには、ゲームが選んだ言語を `note_save` で残し、`event_load` で受けた時に `note_language` を出す。headless の shot・layout は今までどおり `KEGA_LANG` で言語を決める。

## engine/kizu/engine/saves.kizu

- 異常終了の記録 (`diag.kizu`): kizu のパニックは文を stderr に出して abort するだけで、受け取る口が無い。そこで起動時に stderr (fd 2) を `crash.log` に向け、文がそのままファイルに入るようにする。ファイルの先頭 19 バイトはフレーム番号の行で、host が毎フレーム同じ場所に書き直す。正しく閉じたら `crash.log` は消す。フレーム番号の行だけが残っていれば、パニックではなく強制終了か、文を出さない落ち方 (不正なメモリの読み書きなど) で、中身は記録されない。

- Mac・Windows の保存 (`note_save` と `event_load`)。場所ごとの値を `<dir>/save.dat` に書く (8192 の場所まで)。中身は場所と値の i32 (リトルエンディアン) を 1 組ずつ並べた物で、`save_box.kizu` の入れ物に入れ、`save_files.kizu` の手順で控えを残して置き換える。Web の localStorage と同じく、ゲームから見た決まりは「書いた値が次の起動で event_load で返る」だけ。
- `saves_dir`: ゲームの名前から置き場の dir を決める: Mac は `~/Library/Application Support/<名前>`、Windows は `%APPDATA%\<名前>`。環境変数 `KEGA_SAVE` があればその dir (確かめる時に使う)。
- `saves_open`・`saves_open_named`: dir を (無ければ作って) 読む。`save.dat` → `save.dat.bak` → 前の版の `save.txt` (「場所 値」の行) の順に、最初に読めた物を使う (`saves_source` がどれかを返す)。`save.txt` は読むだけで書き換えず、次の `note_save` から `save.dat` に書く。`saves_open_named` の名前は入れ物の鍵で、ほかのゲームの保存を読まない。作れない・読めない時は ready が false か空で、ゲームは止まらない (`enabled` は true になり、後の `note_save` ではフォルダの作成を再試行し、できなければ `event_save_result` で失敗を返す)。
- `saves_put`: 1 つの場所を書き換え、ファイル全体を書き直す。書き込みに失敗したらメモリ上の値を元に戻して false を返す。
- `saves_events`: 読んだ値を最初の 1 回だけ `event_load` で入力に足し、直前の `saves_notes` の結果があれば `event_save_result` も足す (host の begin が呼ぶ)。
- `saves_notes`: フレームの有効な `note_save` をまとめてファイルに書き、結果を覚える (host の draw が呼ぶ。失敗したらメモリ上の値を巻き戻す)。
- host は `mac_use_save(&var mac, <名前>)`・`win_use_save(&var win, <名前>)` を呼ばれた時だけ保存する (呼ばないゲームは今までどおり捨てる)。名前は Web の `start` の `name` と同じにする。hello の desktop binding が見本で、headless の `saves <dir> <場所> <値>` (読めた値を出してから書く) を `tests/app.mjs` が 2 回流して、開き直すと同じ値が返るかを確かめる。

## engine/kizu/engine/save_box.kizu (保存の入れ物)

`save.dat`・localStorage・履歴つき保存の 1 件は、どれも同じ形のバイト列。Web は `engine/web/save-box.js` が同じ形を読み書きする (一致は `engine/tests/save_slots/run.py`)。数はリトルエンディアン。

| 位置 | 中身 |
| --- | --- |
| 0 | `KSAV` |
| 4・5 | 形の版 (1)、種類 (1 場所ごとの保存、2 履歴の 1 件) |
| 6・8 | 付ける情報 (meta) の長さ u16、中身の長さ u32 |
| 12 | 難読化する前の中身の CRC32 |
| 16 | 0..16 と meta の CRC32 (初めの値は名前の鍵) |
| 20.. | meta と中身 (難読化) |

- 鍵は名前の FNV-1a (`save_box_key`)。難読化は、鍵と中身の CRC32 を混ぜた種から作る 4 バイトごとの列との xor。名前と形を知っていれば解けるので、秘密を守る暗号ではない。目的は、テキストエディタでの書き換えと壊れた保存を見つけること。
- `save_box_head` は先頭と meta だけを確かめる (履歴の一覧が中身を読まずに済む)。`save_box_open` は中身まで確かめる。どちらも渡したバイト列をその場で戻す。
- 形を変える時は版を上げ、前の版も読めるようにする。

## engine/kizu/engine/save_files.kizu (控えつきの置き換え)

- `save_files_put`: `.new` に書く → 今の物が正しい時だけ `.bak` へ名前を変える → `.new` を本体へ名前を変える。途中で落ちても、本体か `.bak` のどちらかは必ず正しい。最後で失敗したら `.bak` を本体へ戻す。`sync` は `.new` をディスクまで書き切ってから名前を変える (履歴つき保存だけ。場所ごとの保存は設定を変えるたびに書くので、コマ落ちしないよう付けない)。
- `save_files_open`: 本体が無いか壊れていれば `.bak` を読む (`backup` が true)。
- `new_save_files(true)` は同じ手順をメモリの上で行う (headless と Windows の `dev`)。

## engine/kizu/engine/archive.kizu・archive_store.kizu (世界ごとの履歴つき保存)

- `archive.kizu` は App に置く依頼の列と一覧。allocator も I/O も使わず、Luau に変換できる。`archive_store.kizu` は Mac・Windows・headless の置き場で、binding が持つ。Web は `emit.kizu` の `web_archive_hear`・`web_archive_tell` が `engine/web/archive.js` とやりとりする。使い方は docs/guide.md。
- `ArchiveName`: 中身は engine の外から作れず、`archive_name` の検査 (英数字・`_`・`-` の 64 文字、Windows の予約名を除く、小文字にそろえる) を通った名前だけが入る。パスはこの名前だけから組み立てるので、保存の場所の外を指さない。大文字を分けないのは、分ける OS と分けない OS で同じ結果にするため。
- 依頼 (`archive_hear`) は出した順に行い、結果 (`archive_tell`) は 1 フレームに 1 件ずつ渡す。バッファが 1 つなので、読んだ中身を次の結果で消さないため。Web は 1 件ごとに中身を写してから `app_event` を呼ぶ。
- 1 件の meta は、時刻 i64 (UNIX ミリ秒)・版 u32・種類 u8・見出しの長さ u8・見出し。
- 一覧は、本体の先頭を読めなければ `.bak` の先頭を使い、どちらもだめなら `damaged`。並びは新しい順で、同じ時刻なら名前の逆順。同じ起動の間は、時刻を前の保存より必ず進める。
- 消す時は `.new` → `.bak` → 本体の順 (本体を先に消すと、途中で落ちた時に `.bak` から古い物が戻る)。グループを消しても、engine の物でないファイルは残す。
- Web (`archive.js`): IndexedDB の `<name>.archives` に、一覧で読む `heads` と中身の `bodies` を分けて置き、キーは `[グループ, 名前]`。1 件の保存は 1 つの transaction で、今の物が正しい時だけ控え (`spare`) に移す。依頼は 1 件ずつ順に行う。`?record`・`?at`・`?verify` では何もせず、`?dev` ではメモリに置いて次のコマで返す (巻き戻しても同じ結果になる)。
- 検査は `engine/tests/archives`: 1 つの台本を、ディスク・メモリ・Web の wasm・実ブラウザ (Chrome と WebKit) で流し、JS の模型と 1 行ずつ比べる。

## engine/kizu/engine/pads.kizu

- ゲームパッドの今の状態から event を作る (Mac・Windows の host が共有する。Web と Roblox は同じ規則を JS・Luau で書く)。host は毎フレーム、パッドの番号ごとに「つながっているか・種類・押しているボタン (pad_bit の和)・軸 4 つ (-1000..1000、右と下が +)」を `pads_report` に渡し、前のフレームから変わった所だけを event にする。
- `pads_target`: `note_rumble` の a からパッドの番号を決める (番号ならつながっている時だけ、-1 なら最後に使ったパッド (`pads_report` で、つないだ・ボタンを押した・スティックを 0 でない所へ倒したパッド)。外れていれば、つながっている最初のパッド。無ければ -1)。Web (`rumble.js` の `rumbleTarget`) と Roblox (`Rumble.target`) も同じ規則。
- `pad_kind_of_name`: 製品の名前 (Mac の productCategory・Web の Gamepad.id) から種類を見積もる (Xbox・DualShock/DualSense・Switch/Joy-Con と USB の vendor id)。

## engine/kizu/engine/mac_pads.kizu

- GameController framework (dlopen で読む) の `GCController.controllers` を毎フレーム読む。パッドの番号は、つないだ順に空いている最小の番号 (外しても、ほかのパッドの番号は変わらない)。`extendedGamepad` の無いパッドは、つないだことだけを渡す。スティックの y は上が + なので反転する。
- 振動 (`mac_rumble_frame`。present が毎フレーム呼ぶ): GCController の `haptics` (GCDeviceHaptics) から CHHapticEngine を作る。パッドが左右の握り (`GCHapticsLocalityLeftHandle`・`RightHandle`) を持てば 2 つ作り、左に強いモーター・右に弱いモーターの強さを入れる (Xbox のパッドの左右のモーターと同じ並び)。持たなければ `GCHapticsLocalityDefault` の 1 つに 2 つの大きい方を入れる。鳴らすたびに、強さ (`CHHapticEventParameterIDHapticIntensity`) と残りの長さの continuous の CHHapticEvent 1 つの pattern から player を作り直して始める (前の player は止めて放す)。止める時は player を止める。engine はパッドごとに持ち、パッドが替わったら作り直す。CoreHaptics は dlopen で読み、型と定数は objc_getClass・dlsym で引く。

## engine/kizu/engine/win_pads.kizu

- Raw Input (`win_pads.kizu`): XInput に出ないパッドは `WM_INPUT` の HID レポートを `pad_read_report` (`pads.kizu`) で標準の並びに直す。Win32 は `DefWindowProcW` の実行や `WndProc` からの復帰で `HRAWINPUT` を破棄するため、`win_wnd_proc` 内で `DefWindowProcW` の前に `win_raw_input_capture` (`GetRawInputData`) でペイロードを `WinRawInputQueue` (64 枠 × 128 バイトのリングバッファ、溢れた時は古い枠を捨てて最新を残す) へ写し、`win_pump` の `win_raw_pads_drain` で消費する。読める機種は DualSense・DualShock 4 (USB と Bluetooth)・Switch の Pro コントローラー (簡易 `0x3F` と標準 `0x30`)・Switch 2 の Pro コントローラー (USB `0x09` と `0x05`)。XInput のパッドが 1 つでもあれば Raw Input の分は使わない (Steam Input は同じパッドを両方に見せるので、2 重に入る)。検査は `engine/tests/win_raw_pads.py`。

- 振動 (`win_rumble_frame`。win_draw が毎フレーム呼ぶ): `XInputSetState` で左 (強い・低い音) と右 (弱い・高い音) のモーターに 0..65535 を入れる。XInput のモーターは長さを持たないので、長さが切れたら host が 0 を入れる。ゲームを終える時 (`note_quit` と `win_running` が false を返す時) も 0 にする (止めずに終えるとパッドが揺れ続けることがある)。Raw Input で読むパッド (XInput に出ない DualSense など) は揺らさない (HID の出力レポートは機種ごとに違うので、まだ書いていない)。
- XInput (`xinput1_4.dll`。Windows 8 から入っている。無ければ `xinput9_1_0.dll`) の `XInputGetState` で 4 つの番号を毎フレーム読む。つながっていない番号は呼ぶのが遅いので、外れた後は 60 フレームに 1 回だけ読む。種類はいつも `pad_kind_xbox` (XInput は種類を返さない。Steam Input が PlayStation などのパッドを XInput に変えて渡す時も同じ)。トリガーは 30/255 より押したら押した。

## engine/kizu/engine/music_clock.kizu

- `event_music` (38): 鳴っている BGM の番号 (a。鳴っていなければ -1) と、土台の層の中の位置 (b。ms、繰り返しで 0 に戻る)。`watch_music` を呼んだゲームにだけ、鳴っている間は毎フレーム、止まった時に -1 を 1 回送る。ゲームの時間と BGM は同じ所から始まらず (Web は読めた時・触った時に始まる)、同じだけ進みもしない (host が渡す時間は 1 コマ 100 ms まで、BGM は止まらない) ので、曲に合わせる物はこの位置を見る。
- 位置は audio の時計で測り、音の機器の遅れは入れない。小節を待つ間は前の曲、`music_fade` は新しい曲が始まった所から新しい曲、消音の間もそのまま送る。次の曲が始まるのを待つ間に前の曲が無ければ、そのコマは送らない。Mac で engine を動かし直した時は、-1 を 1 回送ってから頭に戻る。
- 送らない所は `event_now` と同じ: headless (shot・layout・play・clip・`states`・テスト)、Web の `?record`・`?at`・`?verify`。Web は `AudioContext` が動いていない間も送らない (鳴っていた時は -1 を 1 回)。
- `MusicClock` と `music_clock_event`: 最後に届いた番号と位置を持つ (始めは -1)。
- 送る決まり (-1 は 1 回だけ、鳴っていない間は送らない) は Mac・Windows は `mac_window.kizu` の `tell_music`、Web は host.js の `tellMusic`、Roblox は Host.luau の `tellMusic`。
- 検査 `engine/tests/music_clock`: `ramps.py` の曲は波形の値がそのまま曲の中の位置なので、描いた音から聞こえる位置が 1 サンプルで分かる。`web.py` は OfflineAudioContext (Chrome と WebKit) と本物の頁 (遅い曲・止まった頁・触る前)、`mac.py` は AVAudioEngine の offline 描画と音量 0 の実時間、`windows.py` は Windows 機 (音量 0) で、知らせた位置と比べる。`audio.mjs` は audio.js の層、`engine/roblox/tests/music_clock.luau` は `Audio:position`。

## engine/kizu/engine/clock.kizu

- `event_now` (34): 今の日時 (a = UNIX 時刻の秒、b = 地域の時差の分 (UTC からのずれ。日本は 540)、c = 0)。host は遊ぶ間、秒が変わるたびに送る (始めた最初のフレームにも)。Mac は `time` と `localtime_r` の `tm_gmtoff`、Windows は `GetSystemTimeAsFileTime` と `FileTimeToLocalFileTime` の差、Web は `Date.now()` と `getTimezoneOffset()`、Roblox は `DateTime.now()` と `ToLocalTime()` の差。
- 再生と検査で結果を変えないため、送らない所: headless (shot・layout・play・clip・`states`・テスト)、Web の `?record`・`?at`・`?verify`。ゲームは日時を遊びの計算と入力の列に入れず、画面に出すだけに使う。
- `WallClock` と `wall_clock_event`: 最後に届いた日時を持つ (`known` は 1 度でも届いたか)。届いていない (headless など) 間は日時を描かない。
- `civil_time(seconds, offset)`: 秒と時差の分から年・月・日・時・分・秒・曜日 (0 日曜 .. 6 土曜) を整数だけで出す (H. Hinnant の civil_from_days。Luau にもそのまま変換できる)。`engine/tests/clock.py` が Python の暦と比べ、Mac の host が送る値を OS の時計と比べる (`--windows` で Windows 機でも)。
- Web の境界は i32 なので、UNIX 秒を渡せるのは 2038-01-19 まで。

## engine/kizu/engine/photos.kizu

- `note_photo` (1017) と `photo(notes, slot, width, height)`: そのフレームの 3D の画面 (重ねる 2D を描く前の、舞台の中の絵) を width × height 画素の小さな絵にして、枠 slot (0..`max_photos()` - 1 = 7) に取っておく。大きさは 1..`photo_max_size()` (1024)。舞台と形が違えば、真ん中から width:height の形に切り抜いてから縮める (`photo_crop`。伸ばさない)。枠は起動の間だけ持ち (保存しない)、同じ枠に撮り直すと上書きする。同じフレームに同じ枠を 2 度頼むと、後の大きさで 1 度だけ撮る。
- `photo_image(slot)`: 撮った絵を overlay の `image` で描く時の番号 (`photo_image_base()` (1000000) + 枠。範囲の外は -1)。ほかの image と同じく、色を掛ける・`set_part`・反転・回転・`dash` -1 (近い画素) が効く。まだ撮っていない枠は何も描かない (headless の shot・layout・clip (`mac_shots_*`・`win_shots_*`) は撮らずに、全部の枠を代わりの単色 `photo_stand_in_color()` で描く。並べ方を撮影で確かめるため)。撮った絵は次のフレームから描ける (撮るのは、そのフレームの 2D を重ねる前の 3D を描き終えた時)。
- `event_photo` (31): 撮れたか (a 枠、b `photo_ok()` 0 撮れた・`photo_failed()` 1 撮れなかった)。撮った次のフレームの入力で届く。枠か大きさが範囲の外・撮れない host (Roblox、3D を描かない Web (`scene: false`)、ウィンドウが隠れていて描かなかった Windows) は失敗を返す。headless (host が無い) は何も返さない。撮れる host は `event_feature` に `feature_photo` (4096) を入れる (Mac・Windows・3D を描く Web)。ゲームは頼んだ枠を自分で覚えて描き、失敗が来た枠だけ描くのをやめる (tilt が見本)。
- `photo_asks_hear`: 1 フレームの知らせから撮る物 (`PhotoAsks`) を選び、範囲の外は失敗として `PhotoResults` に入れる (Web の `photo.js` の `photoAsks` も同じ。`engine/tests/photo` が比べる)。`photo_results_send` は結果を `event_photo` にして入力に足す (Mac・Windows の begin が呼ぶ)。
- 撮り方 (Mac `encode_photos`・Windows `win_take_photos`): 頼まれたフレームだけ、仕上げ (`join_fragment`) を舞台の大きさの絵にもう 1 度描き、そこから枠ごとに `photo_fragment` で縮める (出す 1 画素が覆う範囲を、線形の読み出しで最大 8x8 回読んで平均する)。縮めた絵は CPU に読み戻し (Mac は共有のテクスチャの `getBytes`、Windows は staging の Map)、重ねる 2D の絵 (Mac は CGImage、Windows は GDI+ の bitmap) にする。重ねる 2D は CPU で描くので、絵も CPU に置く。Mac は毎フレーム描き終わりを待っているので、待ちは増えない (Windows は Map で待つ)。Web (`photo.js`) は three.js の canvas を描いた直後に、2D の canvas へ `drawImage` で切り抜いて縮める。

## engine/kizu/engine/views.kizu

- `add_view(scene, slot, eye, target, fov, width, height)`: そのフレームに、同じ場を別のカメラ (位置 eye・見る先 target (m)・縦の画角 fov (rad)) で描いた width × height 画素の絵を枠 slot (0..`max_views()` - 1 = 3) に頼む。大きさは 1..`view_max_size()` (1024)。範囲の外は何もしない。同じフレームに同じ枠を 2 度頼むと後の物になる。値は Scene の `views`・`view_*` に 1/1000 で持ち (`clear_scene` で消える)、頼んだフレームだけ指紋に混ぜる (使わないゲームの指紋を変えない)。上向きは主のカメラと同じく y で、ロールは無い。
- `view_image(slot)`: 描いた絵を overlay の `image`・`image_polygon` で描く時の番号 (`view_image_base()` (2000000) + 枠。範囲の外は -1)。ほかの image と同じく、色を掛ける・`set_part`・反転・回転・切り取り枠が効く。頼んでいない枠と、描けない host (Roblox、3D を描かない Web) は何も描かない。写真 (`photo_image`) と違い、絵はそのフレームのうちに描く (次のフレームに残さない)。
- 画角の決まり (`view_lens`): host は主と同じ描き方 (影・霞・にじみ・仕上げ) で舞台の大きさに描き、`photo_crop` と同じく真ん中から width:height に切り抜いて縮める。切り抜いた絵の縦の画角が fov になるよう、描く時の画角を `2 atan(tan(fov / 2) × 舞台の高さ / 切り抜く高さ)` にする (横長の枠は上下を切るので広げる)。主のカメラと同じ所と画角から見た絵を舞台の同じ場所に重ねると、主の絵とほぼ同じになる (`engine/tests/view` の same・wide)。絵の細かさは舞台の画素を超えない。
- 描き方: Mac (`render_view`)・Windows (`win_take_views`) は、重ねる 2D を描く前に、枠ごとにカメラを替えた Scene の写し (`view_scene`) を舞台の大きさの絵に描き (主と同じ途中の絵を使い回すので、大きさが変わらない限り作り直さない)、`photo_fragment` で縮める。Mac は縮めた MTLTexture をそのまま GPU の overlay (`gpu_picture_of`) で描き、CPU で描く開発ウィンドウの時だけ CGImage に読み戻す。Windows は CPU に読み戻して `view_pixels` に写す。絵が変わったら重ねる 2D の控え (`Painted`) でその枠を使う項目だけを範囲更新する。主の絵はその後に描くので、2 つ目のカメラは主の絵を変えない。描く間は写真 (`note_photo`) を撮らない。枠を使わないフレームでは GPU の描画先・staging・CPU の写しを解放せずプールして使い回し (`view_active` と `view_ready` を下ろすだけ)、要求された大きさが変わった時と終了時だけ作り直す (再表示時の再確保スパイクを避ける)。Web (`view.js`) は three.js のカメラを向け替えて (`aim`) 同じ composer で描き、2D の canvas に `drawImage` で切り抜いて縮めてから、主のカメラに戻して描く (色を掛けた写しは `untint` で捨てる)。空の球は描く直前に行列を直す (`makeSky`。直さないと 1 つ前に描いたカメラの位置の空になる)。
- 速さ: 1 枠ごとに 3D をもう 1 度舞台の大きさで描き、読み戻す (Mac・Windows は GPU を待つ)。頼まないフレームは何もしない。
- `engine/tests/view` が同じ probe を Mac の shot・Web (Chrome の three.js と `view.js`・`overlay.js`)・`--windows` で Windows の shot に撮らせ、どれにも同じことを確かめる (`check.mjs`): 頼んでも描かない時は主の絵が変わらない、絵は傾けて角を切った枠に出て前の部品を覆い後の部品に覆われる、カメラを替えると同じ overlay でも絵が替わる、主のカメラと同じ所から見た正方形と横長の絵が主の絵とほぼ同じ。Mac を基準に、host どうしの枠の中の差が主の絵どうしの差から大きく離れないことも比べる (`cross.mjs`)。

## engine/kizu/engine/mac_painted.kizu

- 重ねる 2D を CPU で描く host (Mac・Windows。名前は mac_ だが Windows も使う) が、描き直しを減らすための控え (`Painted`)。CPU で文字を形にして縁取りして塗るのは重く (文字 1 つで 0.4 ms ほど)、毎フレーム全部を描き直すと、文字の多い画面では描くだけで 1 コアを使い切っていた。
- 前に描いた overlay の項目 (32 の値)・引数・言語の表 (`Words`)・大きさを控えておき (控えは `calloc` した領域。Overlay は 650 KB あり、値で持つと stack を圧迫する)、同じなら何も描かない (Windows は GPU にも写さない)。
- 違えば、項目ごとに描いた範囲 (`PaintBox`。画素、余白 3) を持っておき、変わった項目の前と今の範囲を集める (近い物は 1 つにまとめる。32 を超えるか、面積が半分を超えたら全体を描き直す)。範囲に掛かる項目は丸ごと範囲に入れる (`painted_cover`。項目を範囲の縁で切らない。CoreGraphics は切ると 1 段階違う色を出すことがあった)。範囲ごとに切り取り枠を掛けて消し、範囲に掛かる項目を元の順に描き直す。ほかの画素は前のフレームのまま。
- 範囲は、文字は host が測る (Windows は形の範囲、Mac は行の幅と字の大きさから広めに)。ほかの種類は `shape_box` が形から広めに出す。暗がり (shade) と知らない種類は全体。
- canvas の状態 (書体・言語・画像・撮った絵) が変わったら `painted_forget` で全体を描き直す。
- 描き直さない・範囲だけ・全体のどれを通っても、毎フレーム全部を描いた絵とバイトまで同じになる (`engine/tests/painted`。Mac の shots で流し、`--win` で Windows の probe を作る)。
- Windows は全体を描き直す時も、前のフレームから変わらない先頭の部品を塗った絵 (`WinCanvas.under`。canvas と同じ大きさの BGRA) を覚えておき、それを写してから残りの部品だけを塗る (#166)。全画面の幕の濃さや画面を横切る線が毎コマ変わると全体の描き直しになり、その下の動かない部品 (角丸・画像・字) を GDI+ で毎コマ塗り直すのが垂直同期に間に合わなかった (`engine/tests/overlay_motion` の `--scene cover` で、画像 30 枚の塗りが 1 コマ 19 ms)。
  - 毎フレーム、前と比べて最初に変わった部品の番号 (`win_still_count`) を出す。覚えた絵の部品の数 (`under_count`) より前が変わったら、覚えた絵を捨てる (範囲だけ描き直すフレームでも)。書体・画像・撮った絵が変わった (`painted_forget`) か大きさが変わったら、範囲だけの時と同じく使わない。
  - 全体を描き直す時に、最初に変わった部品まで塗った所で絵を覚える (前より先まで変わらなかった時だけ。GdipFlush してから写す)。塗る順と塗り方は毎回全部を描く時と同じなので、絵はバイトまで同じ (`engine/tests/painted` は Windows で覚えた絵から描き直すフレームを 3 つ以上通す。知らせの形は 98)。
- Windows は、回っていない大きな矩形の内側を CPU で塗り、縁だけを GDI+ で塗る (`win_rects.kizu`。#171)。
- Windows は、変わる部品の上にある変わらない部品も、部品ごとに覚えた絵を CPU で重ねる (`win_layers.kizu`。#169)。先頭の層だけでは、毎コマ変わる部品 (画面を横切る線など) が重ねの下にあると、その上の動かない部品を毎コマ GDI+ で塗り直していた。知らせの形は 96 (覚えた下の層も使えば 97)。下の win_layers.kizu。

## engine/kizu/engine/frame_pace.kizu

- `note_max_fps` (1018) と `max_fps(notes, fps)`: 最大フレームレートを替える。a は 1 秒に描く数の上限 (0 = 制限なし。`max_fps_value` で 0 以下は 0、それ以外は 10..1000 に寄せる。例 30・60・120・144・240)。host は最後に受けた値を覚えていて、替えるまでずっと守る (毎フレーム出さなくてよい)。何も頼まなければ制限なしで、今までと同じ。垂直同期はそのままなので、画面の更新頻度より速くはならない (上限が更新頻度より大きければ、制限なしと同じ)。ゲームの tick は時間で進むので、上限を下げてもゲームの速さは変わらない (1 コマで進む tick が増える)。
- `FramePace` (`new_frame_pace`・`pace_hear`・`pace_wait`・`pace_frame`): 1 コマの最短の間隔を 1/上限 秒にする決まり。`pace_wait(now)` は次のコマまで待つ秒、`pace_frame(now)` はコマを始めた時に呼んで次の時刻を 1/上限 秒進める (前の時刻から足すので、平均がちょうど上限になる。1 間隔より遅れたら今から数え直す)。上限が替わると数え直す。Mac は `mac_pace` (`usleep`)、Windows は `win_pace` (高い分解能の waitable timer。取れなければ `Sleep`) で、`mac_begin`・`win_begin` の始め (入力を読む前) に待つ。待つのは 1 度に 0.1 秒まで。Web (`engine/web/frame-pace.js`) は眠れないので requestAnimationFrame を間引く: 待つ秒が 2 ms (`PACE_SLACK`) より長いコマは描かずに飛ばす (Roblox はしない)。kizu と JS の決まりは `engine/tests/frame_pace` が同じ台本で比べる。
- `engine/tests/frame_pace.py` の眠る検査 (Mac・Windows の `clock`): 上限 30 と 60 で、まず OS に 1 コマの間隔を直に眠らせて (Mac は `usleep`、Windows は高い分解能の waitable timer。engine の `mac_pace`・`win_wait` を通さない) OS の遅れを測り、次に host の `mac_pace`・`win_pace` で 1 秒分のコマを回して、コマごとに「狙った時刻 (`pace.next`)」と「戻った時刻」を出す。判定は 2 つ: どのコマも狙いより 0.5 ms 以上早く戻らず、上限の数のコマに 1 秒以上かかる (上限より速く回らない)。遅れの中央値が「OS の遅れの中央値 + 1 コマの間隔の 1/4」以下 (狙いより長く眠らない)。機械が忙しくても OS は起こすのを遅らせるだけで早めないので、前の判定は負荷で揺れない。後の判定は同じ時の OS の遅れと比べるので、負荷と OS の眠りの粗さ (手元の Mac でも素の `usleep` は 3〜4 ms、CI の macOS の仮想機では 1 コマより長く遅れる) は両方に同じく乗り、host の寝すぎ (単位の間違い・粗い timer・余計に眠る) だけが差に残る。以前は「1 秒に回った数が 27..31・55..61」で、負荷と仮想機で落ちた。今の判定は、眠らない・単位を 1000 倍違える・3 倍眠るを前と同じく落とし、前は通った 1.6 倍眠る (1 秒に 30・59 回) も落とす。

## engine/kizu/engine/frame_times.kizu (コマごとの時間)

- 環境変数 `KEGA_FRAME_TIMES=<ファイル>` を付けて起動した時だけ、Windows の host (`open_win`) がコマごとの時間を所ごとにそのファイルへ書く (#22)。付けなければ `FrameTimes.on` と `WinCanvas.clock.on` が false のままで、測る所は分岐 1 つだけになり、動き・絵・速さは今までと同じ (`engine/tests/painted` と Windows の撮り比べ、`overlay_motion` の fps)。
- 形: 1 行目は `# kega-frame-times 1 us`、2 行目は列の名前、3 行目から 1 コマ 1 行で、空白で区切った整数 (時間はマイクロ秒)。コマは `win_begin` に入った時から次の `win_begin` に入るまで。行は次のコマの始めに 1 回の `_write` で書き足す (buffer に溜めないので、落ちても書いた所までは残る。書く時間は次のコマの `log`)。
  - `frame` (1 から)・`at` (最初のコマの始めからの時間)・`interval` (コマの長さ)。
  - 所ごとの時間 (和がちょうど `interval`): `pace` 上限の fps まで待つ (`win_pace`)・`events` 入力を読む (`win_begin` の残り)・`game` `win_begin` を返してから `win_draw` に入るまで (ゲームの `app_event`・`app_frame`)・`host` 音・知らせ・カーソル・窓の大きさ・swap chain を合わせる (窓が隠れたコマは眠る 16 ms もここ)・`views` 2 つ目のカメラ (`win_take_views`)・`paint` 2D の塗り (`win_paint_canvas`)・`upload` 塗った絵を GPU へ写す (`win_upload_layer` の UpdateSubresource)・`scene` 3D の命令を作る (`win_draw_3d` と、重ねる絵を描く命令 `win_put_layer`)・`photos` 3D の絵を撮る (`win_take_photos`)・`present` 表示を待つ (Present。垂直同期と、GPU が追いつかず待たされる分)・`other` `win_draw` を出てから次のコマまで・`log` 前のコマの行を書く。
  - 2D の塗りの内訳: `items` 部品の数・`mode` 塗り方 (-1 塗らない (窓が隠れた)・0 前のまま・1 範囲だけ・2 全体・3 全体 (覚えた下の層 `WinCanvas.under` から)・4 全体 (覚えた部品の絵を重ねた。win_layers.kizu)・5 全体 (覚えた下の層と部品の絵から))・`patches` 描き直した範囲の数 (全体なら 1)・`area` 描き直した画素の数・`boxes` 部品の範囲を測る時間 (字の形を作る・引くのもここ)・`prepare` `prepare_text` の字を先に作る時間・部品の種類ごとの時間と数 `rect`・`rect_n`・`line`・`arrow`・`text`・`shade`・`image`・`ring`・`image_polygon`・`polygon` (それぞれ `_n` が数。覚えた絵を重ねた部品も、その種類の時間と数に入る)。数は塗った回数で、範囲だけのコマでは 1 つの部品が範囲ごとに数えられる。`paint` から `boxes`・`prepare` と種類ごとの時間を引いた残りが、消す・覚えた絵を写す・GDI+ の flush・前と比べる時間。
- 時間は CPU の時計 (QueryPerformanceCounter) で測る。Direct3D 11 は命令を溜めて後で GPU に渡すので、`scene` と `upload` は命令を作る CPU の時間で、GPU が描く時間は Present で待たされた分として `present` に出る。測る時は 1 つの所に QueryPerformanceCounter を 1 回、部品 1 つに 2 回 (範囲を測るのに 2 回) 呼ぶ。
- 読む道具: `python3 tools/frame_times.py <ファイル> [--over <ms>] [--top <n>] [--from <秒>] [--to <秒>]`。コマ数と fps、間隔と「待ち (`pace`・`present`) を除いた時間」の中央・99%・最大、fps が落ちた秒、重いコマ (間隔が `--over` より長い。既定は間隔の中央値の 1.2 倍) とふつうのコマの所ごと・部品の種類ごとの 1 コマあたりの時間と差、塗り方の数、いちばん重いコマ (大きい所と、塗りならいちばん重い種類) を出す。後から足した列 (`prepare`) の無い前の形のファイルは、その列を 0 として読む (前の版の exe で測った物と比べるため)。
- Windows 機で測るのは `python3 engine/tests/overlay_motion/run.py --scene cover --seconds 30 --times <手元のファイル>` (窓の process に `KEGA_FRAME_TIMES` を付け、終わったらファイルを持ってきて読む道具に掛ける)。ゲームの exe なら `set KEGA_FRAME_TIMES=times.txt` してから起動する。
- 書く物の形と読む道具は `engine/tests/frame_times.py` が確かめる (決まった時間を 6 コマ分書き、全部の列を読み戻し、所の和が間隔になり、重いコマで増えた所に字の塗りが出る。付けない時は何もしない)。
- Mac と Web には足していない。困っているのは Windows で (2D を GDI+ が CPU で塗り、どの部品の種類が重いかは OS の道具では見えない)、Mac は Instruments (Time Profiler・Metal System Trace)、Web は Chrome の Performance パネルで、コマごとの CPU と GPU の内訳が見えるため。要る時は、時刻を host が渡す形なので、同じ `FrameTimes`・`PaintClock` と列のまま足せる。

## engine/kizu/engine/rumble.kizu

- `Rumbles`: `note_rumble` をいつ送り、いつ止めるかを決める (Mac・Windows の host が使う。Web の `rumble.js` の `createRumblePlan` と Roblox の `Rumble.plan` は同じ規則を JS・Luau で書き、`engine/tests/rumble` が kizu と JS を同じ台本で比べる)。
- `rumbles_hear`: 1 フレームの知らせを順に `rumbles_set` に渡す (後の知らせが前を上書きするので、同じパッドには最後の値だけが残る)。`rumbles_set` はパッドの欲しい強さと終わりの時刻 (host の時計の ms) を覚えるだけで、送るのは `rumbles_step`。
- `rumbles_step`: パッドごとに毎フレーム呼ぶ。終わりの時刻を過ぎていて鳴らしていれば `rumble_halt`、強さが変わったか鳴らしていなければ `rumble_play`、それ以外は `rumble_none`。`new_rumbles(true)` (top up。効果に長さを付けて送る Mac と Web) は、同じ強さのまま終わりが送った効果の終わりより 50 ms 以上延びた時か、送った効果の終わりの 20 ms 前になった時にも `rumble_play` を返して、残りの長さで送り直す (毎フレーム出し直しても、送るのは数フレームに 1 回)。`new_rumbles(false)` (Windows・Roblox。モーターは止めるまで回る) は送り直さない。
- `rumbles_left_ms`: 終わりまでの ms (送る効果の長さ)。

## engine/kizu/engine/overlay.kizu

-  次の説明

```text
画面に重ねる 2D の描画コマンド列 (文字・四角・線・矢印・周りの暗がり・画像)。host は出した順に重ねて描く
(Web は canvas、Roblox は ScreenGui の Frame と TextLabel)。座標は input.kizu の画面の座標 (高さ 1000)。
key はゲームが付ける番号で、フレームをまたいで同じ物には同じ番号を付ける (Roblox は key ごとに GUI を使い回し、
変わった値だけ書き換える)。色は 0xRRGGBB、alpha は 0..1000。
種類ごとの数の意味:
  rect     (x, y) 中心、(w, h) 大きさ、rot 回転 (mrad)、alpha は上の、alpha2 は下の不透明度 (縦のグラデーション)、
           line と stroke は縁の太さと色、line2 は角の丸み。
  line     (x, y) から (w, h) へ。line は始めの太さ、line2 は終わりの太さ (先細り)、dash は破線の長さ (0 で実線)。
  arrow    (x, y) から (w, h) の先へ。line は軸の太さ (0 なら頭だけ)、line2 は頭の長さ、rot は頭の幅、dash は破線。
  text     (x, y) を align (0 左端・1 中央・2 右端) と、縦は数字と大文字の高さのまん中に合わせる (基準線は y からフォントの
           cap height の半分だけ下。複数行なら行の組のまん中)。h は文字の大きさ、w は入る幅
           (はみ出すなら小さくする。0 なら制限なし)、rot は回転、line と stroke は縁取りの太さと色。
           文言は text (文言の番号) を name (別の文言の番号、無ければ -1) と a b c (数) で埋める ({name} {0} {1} {2})。
  shade    画面の周りを暗くする (alpha が強さ)。
  image    画像 (透明つきの PNG)。(x, y) 中心、(w, h) 大きさ、rot 回転、text は画像の番号 (Assets の images)、color は掛ける色
           (0xFFFFFF ならそのまま。透明を掛ける前の色に掛ける)、alpha は濃さ。Roblox は描かない。
  ring     輪のゲージ。(x, y) 中心、w 半径、line 太さ、a は描く割合 (0..10000)。上から時計回りに描き、rot は始めの向き (mrad)。
           端は切ったまま (丸めない)。Roblox は描かない。
  image_polygon (8) 画像の破片。(x, y) 基準点、rot 回転、text 画像の番号。3〜8 頂点を耳切りで三角形に分けて arg_* (kind 5 が xy、6 が uv) に積む。Roblox は描かない。
  polygon (9) 単色塗り＋枠線の任意 2D 多角形 (凸・凹対応)。(x, y) 基準点、rot 回転 (mrad)、color 塗り色、alpha 塗り不透明度、alpha2 枠線不透明度 (既定は alpha、`set_stroke_alpha` で独立指定)、line と stroke が枠線の太さと色、dash が破線の長さ。3〜64 頂点 (`max_polygon_points()`) を arg_* (kind 5 が xy) に 1 頂点 1 スロットで積む。Web (Canvas2D)・Mac (CoreGraphics)・Windows (GDI+、FillModeWinding) で非ゼロ巻き規則・round join・butt cap を揃えて描き、Roblox は無視する。
太さ (line と、line の line2) は画面の単位の 1/10。
grid はドットの格子 (画面の高さのドットの数。0 なら揃えない)。ドット絵のゲームが付けると、host は回していない四角の縁と
文字の位置を、その格子 (画面の左上から、縦横同じ大きさのドット) のピクセルに揃える。並べた四角の間にすき間もにじみも出ない。
```

- `push`: 1 つ足して番号を返す (いっぱいなら -1。足りないのはゲームの側の誤りだが、画像が欠けるだけにする)。
- `rect`: 四角 (中心と大きさ)。番号を返すので、回転・縁・丸み・グラデーションは set_* で足す。
- `arrow`: 矢印。width は軸の太さ (0 なら頭だけ)、head は頭の長さ、spread は頭の幅。
- `text`: 文字 (文言の番号 text を name と a で埋める)。size は文字の大きさ。番号を返す。
- `raw_text`: 任意の生 UTF-8 文字列 (`[]u8`) を文言テーブルの置換 (`{0}`・`{name}`) 無しでそのまま描く。`Overlay` の構造を増やさずに既存の `arg_*` プール (`arg_kind_raw()` = 7、`arg_value` に下位 6 バイト・`arg_extra` に長さ 1..8 と上位 2 バイト、1 スロット 8 バイトで最大 `overlay_raw_capacity()` = 32768 バイト、1 項目 2048 バイトまで。超過時は UTF-8 文字境界で安全に切り捨てる) へ詰め、`text = -1`・`name = -2` で識別する (`is_raw_text`)。既存の `emit_overlay` (`draw_arg`) と `overlay_fingerprint`・`clear_frame` (`args_used = 0`) をそのまま共有するため、使わないゲームの wasm 大きさ・スタック・ハッシュを一切増やさない。返る項目番号に `set_align`・`set_width`・`set_wrap`・`set_clip`・`set_shadow`・`set_turn`・`set_button` がそのまま効き、Mac・Windows (`fill_text` / `copy_raw_text`)・Web (`host.js` → `overlay.js` の `appendRawBytes` / `fillText`)・Roblox (`Text.luau` の `Text.raw` → `Overlay.luau`)・`layout`・`play` で共通に扱える。
- `image`: 画像 (Assets の images の番号 image_id) を中心 x y・大きさ w h に置く。color を掛け (白ならそのまま)、alpha の濃さで重ねる。番号を返すので `set_turn` で回せる。縮めて描いてもぎざぎざにならないよう、host は質の高い縮小で描く (Web は canvas の `imageSmoothingQuality = "high"`、Mac は CoreGraphics の高い補間、Windows は GDI+ の HighQualityBicubic)。色は Web と Mac は画像のピクセルに掛けた画像を作って (Web は色ごとに 1 度作って使い回す)、Windows は ColorMatrix で掛ける。縁は透明を掛けた色のまま重ねるので黒くにじまない。Roblox の host は描かない (画像を Roblox に上げて asset id にする仕組みが無いため)。
  - (字) `set_break_middle(o, i)`: 埋めた後の文を、真ん中にいちばん近い区切り (空白・「、」・「，」) で 2 行にする (dash に 2。`set_wrap` と一緒なら 3 で、分けた後の行をさらに幅で折る)。真ん中は字数で測る (幅の広い字と `{icon:}` は 2、ほかは 1) ので、どの host も書体に依らず同じ所で分ける。空白で分けたら続く空白ごと消し、読点で分けたら読点は 1 行目の終わりに残す。区切りの前か後ろに字が無い (端の) 区切りは使わず、使える区切りが無いか、埋めた文に改行があれば 1 行のまま。差が同じなら前の区切り。埋めた値 (`{0}`・`{name}`) の中 (数の桁の区切りの空白、名前の空白) では分けない。Mac・Windows・headless は `fill_broken_text` (`fill_text_spans` が埋めた値の位置を 16 個まで覚え、`break_middle_text` が改行を入れる)、Web は overlay.js の `brokenText` (同じ規則を UTF-8 のバイトで) で、描く・`layout`・`play` の text は分けた後の文を使う。`measure_text` は分けた後の長い方の行の幅 (上の measure.kizu)。Roblox は分けない (1 行で描き、測る)。`engine/tests/middle_break` が日本語・英語・ドイツ語の文と埋めた値・端・改行で、Mac の kizu と Web の JS の分けた文・`measure_text`・host が送る区切りが同じかを確かめる (`--windows` で Windows の exe も)。
  - (字) `set_wrap(o, i, 幅)`: 幅 (単位) で行を折る (dash に 1。縮めずに行を増やし、y を行の塊のまん中にする。行は 32 まで)。折ってよい所は `wrap.kizu` の `wrap_breaks` (空白の後と全角の字の前後。行頭に来ない字 (、。」ー・小さいかな など) の前と、行末に来ない字 (「（ など) の後では折らない) で、host がその書体で測って詰める (Mac の `wrap_paragraph`・Windows の `win_wrap_paragraph`・Web の `wrapLine` は同じ手順)。Roblox は TextWrapped (Roblox の折り方) に任せる。`\n` の改行もそのまま効く。
  - (字) `set_shadow(o, i, dx, dy, 色)`: 字を dx dy (単位) ずらした影を、その字の濃さで先に塗る (1 つの item のまま。`shadow`・`shadow_x`・`shadow_y`、ずれは単位の 1/10)。Roblox は影の色のラベルを字の 1 つ下 (ZIndex は item ごとに 2 つずつ) に置く。
  - (字) 文の中の小さな絵: 文言に `{icon:<名前>}` (Assets の images の名前。拡張子は省ける) か `{icon:<番号>}` を書くと、host が字と同じ行に、高さを字の大きさ・幅を絵の縦横比にした絵を、行のまん中の高さで並べ、絵の幅だけ字を送る (幅に入れる縮小・折り返しの測りにも入る。字の濃さで描き、`set_pixelated` か `set_text_cell` の字なら近い画素で拡大)。`{icon:<名前か番号>:<倍率>}` (例 `{icon:pad_a:1.4}`。小数は 3 桁まで、0 より大きく `max_icon_scale()` = 8 まで) なら高さと幅に倍率を掛ける。行の高さと字の位置は変えず、絵は行のまん中を中心に上下へはみ出す (`measure_text`・幅に入れる縮小・折り返しは掛けた幅で数える)。最後の `:` の後が数でなければ全体を名前として読む。Mac の `draw_piece`・`draw_icon`、Windows の `win_line_width`・`win_draw_icon`、Web の `pieces`・`iconOf`・`iconParts` は同じ規則 (`wrap.kizu` の `icon_end`・`icon_named`・`icon_scale`。測った幅は `(縦横比 × 倍率 + 500) / 1000` の整数で、Web の `templateWidth` と同じ)。Roblox は画面に重ねる絵を描かないので、印を消して字だけにする (検査は `engine/tests/inline_icon`。Mac・Web と、`--windows` で Windows の shot が同じ位置に描くかを撮って確かめる)。
  - (字) 文の中のルビ (#209): 文言に `{ruby:<親>:<読み>}` (親・読みとも空でなく、中に `{`・`}`・改行を含まず 256 バイト以内。最初の `:` で区切る。壊れた印はそのまま普通の字として描く) を書くと、1 つの分割不可の塊として扱い、送り幅は `max(親の幅, 読みの幅 × 0.30)` にする (`wrap.kizu` の `ruby_end`・`ruby_colon`・`ruby_scale`、`font_widths.kizu` の `template_width`、`text_lines.kizu`・Web の `font-widths.js`・`text-lines.js`・`overlay.js` で同じ式)。親は通常の大きさ・高さで塊の中央に描き、読みは 0.30 倍の大きさで同じ色・濃さ・書体・比例縮小した縁取りと影 (`0.38` 倍) で、行の中央から `size × 0.64` 上を中心に中央揃えで描く。`set_width`・`set_wrap`・`set_wrap_mode`・`set_line_trim`・`set_break_middle`・`set_text_picture` (上端の余白に `size × 0.42` を足し、Windows は親と読みの 2 つの GDI+ パス `path`・`ruby_path` の外形を合わせて測る) のどれでも親と読みが一緒に追従する。Roblox (`Overlay.luau`・`Widths.luau`) は親文字だけに落として描き、親の幅を測る。ルビを含まない文言は描画・指紋とも変わらない (検査は `engine/tests/inline_ruby` と `engine/tests/text_width.py`)。
  - (字) `set_text_cell(o, 画素)`: ドット絵の書体の格子 (例: 12px の書体なら 12)。その overlay の字の大きさを画面の画素でその倍数に丸め (幅に入れるために縮める時は切り下げ)、字の位置を画素にそろえる (`text_cell_size`。Web の `cellSize`・Roblox の `cellSize` も同じ)。毎フレーム `clear_frame` で 0 に戻るので、ゲームは描く時に毎回出す。字の線の太さが 1 ドットのままそろう (単位の整数のままでは 12 の倍数に当たる大きさがほとんど無く、にじんだ)。
  - `set_part(o, i, x, y, w, h)`: 1 枚のシート (atlas) の一部 (左上 x y・幅 w・高さ h の画素) だけを描く (a b c と name に入れる。c が 0 なら全体)。数百の小さな絵は 1 枚のシートにまとめ、番号の上限 (`max_images()`) はシートの数で数える。Web は `drawImage` の元の四角、Mac は `CGImageCreateWithImageInRect`、Windows は `GdipDrawImageRectRect` の元の四角。
  - `set_pixelated(o, i)`: 近い画素で拡大する (ドット絵の粒を保つ。dash に -1)。Web は `imageSmoothingEnabled = false`、Mac は補間なし、Windows は NearestNeighbor (画素の位置は Half のまま)。
  - `set_flip(o, i, 左右, 上下)`: 絵を中心で反転する (flip の 1 が左右、2 が上下)。回転 (`set_turn`) の後に掛けるので、反転した絵が回る。`set_part`・`set_pixelated` と一緒に使える。反転しない絵はハッシュが変わらない。Web は `scale`、Mac は `CGContextScaleCTM`、Windows は `GdipScaleWorldTransform`。Roblox は絵を描かないので見ない。
  - `set_warp(o, i, cols, rows, offsets)` (`warp.kizu`): 絵の矩形 (`set_part` で切った所) を cols × rows (1..`max_warp_cells()` = 16) に等分した格子の頂点を、`offsets` の (dx, dy) だけずらして描く (網で歪める)。`offsets` は f64 の列で、頂点 (c, r) (左から c、上から r。0..cols・0..rows) の dx が `offsets[(r * (cols + 1) + c) * 2]`、dy がその次 ((cols + 1) × (rows + 1) × 2 個)。単位は overlay の単位で、1/100 に丸めて持つ (画面の 1 画素より細かく動かせる。1 単位は 720 行の画面で 0.72 画素)。升は (c,r)・(c+1,r)・(c+1,r+1) と (c,r)・(c+1,r+1)・(c,r+1) の 2 つの三角形で、uv は等分のまま、頂点は隣の升と同じ値を使うので継ぎ目は出ない。ずらす量は回す前・反転する前の絵の中の向きで、歪めた絵を `set_flip` が反転し `set_turn` が回す (歪みも一緒に反転して回る)。色・濃さ・`set_pixelated`・`set_clip`・`set_blend` もそのまま効く。
    - 置き場: `Overlay` を大きくしない (ゲームの App は Mac・Windows の main thread の 16 MB の stack に載るので、部品ごとに 289 頂点の列を足すと 1 部品あたり数 KB 増える)。ずらす量は `raw_text`・`polygon` と同じ共有の `arg_*` の表 (4096) に、頭の 1 つ (`arg_kind_warp()` = 8。value が cols、extra が rows) と頂点ごとに 1 つ (`arg_kind_warp_point()` = 9。value が dx、extra が dy、1/100 単位) を積む。16 × 16 で 290 を使い、表が足りない・格子が範囲の外・`offsets` が短い・絵でない時は何もしない (歪めずに描く。`image_warped` で確かめられる)。同じ絵に 2 度呼ぶと、その絵の後に何も積んでいなければ置き換える。ずらしが全部 0 なら何も積まないので、ハッシュも描き方も今の絵と同じ。
    - host: Mac の窓と shot は Metal で三角形を描く (`push_warp_verts`)。開発ウィンドウの CoreGraphics は三角形ごとに clip して描き (`paint_warp_shape`)、Web は三角形ごとに clip して別の canvas に足し算 (`lighter`) で重ねてから写す (`image_polygon` と同じ。辺を分け合う 2 つの三角形の AA が足して 1 になる)。Windows は GDI+ で三角形ごとに塗ると全画面の 16 × 16 で 1 コマ 60 ms を超えたので、CPU で塗る (`win_warp.kizu`。premultiplied の画素を画像ごとに 1 度写し、辺の交点を 2 つの三角形で同じ式で求めて、画素の中心が入る三角形 1 つだけに bilinear で塗る。外の縁は AA しない。全画面の 16 × 16 で 1 コマ +17 ms、歪めない絵の +14 ms と同じくらい)。Windows の歪めない絵は GDI+ の bicubic なので、歪めた絵 (bilinear) の方が Mac・Web に近い。Web は三角形ごとに clip するので、全画面の 16 × 16 は Chrome で +2 ms、WebKit で +16 ms (4 × 4 なら +1 ms)。Roblox は絵を描かない。升が裏返るほどずらした時の重なりは host で違う (Web と開発ウィンドウは足されて明るくなる)。
    - 検査は `engine/tests/image_warp` (ずらし 0 が今の絵と同じ画素、どの頂点も同じだけずらした絵が絵を動かした絵と同じ、白い絵を波と剪断で歪めると外周の内は白・外は黒 (継ぎ目が無い)、host どうしの差が歪めない絵の差を超えない。Mac の shot と開発ウィンドウ、Web の Chrome・WebKit、`--windows` で Windows の shot)。
- `ring`: 輪のゲージ (中心・半径・割合 0..1・太さ・色・濃さ)。host は弧で描く (Web は canvas の arc、Mac は CGContextAddArc、Windows は GdipAddPathArc)。
- `polygon` (`polygon.kizu`): 画像不要の単色塗りつぶし＋枠線つき任意 2D 多角形 (`overlay_polygon()` = 9)。`PolygonPoint { x: i32, y: i32 }` (`polygon_point(x, y)`、動的頂点列用の 64 要素バッファ `new_polygon_points()`) を 3〜`max_polygon_points()` (64) 頂点受け取り、`Overlay` の構造体サイズを増やさず既存の `arg_*` プール (`arg_kind_point()` = 5、`arg_value = x`, `arg_extra = y`) に 1 頂点 1 スロットで積む (頂点数が範囲外または空きスロット不足なら `-1` を返し状態を変えない)。`emit_overlay` (`draw_arg`) と `overlay_fingerprint`・`clear_frame` をそのまま共有するため使わないゲームの wasm 大きさ・ハッシュに影響しない。`set_turn`・`set_clip`・`set_stroke`・`set_stroke_alpha` (枠線不透明度を `alpha2` に設定、`overlay_polygon()` のみに適用)・`set_dash` に対応し、`alpha == 0` の枠線のみ・半透明塗り＋不透明枠線も 1 項目で描ける。Web (Canvas2D)・Mac (CoreGraphics)・Windows (GDI+ の `FillModeWinding`) の 3 ターゲットで非ゼロ巻き規則・round join・butt cap を揃え、Roblox (`Overlay.luau`) は GUI 制約上無視する。
- `allow_overlap`: 重なってよいフラグ (3D の物に付いて動く字・飛び出す演出の字・画像の上に重ねる数字など)。verify の layout のステップがこの物を重なりの検査から外す (画面の外へ出たかは外さない。3D の物に付く字は、その物が画面の外にある時はゲームが描かない)。描き方は変わらない。
- 部品 (`ui.kizu`。engine のコマンドだけで組み、色・字・画像はゲームが渡す): `gauge` は下地の輪 (割合 1)・割合の輪・まん中の数字 (key・key+1・key+2。字の大きさは輪の内側の 0.42、入る幅は 0.82) を置いて数字の番号を返す。`column(x, top, gap)`・`row(left, y, gap)` が `Stack` を作り、`next(&var stack, 大きさ)` が次の物のまん中 (縦なら y、横なら x) を返して、大きさとすき間の分だけ進める (`stack.at` が今の端)。`icon_text` は画像 (高さ size の正方形) の右に数字 (左揃え、大きさ size の 0.8) を置いて数字の番号を返す。部品を別の module (`ui::`) にしないのは、kizu に相対 import が無く、engine の外の module からは `<ゲームの名前>::engine` と書くしかないため。
- `layout_report` (`layout.kizu`): 画面に重ねる物のうち、字と画像 (濃さが 0 でなく、回していない物) の箱を出し、画面の外へ出た物と、字と字・字と画像の重なり (縦横とも 2 単位より深い物。`allow_overlap` の物は外す) を 1 行ずつ出して数を返す。字の幅は見積もり (ASCII 0.6・空白 0.3・3 byte 以上の UTF-8 の字 1.0 を字の大きさに掛け、入る幅で縮む。`layout_report_widths` に `TextWidths` を渡すと `measure_text` の幅)、高さは字の大きさの 0.9 (1 行増えるごとに 1.1)。画像は大きさのまま。ゲームの headless の `layout <入力列> <tick> <横の幅>` (desktop の `layout`。hello が見本) が使い、verify の layout のステップ (`tools/layout.py`) が状態ごとの初めの画面とタイトルで流す。横の幅はゲームの `verify.json` の `"layout": {"aspects": [...]}` (無ければ 1778)。
- 字の縦の位置: Web・Mac・Windows とも y を数字と大文字の高さのまん中にする。フォントの cap height は、Web は canvas で "H" の高さをフォントごとに 1 度測り、Mac は CoreText の `CTFontGetCapHeight`、Windows は GDI+ で "H" の輪郭の上の端をフォントごとに 1 度測る。枠や輪のまん中と同じ y に置けば、数字は見た目のまん中に来る。Roblox は TextLabel の行の箱のまん中に置く (フォントの寸法を読めないため)。
- `text_card` (`card.kizu`): 字の置き方を確かめる画像。暗い地に灰色の箱を 4 つ (字の大きさ 28・44・70・110) 並べ、箱のまん中に白い "80" (文言の番号 0 を `text_card_text` の "{0}" で埋める) を置き、上の行に輪のゲージ (`gauge`、半径 30・50・80、まん中に "80") を 3 つ置く。ゲームの headless の `card <出力.png>` (desktop の `card`。hello が見本) と Web の `engine/web/card.html` (同じ並びを JS で組む。ゲームの main.js・three.js・モデル・音・wasm は読まない。フォントは text_card.py が node で wasm の `font` export から聞き (`engine/tests/web_font.mjs`)、`?file=&family=` で渡す。Chrome の仮の時間の下で大きな wasm を読むと枠に収まらず落ちたため) がゲームのフォントで描き、verify の text のステップ (`tools/text_card.py`) が数字の縦のまん中と箱 (輪) のまん中の差を測る (字の大きさの 0.05 か 1 ピクセルまで)。普段の `verify` は headless で測り、`verify --web` では Chrome の検査も回す。ゲームが `text_card` を使う時に実行する。card.html は結果を title に書き (`card ok` か `card error: ...`)、`card ok` にならなければ「画像まで届かなかった」で落とす。
- `set_args`: 文字の埋める値。
- `set_stroke`: 縁取り (太さは画面の単位)。
- `set_turn`: 回転 (rad)。
- `set_width`: 文字が入る幅。
- `set_round`: 四角の角の丸み。
- `set_fade`: 四角の下の不透明度 (縦のグラデーション)。
- `set_button`: 押せる物にする (押されると host が event_button でこの番号を返す)。
- ドットの格子は使う時だけ混ぜる (使わないゲームのハッシュを変えない)。
- `GameFont`: ゲームが同梱するフォント。ゲームは `game::font()` に 1 か所で書き、desktop は `Assets` で、Web は browser の `font` export (`emit_font`) で渡す。file はアセットのルートの fonts から読む (Web はページの隣の fonts/ を FontFace で)。mac_name は PostScript 名、family はフォントの名前 (Web の FontFace の名前。Windows は名前で探さず、足したファイルの先頭のファミリーを使う。GDI+ が探す名前は太さまで入った名前の表の 1 番で、ゲームが書く名前と食い違いやすいため)。読めなければ host は止まる (既定のフォントへ落とさない)。
- `Assets` (`assets.kizu`): ゲームのアセットの表 (フォント・効果音の表・メッシュの表・画面に重ねる画像の表)。アセットの場所は書かず、host がアセットのルートで決める: .app は Contents/Resources、Windows は exe の隣の同名の `.pak` (無ければ個別フォルダ)、headless (build/<名前>) は build/<名前>-assets (native の build が fonts・audio・images を <ゲーム>/web から、meshes を build/<名前>-meshes から symlink で張る)。中は fonts/<file>・audio/<名前>.wav (Mac は .mp3 も)・meshes/<名前>.mesh・images/<file> (画像の表の名前はファイルの名前そのまま。例 `star.png`。番号は `max_images()` = 512 まで)。Web は browser の binding の `images` export が `emit_images(名前の関数, 数)` で同じ表を渡し、host がページの隣の images/ から始める前に全部読む (読めなければ止まる)。言語ごとの画像: images/ja/<file>・images/en/<file> があれば、host はプレイヤーの言語 (Mac は `mac_japanese`、Windows は `win_japanese`、Web は `chooseLanguage`) の物を images/<file> より先に使う (大きさは同じにする。Web はどれがあるかを build が engine/images.txt に書く)。`mac_use_assets`・`win_use_assets` (と shot) は `mac_assets_ready`・`win_assets_ready` で確かめてから読む。確かめるのは、在るか・メッシュの頭 8 byte・画像が読めるか (images/<file> と、在れば両方の言語の物)。`mac_check_assets`・`win_check_assets` (headless の `assets` と verify の assets のステップ) はそれに加えて、images/ja・images/en に表に無い名前のファイルが無いか (. で始まる物は見ない) を確かめ、悪い物を全部出す。BGM (songs) は対象にしない。
- `system_font`: 同梱のフォントを使わない (host の既定のフォントで描く)。
- 加算 (`set_blend(o, i, blend_add())`。既定は `blend_normal()`): 部品の「色 × alpha」を、その下に見える色 (先に描いた 2D と 3D の画面) に足す (overlay の `blend` は u8、0 普通・1 加算。0 でない時だけハッシュと `draw_blend` に入る)。後に描いた普通の部品は、その光も普通に覆う。式は最後の絵で「普通の重ね方の絵 + 光」で、Mac・Windows・Web で同じ (0..255 に収める所だけ順が違い、明るい所で 1 段階ずれうる)。
  - Mac (`paint_item`): 部品の範囲 (`blend_box`) の alpha を `Canvas.alphas` に取っておき、範囲で切り抜いて plus-lighter (27) で描き、alpha を戻す。重ねる 2D の絵 (alpha を掛けてある BGRA) は色だけが増え、Metal が「2D + 3D × (1 - alpha)」で重ねる時に光が 3D にも足される。
  - Windows (`win_paint_item`): GDI+ に加算が無いので、部品を同じ大きさの光の絵 (`WinCanvas.light`。初めて使う時に作る) に範囲で切り抜いて描き、`add_light_bytes` (mac_painted.kizu) で色だけを足して光の絵を消す。重ね方は Mac と同じ。
  - Web (`overlay.js` の `drawOverlay` の `style.light`): canvas は alpha より明るい色を持てないので、光は別の canvas (host.js が初めて使うフレームに作る) に lighter で描き、後の普通の部品はそこから destination-out で同じ形を消す。ページはその canvas を `mix-blend-mode: plus-lighter` で重ね、録画と画像 (`compose`) は lighter で足す。`style.light` が無い時 (card.html など) は 2D の中だけで足す。
  - Roblox は加算を持たないので普通に描く。スクリーン合成は、下の 3D の色を 2D の側で知れず 3 つで同じにできないので無い。
  - `engine/tests/blend` が同じ絵の加算あり・なしを Mac・Windows (`--windows`) の shot と Web (Chrome・WebKit の compose とページ) で撮り、差が「色 × alpha」か (2D の上・3D の上・後の部品の下・文字・輪) を比べる。描き直さない仕組み (#94) との組は `engine/tests/painted` が加算の部品を入れて比べる。
  - Web の検査 (`browser.cjs`) は時間ではなく合図で待つ: ページが済んだら `blendDone` (exposeFunction) を呼び、ページの例外・落ちたら失敗にする。ページの絵の比べは、node が撮った PNG の base64 をページに返し、ページの中で読んで比べる (前は 640x360 の画素を [r, g, b] の配列にしてページ → node → ページと渡し、忙しい機械では 1 枚 60 秒を超えて 180 秒の上限に当たった)。ブラウザごとに起動・ページ・描画・画面の比べ・閉じるの秒を出す。`run.py` の 180 秒は止まった時の保険で、待ちには使わない。
- 書体を 2 つ以上使う: `Assets` の `fonts(番号, 言語)` と `font_count` が 1..font_count の書体 (見出し用など) を返し、番号 0 は今までどおり `font` (言語ごとは `GameTexts.font`)。言語ごとに違う書体を返せば (中国語・韓国語は CJK の書体など) host はその言語の物を使い、空の file (`system_font()`) は host の既定の書体。字ごとに選ぶのは `set_font(o, i, 番号)` (overlay の `font` は u8、0..3。0 でない時だけハッシュに入る)。Mac は `canvas_more_fonts` が CoreText に登録した名前を、Windows は `win_canvas_more_fonts` が GDI+ の private font の face (family・ascent・cap・太さ) を番号ごとに持ち、字を描く間だけ入れ替える。Web は browser の `font` export が `emit_more_fonts(fonts, font_count)` で渡し (`give_more_font`。言語 0 は言語に依らない物、ほかは違う物だけ)、host が `style.fonts` にして overlay.js が `it.font` で選ぶ (`draw_font` は 0 でない字だけ)。Roblox は書体の番号を見ない (`options.font` の 1 つ)。`mac_check_assets`・`win_check_assets` は全部の言語の書体のファイルがあるかも確かめる。番号の上限は `max_fonts()` = 4。
- `set_xy(o, i, x, y)`・`set_size(o, i, 大きさ)`: 積んだ後の物を動かす・字の大きさを替える (幅を測ってから並べ直す・縮める時に使う)。
- (字) `set_text_scale(o, i, 横, 縦)`: 字 (`text`・`raw_text`) を揃えの点 (x と、数字と大文字の高さのまん中の y) を中心に横・縦別々の倍率で描く (着地でつぶれる字・ばねで伸び縮みする見出し)。行の組み立て (入る幅で縮める・`set_wrap` の折り返し・絵の並び) は倍率を掛ける前の大きさで決め、出来上がった字の塊を、回転 (`set_turn`) の後に拡大するので、縁取り・影のずれ・文の中の絵も同じ倍率で伸び、回した字は字の向きに沿って伸びる。倍率は字では使っていない `line2` に `横 × 32768 + 縦 + 1` (どちらも 1/1000。0..`max_text_scale()` = 30。負の数と NaN は 0) で持ち (`text_scale_x`・`text_scale_y` で読む)、等倍は 0 のままにする。どちらかが 0 なら描かない (`text_hidden`)。欄を足さないのは、Overlay を大きくすると `--opt` の wasm で App を何度も積む関数のスタック (約 8MB) があふれるため (32KB 増やすと hello の wasm が落ちた)。既定 (1, 1) の字はハッシュ (`overlay_fingerprint`)・Web への出力・絵が今と同じ。字に `set_round` は効かない (`line2` を守る)。`measure_text` は横の倍率を掛けた幅を返す (`text_width`・`fit_size` は倍率を知らない)。`layout_report` の箱も揃えの点を中心に縮める。Web は overlay.js が `line2` を読んで canvas の `scale`、Mac は `CGContextScaleCTM`、Windows は `GdipScaleWorldTransform` (どれも回転の後)。Mac・Windows の描き直す範囲 (`text_box`・`win_text_box`) も同じ倍率を掛ける。押せる範囲 (`set_button` の w h) は倍率に従わない。Roblox は読まない (倍率 1 で描く)。`engine/tests/overlay` が Mac・Windows・Web で同じ画素の検査 (横 1.5・縦 0.5 の "H" の大きさと揃えの点、0 で描かないこと) を流す。hello はクリアの見出しがばねで伸び縮みするのが見本。
- (字) `set_text_picture(o, i, base)` (#173): 字を決めた大きさ base (舞台の単位。1..`max_text_picture()` = 256、0 以下で戻す) で一度塗った絵にして、今の大きさ h へ `h / base` 倍 (`text_picture_scale`) に拡大・縮小して写す。下の text_picture.kizu。値は字では使っていない `flip` に持つ (`text_picture`。`set_flip` は字には効かなくした)。欄を足さないのは `set_text_scale` と同じ理由 (Overlay を大きくすると wasm の stack があふれる)。`flip` は今までも Web への出力・Luau・`overlay_fingerprint`・描き直しの控え (`item_values`) に入っているので、境界と hash は変わらず、使わない字の絵も今と同じ。意味は「同じ字を大きさ base・縁取り・影・幅もそのままで組んで描き、それを揃えの点を中心に `h / base` 倍した物」で、`set_text_scale(h / base)` を掛けた大きさ base の字と同じ形になる (`layout_report` の入る幅も `h / base` 倍。`measure_text` は字の幅が大きさに比例するので今のまま)。
- (字) `set_line_step(o, i, 送り)` (#186): 行の送り (1 行目の頭から 2 行目の頭までの距離。舞台の単位) を、そのときの大きさ h との比 (1/10000。0 は既定) にして `line_step` の欄に持つ (`text_line_step` が比を返し、既定は `default_line_step()` = 1.1、上限は `max_line_step()` = 20)。host は今まで `大きさ × 1.1` と書いていた所 (行の頭の位置・描き直す範囲・絵の範囲・`layout_report` の高さ) を `大きさ × text_line_step` にする。比で持つのは、host が行を並べる大きさが h のままとは限らない (入る幅で縮める・`text_cell` に揃える・`set_text_picture` は大きさ base で塗る) ため。既定の字は掛け算の順も今と同じなので絵は変わらない。欄を足したのは、使っていない欄が字に残っていないため (`line2` は `set_text_scale`、`flip` は `set_text_picture`、`dash` は折り返し・`set_break_middle`)。App は `heap_zeroed` の上で作る (#120) ので 16KB 増えても `wasm_stack_kb` の予算に収まる。Web へは `font`・`blend` と同じく 0 でない字だけ `draw_line_step` で送る。値は `overlay_fingerprint`・描き直しの控え (`item_values`)・Windows の字の形の鍵 (`win_shape_key`)・Mac の字の絵の鍵 (`text_quad_keys`)・Web の絵の鍵に入る。`engine/tests/line_step` は 3 行の字 (指定無し・送り 96・折り返して送り 80・送り 96 の絵) の大文字の帯の重心を測り、送り (2 つの平均は 0.5 画素、1 つずつは 1 画素。Mac と Web は基準線を画素に揃える)・塊の真ん中 (2 画素)・host どうしの行の距離 (1 画素) を比べる。
- (字) `set_wrap_mode(o, i, 分け方)`・`set_line_trim(o, i)`・`measure_lines(&w, o, i)` (#194): 欄は足さず、字の `dash` を bit にする (1 = `set_wrap`、2 = `set_break_middle`、4 × 分け方 (0..2)、16 = 切り詰める。`text_wraps`・`text_breaks_middle`・`text_wrap_mode`・`text_trims` が読み、Web と Roblox も bit で読む。-1 は今までどおり `set_pixelated`)。指定が無い字の `dash` は今と同じ 0..3 なので、絵・ハッシュ・Web への出力は変わらない。
  - 行の決め方 (`text_lines.kizu`): 分け方 1・2 か切り詰める字 (`text_counts_lines`) は、host の書体で測らず、字の並び (`LineUnits`。書記素・埋めた値・`{icon:}` が 1 つずつ) の整数の幅で決める。幅は大きさ 1000 の時の単位で、ASCII の字は `TextWidths` の `glyphs` (書体のファイルの送り幅)、ほかの字は見積もり (U+0800 より前 600・ほか 1000)、埋めた値は `placeholder_width` (`measure_text` と同じ)、絵は縦横比 × 倍率。字詰めは入れない。比べるのは `幅の和 × 大きさ (o.h。set_text_picture は base) ≦ 箱の幅 (o.w) × 1000` の整数なので、画面の画素や host の書体に依らず Mac・Windows・Web で同じ行になり、ゲームの `measure_lines` (host が送った並びから同じ `LineUnits` を作る) と合う。host の書体で測らないのは、CoreText・GDI+・canvas の測り方が 1 画素の違いで分け目を変え、ゲームの数と合わなくなるため。書体の本当の幅とは少し違う (日本語は全角 1000 なのでほぼ同じ、ASCII は書体の送り幅で字詰めだけ違う、ほかの字と同梱しない書体は見積もり) ので、切り詰めた行が箱をわずかに越えるか、手前で切れることはある。分け方 0 の字は今までどおり host が書体で測って折る (`measure_lines` は同じ並びで `wrap_breaks` と同じ規則で数える見積もり)。
  - 分け方: 1 は「空白の後ろ (空白でない字の前)」だけで分ける。空白の無い語は箱を越えて 1 行に並ぶ (今までの分け方 0 の 1 語と同じ)。2 は 1 と同じに詰め、行の頭の語だけで箱に入らない時は、その語を入るだけの書記素 (1 つは必ず) で行にし、残りから続ける (CSS の `overflow-wrap: break-word` の形。行頭に来ない字の決まりは見ない)。行の終わりの空白は数えず描かない。書記素は、結合文字・濁点の結合・異体字セレクタ・ZWJ とその次の字・肌の色・タグ・国旗の 2 字を前の字に付ける (`grapheme_end`。Web は `text-lines.js` の `graphemeEnd`)。空白は ASCII の空白だけ (全角の空白は字)。改行は今までどおり必ず分ける。
  - 切り詰め: 行ごとに、頭から幅の和が箱に入る所までの書記素だけを描き (入らない字から後は描かない)、切った後の終わりの空白も落とす。揃え (`set_align`) は切った後の行の幅で決める。`set_wrap` が無く `set_width` だけの字は小さくせずに切る。
  - `set_break_middle` と重ねた時は、埋めた後の文のバイトではなく字の並びの上で真ん中の区切りを選ぶ (`break_units_middle`。字数は書記素ごと (幅の広い字と絵は 2) なので、結合文字のある文だけは、分け方 0 の字と 1 字ずれることがある)。
  - host: Mac (`text_layout`) と Windows (`win_text_shape`) は `fill_text_holes` (埋めた値と、埋めずに残した印の場所を 32 個まで覚える) で埋め、`host_text_lines` (`mac_lines.kizu`。Mac と Windows で使う) で行のバイトの範囲を得る。host は描く道の中で同じ `TextWidths` を自分で作って持つ (canvas の heap の `HostWidths`。言語と文言の数が変わった時に `measure_widths` で作り直す。`canvas_use_assets`・`win_canvas_assets` (`mac_use_assets`・`win_use_assets`・shot を開く所) で受けた Assets の書体を使う) ので、ゲームの表と同じ数になる。Web は `text-lines.js` (同じ手順を JS で。`overlay.js` の `countedLines`) が、`host.js` の渡す書体の寸法 (`metrics`) と絵の縦横比 (`iconRatio`) で測る。`layout_report` もこの字は同じ行の数と行の幅で箱を作る (小さくしない)。
  - 限り: 埋めた値は 1 つの字として扱い、中では分けない (中の改行も行にしない)。埋めた所は 32 個まで。Roblox は分け方と切り詰めを読まず、今の折り返し (TextWrapped) で描く。
  - `engine/tests/wrap_mode`: 日本語 (空白の少ない長い文・空白の無い文・行頭に来ない字)・英語 (長い語)・埋めた値・絵・改行・`set_break_middle`・`raw_text`・`set_line_step` と `set_clip`・`set_text_picture` を 3 つの分け方と切り詰めの有無で並べ、見積もりの幅と作った書体の幅の両方で、ゲームの `measure_lines` と host の行 (Mac の kizu・Web の JS・`--windows` で Windows の exe) がバイトまで同じかと、分け方の約束 (空白でだけ・長い語だけ字で・切った行の幅) を確かめる。Mac の shot・Chrome・WebKit・Windows の shot (WARP) で 7 つの字の行の帯が `measure_lines` (`set_clip` の字は枠の中の行) と同じ数か、切り詰めた字が箱の右を越えないか、切り詰めない字は越えるかを見る。

## engine/kizu/engine/text_picture.kizu

-  次の説明

```text
set_text_picture の字を、決めた大きさで一度塗った絵を拡大・縮小して描く (#173)。3D の場所に付けた札の字は、カメラが寄ると
大きさと縁取りの太さが毎コマ変わる。今の描き方は大きさごとに字の形と被覆を作り直すので、Windows では縁取りを GDI+ で毎コマ
塗り直し、1 コマ 30〜43 ms 掛かることがあった。絵の拡大・縮小なら、大きさが変わっても塗るのは 1 回で、3D の札に絵を貼った時と
同じ見え方になる。Web・Mac・Windows は同じ作りにする (host によって見え方を変えない):
1. 字を、大きさ base・位置 (0, 0)・回転なし・濃さ 1 の部品として、今の字と同じ手順で塗る (picture_item が 1 つの部品の
   Overlay に写す。縁取り・影・幅・文の中の値・書体はそのまま)。色は alpha を掛けた BGRA (RGBA)。
2. 縮める段を 2x2 の平均で作る (picture_halve。段 n+1 の画素は段 n の 2x2 の和 + 2 を 4 で割る。外は透明。段 n の画素は
   base の絵の 2^n 画素で、原点は同じ)。
3. 段を選ぶ (picture_level): 絵の画素 1 つが画面の 1 画素以上になる中で最も小さい段 (倍率 × 2^n ≤ 1 を満たす最大の n、
   倍率は h / base に set_text_scale の大きい方を掛けた物)。段の中では 0.5〜1 倍の縮小か、段 0 からの拡大。
4. 段の絵を、外に透明な 1 画素の枠を付けて、揃えの点を中心に回転・倍率を掛けて bilinear で写し、部品の濃さを全体に掛けて
   SourceOver で重ねる。
```

- 段を混ぜる (trilinear) のはやめた: Web の canvas は 2 つの段を混ぜて描けない (globalAlpha で重ねると、重ねの式が違う)。段は 0.5〜1 倍の範囲で切り替わるので、切り替わるコマの絵の差は小さい。GPU の mipmap と `imageSmoothingQuality` の段の選び方は host ごとに違う (Metal は四捨五入、Chrome は実装次第) ので使わず、段は自分で作って選ぶ。
- 透明な枠を付けるのは、GPU と canvas の bilinear が端で端の画素を伸ばす (clamp to edge) ため。枠があれば、外を透明として読む CPU (Windows) と同じ絵になる。
- 濃さは絵の全体に掛ける: 今の字は層ごと (影・縁取り 0.85・字) に濃さを掛けて重ねるので、濃さが 1 未満だと縁取りの下の字が透けるが、絵の字は透けない (3D の札に貼った絵を薄くしたのと同じ)。濃さを絵に入れると薄れる字のたびに塗り直すため。
- 見え方の違い: 縮める時は段の平均と bilinear で、細い縁取りや字の角が今の字より少しにじむ (大きさ 16 で画素の差の平均が 8〜14。外形の端は 1 画素以内)。base より大きいと拡大でぼける (base の 1.25 倍で縁が少し柔らかい)。base と同じ大きさで回していなければ、今の字とほぼ同じ (Mac はバイトまで同じ、Web は 0.01、Windows は 1.4。Windows の今の字は位置を 1/4 画素に揃えるため)。
- 検査 (`engine/tests/text_picture`): 4 つの字 (縁取り・影・回した字・左揃え) を大きさ 16・40・72・128・160 で、絵 (base 128) と、同じ字を大きさ 128 で組んで `set_text_scale` を掛けた字に描かせ、host ごとに外形の端・濃さの量・画素の差の平均を比べる (`check.mjs`)。Mac と Web (Chrome・WebKit)・Windows (`--windows`) の絵どうしの差は、字どうしの差 (書体と塗り方の違い) より大きくならない (`raw.mjs cross`)。

## engine/kizu/engine/win_pictures.kizu

-  次の説明

```text
Windows の set_text_picture の字 (text_picture.kizu)。絵は今の字と同じ GDI+ の手順 (win_draw_text_direct) で作業用の面に
塗って写し、縮める段は使う時に作る。写すのは CPU で、変わった範囲 (WinCanvas.area) と切り取り枠の中だけ、
画素ごとに段の 4 画素を 8 bit の重みで bilinear に混ぜ (2 つの色ずつ 32 bit で)、濃さを掛けて GDI+ の SourceOver と同じ式で重ねる。
```

- 引く鍵は、絵にした部品の文言の形の hash (`win_cached_shape`。文・大きさ base・幅・揃え・書体・舞台の高さ) に、色・縁取りの色と太さ・影の色とずれを足した物。256 の組 (8 way) で古い物から捨て、全部で 64 MB を超えたら古い順に捨てる。位置・大きさ・回転・濃さ・`set_text_scale` は鍵に入れないので、毎コマ大きさが変わっても絵は 1 回だけ塗る。
- GDI+ の絵は色が alpha を 1 超えることがあるので、写す時に色を alpha までに切る (超えたまま重ねると隣の色へ繰り上がる)。
- 段ごとに、行の中で 0 でない画素の左端と右端を持ち (`win_level_spans`)、回していない字は、列ごとの段の画素と重みを先に表にして、行ごとに字のある範囲だけを写す (`win_put_straight`)。回した字は画素ごとに段の座標を進めて写す (`win_put_picture`)。どちらも同じ画素になる。
- 描き直す範囲 (`win_picture_box`) は、絵の範囲に段の画素 1 つと 1 画素を足して倍率を掛け、回した箱。`prepare_text` に渡した絵の字は、出す前に絵を作る。
- 測った値 (`engine/tests/overlay_motion` の `--scene grow` と `--scene picture`。Windows 機の 1280x720 の窓、160 Hz、60 秒。縁取りした字 6 個が 1 秒で大きさ 8 → 160 に大きくなり、毎コマ横へ 1 単位ずれる): 今の描き方は平均 160 fps・CPU 102%・字の塗り 1.19 ms (6 個)・重いコマ (7.5 ms 超) 39・最大の間隔 16.5 ms。絵では 160 fps・CPU 36%・0.58 ms・重いコマ 2 (起動の 1 コマ目と次)・最大 14.4 ms (1 コマ目)。

## engine/kizu/engine/scene.kizu

- `Scene`: 次の説明

```text
3D の描画コマンド列。ロジックは「形」と「モデル」を並べてカメラを決めるだけで、実際の描画は host が行う。
形は Roblox の Part にそのまま写せるもの (中心、大きさ、向き、色、マテリアル、形の種類、不透明度)。
モデルは、ゲームが host に渡す作り方で描く物 (細かい形や動きを持つ物)。ロジックは種類・位置・向き・色・bit・値と、
モデルごとのマーカー (5 つの整数。意味はモデルが決める) だけを渡す。
向きは yaw (y 軸)、pitch (x 軸)、roll (z 軸) の順に回す (three.js の Euler "YXZ"、Roblox の CFrame.fromEulerAnglesYXZ と同じ)。
長さは mm、角度は mrad、そのほかの小数は 1/1000 単位の整数で渡す (browser の境界は f64 を通せないため)。
座標は x が左、y が上、z が前。
```

- `material_plain`: 形のマテリアル。host はこれで質感を決める (Roblox の Material にそのまま写せる)。
- `material_glow`: 自分で光る (影を受けず、明るい所はにじむ)。
- `material_custom`: ゲームが足すマテリアルの k 番目 (0 から)。質感はゲームが host に渡す (Web は config.materials、Roblox は options.materials)。
- `shape_block`: 形の種類。ball は直径 w の球、cylinder は x 軸に沿った長さ w・直径 h の円柱、 ring は xz 平面に寝た輪 (外の直径 w、内の直径 d、厚さ h)。
- `opaque`: 不透明度の最大 (alpha はこれに対する割合)。
- `clear_scene`: 描き直す前に空にする (配列はそのまま使い回す)。
- `mm`: m を mm の整数に。
- `add_shape`: 形を 1 つ足す (位置・大きさは m、向きは rad、alpha は 0..1)。容量を超えたら index の範囲検査で止まる。黙って捨てない。
- `add_model`: モデルを 1 つ足す (位置は m、向きは rad)。id はフレームをまたいで同じ物に同じ番号 (host がモデルを使い回す)。 kind・bits・value の意味はゲームのモデルが決める。容量を超えたら index の範囲検査で止まる。
- `add_mark`: モデル id にマーカーを 1 つ足す (5 つの小数は 1/1000 単位の整数にして渡す。意味はモデルが決める)。
- `add_light`: 点のライトを 1 つ足す (power は 0..1、強い光で 1。range は m)。16 個を超えた分は捨てる。
- `add_spot`: スポットのライト (向き・円錐の半分の角 rad・影を落とすか)。影を落とすスポットは host が 4 つまで (円錐が広くても 1 枚の地図で撮るので、天井のライトを下向きの広いスポットにすれば部屋に影が落ちる)。
- `add_mesh`: メッシュを 1 つ足す (番号・位置・3x3 の行列 (行の順)・大きさ・掛ける色・光り方 0..1)。既定は `max_meshes()` (512) 個まで (`set_mesh_budget` で `mesh_capacity()` (4096) 個まで拡張できる)。番号ごとの名前はゲームが `emit_mesh_name` で始めに渡し、Web の host は `<名前>.glb` を読み、Mac と Windows の host は `tools/mesh.py` が glb から焼いた `<名前>.mesh` を読む (`feature_mesh` のある host だけ。無い host には箱やボールを出す)。上限を超えた分は描かず、`scene.meshes_lost` に数える (Mac と Windows の host は `scene_warn.kizu` の `warn_scene_lost` で実予算・超過数を 1 度だけ出し、Web は `host.js` が超過数を 1 度だけ console に出す。`verify.json` の budgets の `meshes_lost` で落とせる)。
- Web の起動 (`engine/web/boot.js`): host は `start` の始めに、最初のコマに要る物 (`app.mjs`・`app.wasm`・`look.js`・three.js・文言の一覧と、模型を使うゲームは GLTFLoader) を一度に取りに行く。1 つずつ待つと、通信の往復がファイルの段の数だけ積み重なるため。wasm は `compileStreaming` で読みながらコンパイルする (配信が `application/wasm` を付けない時は読み終えてから)。wasm が動いたら、文言・書体・画像を取りに行ってから `exports.meshes()` (コードで作る形) と WebGL の準備を進め、読み終わりを待つ間に CPU の仕事を重ねる。どれかが読めなければ `start` がその理由で落ちる (検査は `engine/tests/boot.mjs` と `engine/tests/web_boot`)。
  - 最初のコマのシェーダー (`look.js` の `prepare`): 描きながら使うと、プログラムを 1 つ使うたびにリンクを待つので、待ち時間が足し算になる。そこで最初のコマは、`renderBufferDirect` を差し替えて描かずに 1 度回し、描く組 (材質・面の向き・描画先・レイヤー・光) を集め、同じ条件の `renderer.compile` でリンクを一度に始め、全部の `isReady` (`KHR_parallel_shader_compile`) を待ってから本当に描く (38 本のプログラムで 224 ms が 74 ms。待つ間も頁は止まらない)。用意した後は材質の `needsUpdate` を立てる: three.js は面の向きだけの違いではプログラムを選び直さないので、用意の順で選ばれた物が残ると、用意しない時と違う物で描くことがある。絵は用意しない時と同じになる。集めたメッシュは `Object.create` の親にしない (V8 が親になった物の型を 1 つずつ分け、後の毎コマの JS が 6% ほど増えた)。拡張の無いブラウザでは今まで通り描く時に待つ。`?at`・`?record`・`?verify`・`?dev` は用意をしない。
  - 進み具合 (`start` の `onProgress`): `host`・`wasm`・`look`・`meshes`・`assets`・`stage`・`draw` に決まった割合 (`SHARES`) を配り、`wasm` と `meshes` は届いたバイト、`draw` は用意できたシェーダー、ほかは終わった数で進める。割合は減らない。最後の `ready` (1) は最初のコマを描いた続きで、画面が替わる前に呼ぶので、そこで読み込みの表示を消しても、間に空の画面は出ない。`?at`・`?record`・`?verify` でも 1 まで進む。渡さなければ何も数えない。
  - 模型 (`meshes`) の数え方 (`first-assets.js` の `sourceMeters`): 束 (`meshBundles`) も 1 つずつの GLB も host が取りに行き、応答の写し (`clone`) を読んで届いたバイトを数える。束の `decode` には元の応答をそのまま渡す。届いただけの分は 9 割 (`ARRIVED`) で数え、残りの 1 割は模型を読み終えるごとに足すので、全部を読み終えるまで `loaded` は `total` に届かない。束が途中で壊れて 1 つずつの GLB に切り替わった時は、そこまでの値から、読み終えた模型の数で残りを進める。
  - 大きさが分からない模型: まだ応答が来ない物は、分かっている物の模型 1 つ当たりの大きさで見積もる (後から本当の大きさが分かって比が下がっても、`bootProgress` が戻さない)。`Content-Length` が無いか `Content-Encoding` がある応答は、読み終えた模型の数だけで進める (全部がそうなら `loaded`・`total` も模型の数)。別のドメインの圧縮は `Content-Encoding` が見えず、長さより多く届くので、長さの所で止めて待つ。1 つずつの GLB を three.js の `FileLoader` に任せないのは、圧縮された応答でも `Content-Length` を全体の長さとして知らせるため。
  - 裏で読む模型 (`first` に無い物) と、`onProgress` を渡さない時は数えず、写しも作らない。写しを読む重さは、24 MB の束で Chrome が 10 ms のまま、WebKit が 14 → 17 ms。検査は `engine/tests/first_assets.mjs` と、本物のブラウザに 1 段ずつ送る `engine/tests/web_boot/models.cjs`。
  - `app.wasm` の全体の大きさは build が `dist/app.mjs` に `wasmBytes` として書く。圧縮して配ると `Content-Length` は届くバイトと合わないか付かないので、当てにしない (`wasmBytes` が無い時だけ、圧縮されていない応答の値を使う)。
  - 音の機器 (`AudioContext`) は最初のコマが画面に出た後に開く。ブラウザが音をまだ使っていないと、開くだけで 0.2 秒ほど頁が止まるため。音のファイルは今まで通り先に取りに行く。
- Web の読み込みの順 (`start` の `first`。`engine/web/first-assets.js` の `splitFirst`): `first: { meshes: [名前], sounds: [名前] }` を書いた種類は、その名前の物だけを読んでから始め、残りは最初のコマを描いて先の音も読み終えた後に裏で読む (書かない種類は今まで通り始める前に全部読む。音は前から始めるのを待たない)。音の名前は manifest の名前か曲の名前 (`bgm_<名前>` と層を全部)。一覧の名前が読む物に無ければ始めに投げる (書き間違い)。読み終わる前の物の扱い: メッシュは描かない (`setMeshes` が型の無い番号を飛ばす)、効果音は鳴らさずに捨て、ループ (`loop_set`) は読めたフレームから、曲は層が全部読めた時 (先に読むと書いた層だけでも、それを読み終えた時) に頭から鳴る。鳴っている曲の層が後から読めたら、0.1 秒 (`JOIN_LEAD`) 後の土台と同じ位置から加え、大きさは 0 から寄せる (audio.js の `joinLayers`。待つ間に速さが変われば始め直す)。どれも遊びの結果と入力の列を変えない。`?record`・`?at`・`?verify` は全部を読み終えてから始めるので、動画と確かめの絵も変わらない。ゲームに知らせるのは、模型が描けるようになったこと (`event_mesh_state`) だけ。曲がいつ始まったかは、どの host も同じ意味の `event_music` で分かる。後から読む模型は、`meshBundles` に書いた順、次に束に入れない GLB を番号の順に、2 本ずつ取りに行き、模型にし終えてから次へ進む (`loadMeshSources` の `hands`)。全部を一度に取りに行くと、HTTP/1.1 や優先順位を見ないサーバーでは回線を分け合い、いちばん先に要る束も最後まで届かない (20 Mbps で 13 MB の 7 束を読むと、先頭の束が描けるまで 5.0 秒 → 1.7 秒。全部そろうのは 5.8 → 5.9 秒)。束をほどけなければ残りを止め (`AbortController`)、その束の GLB を 1 つずつ読む。始める前に読む分は一度に取りに行く (`?at`・`?record`・`?verify` は後から読む分も。見せる画面がまだ無いので、順番を付けても遅くなるだけ)。読み終えると host は `window.kegaLater` (裏で読む物の URL)・`window.kegaLoadedAt`・`window.kegaLoaded` を立て、裏の分を読み終えると `window.kegaLaterLoaded` (読めなかった物の「名前: 理由」の列) を立てる。`verify --web` の `first-load` (`tools/verify.py`、budgets の `web_first_load_mb`) は、`kegaLater` の物を最初に読む量から除き、`kegaLaterLoaded` の後に読み込みが 1 秒静かになるまで待って、裏の物を全部読んだか・読めなかった物が無いか・裏の物を `kegaLoadedAt` より前に取りに行っていないか (ページの Resource Timing で) を確かめ、ページのエラー (書き間違いの名前など) でも落ちる。見本は tilt (転がる音を裏で読む)。
- `set_mesh_specular(scene, specular)`: 直前に足したメッシュの鏡面反射の強さ (0 以上。1 が既定で今までと同じ。上限を超えて足せなかった時は何もしない)。金属でない所の反射 (F0 の 0.04 と F90 の 1) に掛けるので、太陽や明かりのハイライトと空の映り込みが一緒に弱まり、金属の所は変わらない (three.js の `specularIntensity` と同じ式)。黒っぽい材質が明るく光りすぎる時に下げる。`draw_mesh` の最後の引数で Web に渡り、Mac と Windows は `part_fill` がメッシュの部分の値 (Part の q.x) に入れる。Web は 1 以外を受けた写しだけ材質の shader に `kegaSpecular` を足す (1 のままの写しは元の shader で描くので、使わないゲームの絵は変わらない)。1 以外の時だけハッシュに混ぜる。Roblox の host は読まない。
- `set_mesh_fresnel(scene, fresnel)`: 直前に足したメッシュの、斜めから見た時の映り込みの強さ (0..1 に寄せる。上限を超えて足せなかった時は何もしない)。金属でない所の F90 (Schlick の式で面をかすめて見た時に近づく反射の値) をこの値にし、`set_mesh_specular` は F0 (正面の反射) だけに掛かる。呼ばないメッシュは `scene.gfresnel` が -1 で、F90 も specular の値のまま (今までと同じ絵)。host に渡す値は `mesh_fresnel(scene, i)` が 1 か所で決める (-1 なら specular の値)。黒っぽい材質で「正面は暗く、斜めに見える面は空を映す」には specular を小さく、fresnel を 1 にする。`draw_mesh` の最後の引数で Web に渡り (`kegaFresnel`。specular と fresnel のどちらかが 1 以外の写しだけ shader を替える)、Mac と Windows は `part_fill` がメッシュの部分の値 (Part の q.y) に入れ、`shade` の F90 に使う。specular と違う値の時だけハッシュに混ぜる。Roblox の host は読まない。
- `set_mesh_aura(scene, color, strength, width, mode, blend, time)` (#180): 直前に足したメッシュをもう 1 度描く光の殻 (ほかのエンジンでいう「膨らませた裏の面の殻」)。値は殻ごとの表 (`amesh`・`acolor`・`astrength`・`awidth`・`amode`・`ablend`・`atime`。強さ・幅・秒は 1/1000) に持ち、メッシュがまだ無い・上限を超えて足せなかったメッシュ・強さが 0 以下なら何もしない。1 つのメッシュに `max_mesh_auras()` (2)、全部で `max_auras()` (256) を超えた分は描かずに `auras_lost` に数える (Web は 1 度だけ console に出す)。強さは 0..4、幅は 0..10 m、秒は ±2000000 に寄せ、知らない模様は `aura_plain()`、`blend_add()` 以外は普通の重ね方。使った時だけ指紋に混ぜる。
  - 式 (Mac・Windows の `aura_vertex`・`aura_pattern`・`aura_fragment`、Web の `look.js` の `AURA_VERTEX`・`AURA_FRAGMENT` で同じ): 頂点を、メッシュの置き方を掛けた法線の向きへ 幅 × clamp(カメラからの距離 / 15 m, 0.1, 1.5) × (1 + 0.2 sin(2.5 秒 + 2 y)) だけ押し出し (y は模様の座標 p の y)、さらにカメラから見た向きへ 0.4 m 奥にずらす (画面の位置は変わらない)。法線が視線を向く面は捨てて (`dot(法線, 目 - 位置) > 0`。表と裏を巻き方で決めないので host で同じ)、残った裏の面の濃さを |法線・視線|^1.6 × 強さ × 模様にする。光は受けず、霞も掛けない。模様の座標 p はメッシュの座標に `add_mesh` の scale を掛けた m (cm で作って scale 0.01 で置いたメッシュも、m で作って scale 1 で置いた同じ大きさのメッシュと同じ模様になる。回転と位置は掛けないので、模様は動かしても回してもメッシュに付いて回る。#182) と秒 t: 0 無し、1 火の粉 (p から上へ 0.5 m/秒 動かした 0.33 m の升のうち、整数のハッシュ (細部の `detail_hash` と同じ) が 0.12 未満の升の真ん中の玉を 0.35 から 2.35 倍に)、2 炎 (1 + 0.65 sin(6x + 2.3t) sin(4y - 3.7t) sin(6z + 3.1t) で 0.35..1.65 倍)、3 光る筋 (1 秒に 10 回、ハッシュで半分の回だけ、y の 1/1.5 m ごとの帯 (回ごとにずれる) を 2.4 倍に、ほかは 0.4 倍)、4 虹 (色を y × 0.8 - t × 0.5 の色相の虹に替える)。足し算は「色 × 濃さ」を出して濃さを 0 にする (前掛けの合成で後ろを薄めない。濃さは 4 まで)、普通の重ね方は濃さを 0..1 に切る。
  - Mac と Windows は不透明な物と透ける物 (`draw_clear`) の後に、殻の順 (メッシュの順で、同じメッシュは足した順) で部分ごとに描く: 奥行きは比べるが書かず、透ける物と同じく画面の色の alpha に 0 のマーカーを書いて 2 枚目 (光の強さ) に重ねる (Mac は `gpu.aura`、Windows は `gpu.mark` の重ね方)。値は `aura_part` が Part の 32 個の数 (置き方・線形の色と強さ・幅・秒・模様・足し算・p.x に scale) に詰める。Web は殻ごとにメッシュの元の写しを殻の材質 (`ShaderMaterial`。前掛けの合成、奥行きを書かない、影を落とさない) で作って使い回し、`renderOrder` を 100000 + 殻の番号 × 64 + 部分の番号にして、透ける物の後に Mac と同じ順で描く。模様の座標は、写しの置き方の逆に scale を掛けた行列 (`auraInverse`) で世界の位置から戻す (glb の節の行列があっても Mac の頂点 × scale と同じ座標)。wasm は `draw_mesh` の後に `draw_mesh_aura(メッシュの番号, ...)` で渡し、host.js はそのメッシュの `auras` に足す。
  - 法線を割って角を立てたメッシュは、殻が角で割れて隙間が出る (膨らませる向きが面ごとに違うため。滑らかな法線の形で使う)。殻はボールの後ろに隠れるので、強さを上げても形の上には出ない。にじみ (`bloom`・`glow_*`) は 2 枚目から作るので、明るい足し算の殻はにじむ。Roblox の host はメッシュを描かないので殻も描かない。検査は `engine/tests/mesh_aura` (4 つのボールに殻なし・水色の足し算・黒・炎と赤の 2 重・虹と、動く模様を 2 つの秒で、Mac・Web (Chrome・WebKit) と `--windows` で Windows を撮り、殻がボールの中に出ないこと、輪の色の変わり方、秒で模様が変わること、cm で作り scale 0.01 で置いたボールの殻が m のボールと同じ絵になること、輪の色の変わる量とボールの色が Mac と揃うことを見る。上限・指紋・寄せる値は同じ所の `rules_hold`)。
- `set_shape_roughness(scene, roughness)`・`set_shape_specular(scene, specular)`・`set_shape_fresnel(scene, fresnel)`: 直前に足した形 (`add_shape`) の粗さ (0..1 に寄せる)・鏡面反射の強さ (0 以上)・斜めから見た時の映り込みの強さ (0..1 に寄せる)。形がまだ無い時は何もしない。鏡面反射とフレネルの意味はメッシュの `set_mesh_specular`・`set_mesh_fresnel` と同じ (specular は F0、fresnel は F90。fresnel を呼ばなければ F90 も specular の値)。効くのは材質が `material_plain`・`material_metal`・`material_glass` の形だけで、光る材質とゲームの材質 (`material_custom`) には効かない (`shape_surfaced` が 1 か所で決める)。呼ばない形は `srough` が -1 (材質の粗さ 0.6・0.35・0.08 のまま)・`sspecular` が 1000・`sfresnel` が -1 で、今までと同じ絵。指紋には効く形 (`shape_surfaced`) の値だけを足す。地面のような広い面を、カメラが面すれすれに見ても明るく出すぎないようにするには、粗さを 1 に、鏡面反射を 0.5 くらいにする。Mac・Windows は形のインスタンスの回転の列の空いている w (c0.w 粗さ・c1.w 鏡面反射・c2.w フレネル。粗さが負なら材質の値) を shape_fragment に補間せずに渡す。Web は `draw_box` の直後の `draw_box_surface` で値を受け、材質のままの値でない形は、まとめて描く箱でも 1 つずつの Mesh にして、粗さを材質の写しに入れ、鏡面反射とフレネルは `set_mesh_specular` と同じ shader の差し替え (`withSpecular`) で掛ける (影の落とし方と受け方はまとめて描く箱と同じ)。Roblox は読まない。検査は `engine/tests/shape_surface` (Mac・Web (Chrome・WebKit) と `--windows` で Windows を撮り、既定の値の指定で絵がバイトまで変わらないこと、指定で遠くの地面と黒い箱が暗くなること、地面と黒い箱の色と変わる量が Mac と揃うことを見る。Web の最初のコマは後のコマと 1 だけ違うので、1 回描いてから撮る)。
- `set_shape_blend(scene, blend)`: 直前に足した形 (`add_shape`) の重ね方。`blend_add()` なら `sblend` を 1 にし (ほかの値は 0 で今の絵。形がまだ無い時は何もしない)、`shape_adding` が 1 か所で決める。指紋には足し算の形だけ印を足す。Mac・Windows は足し算の形を不透明でも不透明の列 (影を落とす列) に入れず、透ける物の列 (`sort_clear`) に奥行きの順で入れ、インスタンスの材質を 6 にする。shape_fragment は材質 6 を光る材質と同じく光を受けずに `finish` に通し、透ける形と違って裏の面も捨てず (Mac の pipeline は面を切らず、Windows の `solid` も CULL_NONE)、画面の色の alpha と 2 枚目の alpha を 0 にして足す (`gpu.clear`・`gpu.mark` は 1 を掛けて 1 - alpha を掛ける重ね方なので、足し算になる。足し算の粒の材質 5 と同じ。粒は裏の面を捨てるので材質を分けた)。影の段は材質が 2.5 より大きい物を描かない。Web は `draw_box` の直後の `draw_box_blend` で受け、足し算の形だけの Mesh の組 (`adds`) で描く: 材質は `MeshBasicMaterial` (toneMapped なし・透ける・奥行きを書かない・両面・premultipliedAlpha) で、色に濃さを掛けた後で濃さを 0 にする (足し算の粒と同じ)。Roblox は読まない。
  - 足す値の空間 (#200): 足し算は 2 枚目 (光の強さ) に足し、画面の色はそこから作り直す。2 枚目は普通は線形の光なので線形で足すが、Compatibility でにじみか adjustment がある時の 2 枚目は Godot の 10 bit の sRGB の値 (にじみがあれば x0.25。`strong`) なので、「濃さ × 形の色の値」をその値に足す (Godot の Compatibility が足すのと同じ。sRGB の値で足すので線形で足すより明るい)。Web の 3D の絵は線形の光なので、その時だけ足し算の形を別の layer (`ADD_LAYER`) に置いて RenderPass から外し、`AddCodesPass` が同じ値の式で別の絵 (`codes`。奥は RenderPass の奥行きの絵と比べる) に足し、`CompatPass` が絵の値に足してからにじみと仕上げに渡す (`codeAt`)。透ける形の前後との順は持たない (足し算の形は全部、透ける物の後に足した値になる)。仕上げの pass が無く日を別に持つ Compatibility (`finish_apart` の pass ごとにトーンマップする枝) は、Mac・Windows も Web の `kegaJoined` と同じく、2 枚目に「足した表示の色を ACES を逆に解いた光の強さ」(`aces_back`) を書く (前は日の外の光と日の和を書いていたので、透ける物と足し算の形の下の地面が 1 回のトーンマップで作り直されて暗くなった)。この枝の足し算は光の強さの和をトーンマップするので、上限に着いた色は ACES の色の混ぜで少し下がりうる。
  - 検査は `engine/tests/shape_blend` (薄緑の地面に半分沈んだ足し算の玉・その後ろの 2 つ目の足し算の玉・普通に重ねた同じ玉を Mac・Web (Chrome・WebKit) と `--windows` で Windows で撮り、blend_normal の指定で絵がバイトまで変わらないこと、地面を暗くせず明るくし、玉の下の縁が真ん中ほど低い曲線になること、後ろの玉が前の玉に隠れずに重なりを明るくすること、普通に重ねた玉より明るいこと、玉の所の色が Mac と揃うことを見る) と `engine/tests/shape_add_look` (明るい地面の上の足し算の輪 3 つを、Compatibility のにじみ (ソフトライト)・adjustment・日を別に持つだけの 3 つの Look で Mac・Web (Chrome・WebKit) と `--windows` で Windows で撮り、輪が地面を暗くせず明るくすることと、輪ごとの色と画素の数が Mac と揃うことを見る)。
- 3x3 の向きの決まり: 行が先 (行優先)、world = B·local、Y が上。`basis_identity`・`basis_yaw` (Y 軸)・`basis_axis` (軸と角度)・`basis_mul` (a·b。b を先に掛ける)・`basis_stretch` (物の軸に沿って伸ばす) で作る。`camera_basis(scene)` は画面の右・上・前の向きを返す (`view_of` と同じ計算)。
- `add_burst`: 粒のまとまり (種類 `burst_spark`・`burst_flame`・`burst_spray`・`burst_puff`、位置・向き・色・数・経ってからの秒・寿命・速さ・大きさ・種)。粒 1 つずつの位置は host がこの値と粒の番号だけから決めるので、同じフレームは同じ画像になる。まとまりは `max_bursts()` (256) 個、粒は全部で `max_burst_particles()` (4096) 個まで。超えるまとまりは丸ごと描かず `scene.bursts_lost` に数え (`meshes_lost` と同じ。Web は `bursts_lost` で 1 度だけ console に、Mac・Windows のウィンドウは 1 度だけ print で出す)、まだ始まっていない・寿命を過ぎたまとまりは数えずに飛ばす。Mac と Windows は形の後ろにインスタンスを並べるので、容量 (`capacity`・`win_capacity`) は形の 2048 と粒の 4096 の和。Windows は粒を 512 個ずつ `UpdateSubresource` の箱で送る (stack の配列を大きくしないため)。
- `set_burst_motion(scene, gravity, drag)`・`set_burst_floor(scene, floor, bounce)`・`set_burst_blend(scene, blend)`: 直前に足したまとまりの動きと重ね方 (`set_shape_*` と同じく直前の 1 つに掛ける。直前の `add_burst` が描かれない時は何もしない: `scene.burst_last` が -1)。`gravity` は上向きの加速 m/s² (負なら落ちる。±1000 に寄せる。既定は種類ごとの値 `burst_gravity`: 火花 -4・炎 0.8・しぶき -3・煙 0.2)、`drag` は空気の抵抗 1/秒 (0..1000)、`floor` は床の高さ m・`bounce` は跳ね返りの割合 (0..1。0 なら床で止まる)、`blend` は `blend_normal()` か `blend_add()` (overlay の加算と同じ番号。後ろの色を薄めずに足す)。動きの式は板の粒 (`add_puffs`) と同じ `puff_path` (抵抗のある放物線を閉じた式で解き、床をまたぐ時は二分探索で当たる時を探して跳ね返す。跳ね返りで横の速さは 0.8 倍、上向きの速さが 0.3 m/s 未満か 5 回目で止まる) で、Web は `look.js` の `puffPath`。抵抗も床も無ければ今までの式 (重力だけを替える) で描くので、既定の値を指定しても絵はバイトまで変わらない。値は `bgravity`・`bdrag`・`bfloor`・`bbounce` (mm) と `bflags` (1 床・2 足し算) に持ち、既定と違うまとまり (`burst_moved`) だけ、Web には `draw_burst` の直後の `draw_burst_motion` で渡し、ハッシュに混ぜる。足し算は Mac・Windows では粒のインスタンスの材質を 5 にし、shape_fragment が HDR の出力の濃さを 0 にする (前掛けの合成で後ろを薄めない)。Web は粒の材質を `premultipliedAlpha` にし、インスタンスの `burstLook` の 1 つ目が 1 の粒だけ出力の濃さを 0 にする (1 回の描画のまま、Mac と同じ順で重なる)。Roblox は粒を描かない。検査は `engine/tests/burst_motion` (90 のまとまりを Mac・Web (Chrome・WebKit) と `--windows` で Windows で撮り、既定の動きの指定で絵がバイトまで変わらないこと、重い破片と金の粒が床に残ること、足し算の炎で光る画素が増えること、升ごとの色と粒の画素の数・行の重心が Mac と揃うことを見る。粒の上限・抜けた数・直前に掛かることは同じ所の `rules_hold` が確かめる)。
- `set_burst_streak(scene, k, min_len, width)`・`set_burst_glow(scene, glow)`: 直前に足したまとまり (`set_burst_motion` と同じく `scene.burst_last`) の粒を、球ではなく今の速さの向きに伸ばした細い筋で描く (砥石や溶接の火花)、と色の明るさ。粒ごとの今の速度 v は位置と同じ式の微分 (抵抗も床も無ければ「飛び出す速さ + 重力 × 秒」、あれば `puff_path` の返す速度。Web は `puffPath`) で、筋は粒の今の位置を真ん中にした細長い玉 (粒と同じ玉の形を縦に伸ばす): 長さ = max(`min_len`, |v| × `k`) m、向き = v の向き (止まった粒は飛び出した向き)、太さ = `width` m (`add_burst` の size の代わり。寿命で小さくしない)、濃さ = 残りの寿命の割合 (0.998 まで。Mac・Windows は濃さ 1 の物を透ける物として扱わず裏の面も描くので。玉は今までどおり 0.9)。`k` は秒 (0..10)、`min_len` は 0..100 m、`width` は 0..10 m に寄せ、`width` が 0 なら筋にしない (玉のまま)。`glow` (0..15) は線形の色を 1 + glow 倍にする (玉にも掛かる): 1 を越えた色はトーンマップで白へ寄り、にじみ (`bloom`・`glow_*`) は 2 枚目の光の強さから作るので明るい粒ほどにじむ (`set_burst_blend(blend_add())` と組むと後ろを薄めずに足す)。筋の 3 つの軸は `streak_of` (Mac・Windows) と `look.js` の `streakOf` が同じ式で作る (v の向き d と、d が上を向いていなければ上、向いていれば x との外積)。値は `bstreak` (ms)・`bstreak_min`・`bstreak_width`・`bglow` (どれも 1/1000) に持ち、筋か glow があるまとまり (`burst_styled`) だけ、Web には `draw_burst` の直後の `draw_burst_streak` で渡し、ハッシュに混ぜる (指定しなければ今の絵と指紋のまま)。Mac・Windows は粒のインスタンスの回転の列を筋の軸に、大きさを (太さ, 長さ, 太さ) に、濃さを残りの寿命に、`c0.w` (shape_fragment の `surface.x`) を glow にし、shape_fragment が材質 4・5 の色に 1 + glow を掛ける。Web はインスタンスの行列に同じ軸と大きさを書き、色を 1 + glow 倍にし、`burstLook` の 2 つ目を濃さにする。Roblox は粒を描かない。検査は `engine/tests/burst_streak` (`rules_hold` が長さ・向きを位置の差分と比べ、太さ・濃さ・寄せる幅・止まった粒を確かめ、native と wasm の指紋と `draw_burst_streak` の値を比べ、火花の玉・筋・足し算で glow を掛けた筋と横へ飛ぶ玉と筋を Mac・Web (Chrome・WebKit) と `--windows` で Windows で撮り、太さ 0 と glow 0 の指定で絵がバイトまで変わらないこと、横へ飛ぶ筋が横に伸びること、glow で明るくなること、升の色と粒の画素が Mac と揃うことを見る)。
- `set_env`: シーンの光 (空と地面の色・半球の光の強さ・太陽の色と強さ・露出)。呼ばなければ host の始めの設定のまま。
- `set_sky(scene, zenith, horizon, fog_color, fog_near, fog_far)`: そのフレームの空と霞 (夕暮れ・嵐が近づく・洞窟に入る など、場面で空と霞を移す時)。`zenith`・`horizon` は `Look` の `sky_zenith`・`sky_horizon` と同じ 0..1 の 3 つの数 (1/1000 で丸めて持つ)、`fog_color` は 0xRRGGBB、`fog_near`・`fog_far` は m。呼ばないフレームは `Look` の値に戻る (`set_env` と同じく毎フレーム呼ぶ)。移り変わりはゲームが毎フレーム補間して渡し (`blend3` は 3 つの数、`blend_color` は 0xRRGGBB を t で混ぜる)、host は値をそのまま使う。Web は空の shader の uniform と `scene.fog` を毎フレーム替え、映り込みの環境マップ (PMREM) は天頂と地平線の色を 0.02 の刻みに丸めた鍵が変わった時だけ丸めた色で作り直す (毎フレーム作り直すと重い。鍵ごとに 8 枚まで覚える。値だけで決まるので同じ入力からは同じ絵。`set_sun` も呼ぶコマは丸めずに足す。`set_sun` の項)。Mac と Windows は `uniforms` が空と霞の uniform を差し替える (映り込みは shader が空の色から毎ピクセル出すので作り直しは無い)。Roblox の host は `Look` も `set_env` も使わず Lighting を固定しているので、`set_sky` も読まない (Roblox の空は Sky の画像か Atmosphere の色・濃さで、天頂と地平線の色の移り方と霞の始まり・終わりの距離を同じ形で写せない)。
- `set_clouds(scene, amount, lit, shade)`: そのフレームの雲の量 (0..1 に寄せる) と、日の当たる色・陰の色 (線形)。呼ばないフレームは `Look` の `cloud_amount`・`cloud_color`・`cloud_shade` のまま。昼夜や天気で空の色を `set_sky` で変えるゲームが、雲も一緒に暗くするのに使う。雲の大きさは `cloud_scale` のまま。水面に映る空にも同じ値が掛かる。
- `set_fog_density(scene, density)`: そのフレームの指数の霞の濃さ (1/m。場面の緊張に合わせて霞を濃くする・カメラが遠くへ引く間だけ霞ませる など)。`Look` の `fog_density` と同じ意味で、0 より大きいと「1 - exp(-濃さ × カメラからの距離)」、0 ならそのフレームは直線の霞 (`set_sky` か `Look` の `fog_near`・`fog_far`) になる。色は `set_sky` か `Look` の霞の色。1/1,000,000 で丸めて持ち (`fog_micro`。負と NaN は 0、1000 より大きいと 1000)、呼ばないフレームは `Look` の `fog_density` に戻る (`set_sky` と同じく毎フレーム呼ぶ)。移り変わりはゲームが毎フレーム補間して渡す。Web は直線と指数の 2 つの `THREE.Fog`・`THREE.FogExp2` を色を共有して持ち、濃さで `scene.fog` を差し替える (初めて形が替わる時だけ three.js が shader を作り直す)。Mac と Windows は `uniforms` が `haze.x` を差し替える。Roblox は読まない (`set_sky` と同じ)。
- `set_sun(scene, elevation, azimuth)`: そのフレームの日の高さと方角 (度。`Look` の `sun_elevation`・`sun_azimuth` と同じ意味)。呼ばないフレームは `Look` の向きに戻る (`set_env` と同じく毎フレーム呼ぶ)。昼夜や時刻の移り変わりは、ゲームが角度を毎フレーム補間して渡す。
  - 値は 360° で折り返し、1/1,000,000 度で丸めて持つ (`sun_elevation`・`sun_azimuth`。NaN と無限大は 0)。小数 6 桁までの `Look` の値はそのまま戻るので、高さが 0° 以上なら `Look` と同じ値を渡した絵は呼ばない絵と同じ。host は `sun_angles(scene, look)` を読み、指紋には呼んだフレームだけ混ぜる。
  - 沈んだ後の光 `sun_fade(scene)`: 高さが 0° 以上なら 1、0° から -6° まで smoothstep で 0 に落ちる。0° で急に切ると、日の方を向いた壁が 1 フレームで暗くなる。掛かるのは日の直接の光 (面・粒・水面・`fog_mie` の霞) だけで、空に描く日の玉とにじみは向きだけを回す (地平線の下へ沈んで見えなくなる。procedural の空の日の色を弱めると、日のまわりが暗い染みになる)。呼ばないフレームは `Look` の高さが負でも 1 のまま。
  - Mac と Windows は `sun_of(scene, look)` を、光の向き・影カメラ (`sun_beam`・`near_beam`・`far_beam`・`physical_beam`)・空・映り込みの全部で読む。shader は変わらない。日が真上か真下なら影カメラの右を x 軸にする。
  - Web は `look.js` の `setSun` が、光・影・空・粒・水面・光の筋で共有する向きのベクトルを書き換える。shader に文字で埋めてある向き (`fog_mie` の霞・Godot の式の空・写真の映り込み) は、どの材質も同じ物を読む uniform `kegaSunWay` が 0 でない時だけそちらで計算し直して上書きする (1 つの式の中で定数と uniform を選ぶと、呼ばないコマの丸めが変わって 1 段ずれる画素が出る)。映り込みの環境マップ (PMREM) は作り直したコマが約 4 ms 長くなるので (M 系の Mac の Chrome、1280x720)、`Look` の向きからの差を 5° (`SUN_STEP`) に丸めた鍵が変わった時だけ作り直す (8 枚まで覚える)。空の色は鍵に入れない: 空は天頂の色と地平線の色の一次式なので、その重みの地図 (最初に 1 枚だけ作る) と、色を抜いたその向きの日・地面・雲の地図を分けて持ち、`makeSkyBlend` が 1 回の描画で今の色を掛けて足す (丸めない)。高さ 60° と夕暮れの空の色を 1500 コマで動かすと、作り直しは日だけで 120 回から 12 回、日と空で 207 回から 12 回になる。細かく作り直した絵との差は最大 2 段。`set_sky` の刻みを粗くするのは選ばない (0.04 でも `look_mix` の上限を超え、減るのも 67 回まで)。`set_sun` を呼ばないコマは今までの道のままで、絵は 1 画素も変わらない。直接の光・影・空・霞・light probe は毎フレームの値で動く。
  - Web の霞 (`fog_mie`・`fog_height_falloff`) の日の色と始まりの距離は、光を受ける材質が light と light probe から、光を受けない材質 (発光の形・粒・水面) が `kegaSunTint`・`kegaHaze` から読む。`kegaHaze` は `set_sun`・`set_env`・`set_sky` のどれかを呼んだコマだけ使い、呼ばないコマは文字で埋めた `Look` の値のまま。検査は `engine/tests/look_mix` (呼んだ絵が `Look` に書いた絵と同じことと、発光の箱の色が Mac と合うこと)。
  - 写真の映り込み (`reflect_image`) は方角の差だけ横に回る。写真の高さは回せない。
  - Roblox は読まない (`set_sky` と同じ)。
  - 検査は `engine/tests/scene_sky.py` (native と wasm の値・指紋・戻り) と `engine/tests/sun_path` (標準・physical・compatibility・写真の映り込みの 4 つの `Look` を Mac・Web (Chrome・WebKit) と `--windows` で Windows で撮り、`Look` と同じ向き・呼ぶのを止めた後が呼ばない絵と同じこと、別の向きが `Look` に書いた絵と同じこと、柱の影の向きと長さ、空の日の玉の位置、3° から -6° まで滑らかに暗くなり黒くならないこと、host の間の色の差を見る)。
- `add_puffs`: カメラを向く板の粒のまとまり (煙・炎・しぶき・火花など)。設定は `Puffs` (下の値)、位置・向き・経ってからの秒・種を渡す。`puffs_smoke()`・`puffs_fire()`・`puffs_splash()`・`puffs_sparks()` が始めの設定を返すので、ゲームは値を変えて渡す。まとまりは 16 個、1 つに 512 個まで (全部で 4096 個)。粒 1 つずつの値 (位置・大きさ・伸ばす向き・色・濃さ) は種・番号・経った秒だけから決まる: Mac と Windows は `puffs.kizu` の `puff_one`、Web は `look.js` の `puffOne` (同じ式。wasm は `draw_puff_value` でまとまりの値だけを渡し、使わないゲームの wasm を太らせない)。host は板を置いてピクセルの濃さを決めるだけ: 中心からの距離でぼかし (`soft`)、3 次元の値ノイズ (整数のハッシュ。模様は粒ごとにずれ、経った秒で流れる) で縁を欠く (`tear`)。式は `look.js` の `PUFF_*` と `mac_gpu.kizu`・`win_gpu.kizu` の `puff_*` で同じ。透ける物と同じ順で描き (まとまりの外接箱の中心の奥行きで並べ、`puff_soft()` ならまとまりの中も奥から)、色は表示の色に直す前の強さで重ねる (`puff_soft()` はふつうの半透明、`puff_add()` は足し算: 後ろの色を薄めずに足す)。Roblox の host は描かない。
  - `Puffs` の値: `blend` (重ね方)・`count` (数)・`life` (寿命の秒。粒ごとに 0.75〜1 倍)・`emit` (出し終わるまでの秒。0 なら一度に出す)・`repeat` (寿命ごとに出し直し続ける。煙突・たき火)・`speed`・`spread` (向きのばらつき)・`size`→`size_end` (直径 m)・`color`→`color_mid`→`color_end` (寿命の半分で中の色。線形の色で混ぜる)・`alpha` (濃さ)・`fade_in`・`fade_out` (寿命のうち濃くなる・薄れる割合)・`soft` (縁のぼけ 0..1)・`tear` (ちぎれ 0..1)・`gravity` (上向きの加速。負なら落ち、正なら浮く)・`drag` (空気の抵抗 1/秒)・`swirl` (渦のゆらぎの幅 m)・`has_floor`・`floor`・`bounce` (床の高さで止まるか跳ねる。跳ね返りの割合、0 なら止まる)・`stretch` (速さ×この秒だけ速さの向きに伸ばす)・`lit` (シーンの光を受ける割合。1 なら空と地面の光の平均と太陽の光を受ける)・`glow` (色に掛ける明るさ。1 より大きいと光のにじみが出る)。
  - 立体爆発＆流体渦輪黒煙の拡張 (`set_puff_volumetric`・`set_puff_fireball`・`set_puff_vortex` と `explosion.kizu`): `add_puffs` の直後に直前のまとまり (`scene.puff_last`) へ追加属性 (`scene.pf` の 33..39 番、既存の 40 枠の範囲内なので `Scene` と `emit_puffs` の ABI を増やさず後方互換を保つ) を設定できる。何も呼ばなければ 0 のままで従来のフラット描画とバイト単位で一致する。
    - `set_puff_volumetric(scene, strength, soft_depth)`: グループ全体で共有する上昇コア座標・時間・渦輪半径・乱流シード (`puff_group_vol` の 12 float = `vol_a`・`vol_b`・`vol_c`) を基準に、ワールド空間で隣の粒と継ぎ目なく連続する 2 段カール移流 Domain Warping + 8 セル $C^1$ 連続 3D Inverted-Worley (カリフラワー状セル距離反転) + 高周波 FBM と解析 3D 勾配を評価する。個別の真円シルエット・球面法線を廃し、煙柱・キノコ雲全体のマクロ体積法線とワールド空間 3D 勾配法線でライティングすることで、多数の粒を 1 つの沸き立つ流体塊へ融合する。`soft_depth > 0` で不透明シーン深度 (`gpu.seen` / `ahead` / `opticsPass.depth`) との線形深度差 `smoothstep(0, soft_depth, scene_z - frag_z)` によるソフトパーティクルフェードを有効化する (深度プリパスは `puff_depth_needed(scene)` が真のフレームだけ実行)。
    - `set_puff_fireball(scene, heat, cool, core_power, core_radius)`: ワールド空間の渦輪コア・中央上昇喉部からの距離とカリフラワー外殻の厚み・裂け目・2 段移流による火炎の筋 (licking flames) から局所温度を求め、黒体放射カーブ (3500K 白熱→1800K 橙→900K 暗赤→煤) で発光させつつ、外側の突き出たヒダから先に炭化黒煙へ遷移させる。同時に上昇コアからの Beer-Lambert 透過 (`exp(-tau)`) と前方散乱リム逆光で濃い黒煙の裂け目に内部火球の光を走らせる。
    - `set_puff_vortex(scene, vortex)`: 解析的な扁平ストークス流関数による非圧縮「浮力渦輪 (Buoyant Vortex Ring: 中心軸で急上昇→上端で外周へ開き→外縁で下向き→底面で内側へ巻き込む連続回転流)」と、発散ゼロの横波フーリエ 3D Curl Noise ($\nabla \cdot \mathbf{u} \equiv 0$) を 5 ステップ決定的に時間積分し (`puff_one` / `puffOne`)、床衝突時の壁面噴流スカート偏向と局所渦度に応じた回転・流れ方向シア変形を付与する。連続煙柱 (`repeat = true`) では周期的ケルビン・ヘルムホルツ渦列と 3D カール乱流で立ち昇る。
    - `engine/kizu/engine/explosion.kizu`: `Explosion` (`explosion_default()`・`explosion_small()`・`explosion_large()`) を 1 発で出す `add_explosion(scene, exp, x, y, z, age, seed)` と、連続上昇黒煙柱の `puffs_volumetric_smoke()`・`add_smoke_plume(...)`。流体黒煙・地面スカート・白熱火炎コア・膨張衝撃波リング (`shape_ring` + `blend_add`)・地面を照らす瞬間閃光ライト (`add_light`)・床で跳ねる火花ストリーク (`add_burst` + `set_burst_streak`) を 1 呼び出しで連携する。検査は `engine/tests/explosion_vfx` (Mac Metal・Web Chrome/WebKit の決定性・後方互換・視覚整合)。
- メッシュ・粒・板の粒・シーンの光・空と霞は、使った時だけハッシュに混ぜる (使わないゲームのハッシュは変わらない)。
- `feature_model`: host がゲームの足すモデル (`add_model`) を描ける (Web は `start` の `models` を渡した時)。描けない host には、ゲームが同じ物をメッシュで出す (Web が読まなくてよいメッシュは `start` の `unusedMeshes` に名前を書く)。
- `.mesh` (`tools/mesh.py`): glb を host がそのまま GPU に渡せる形にした物。形は `tools/mesh.py` の先頭。`./kega build <ゲーム> native|mac|win` が `games/<ゲーム>/web/models` の glb を `build/<ゲーム>-meshes` に焼き (元より新しければ飛ばす)、.app には `Contents/Resources/meshes`、Windows のフォルダには `meshes` に写す。節の変換は焼く時に掛け、透過は薄い半透明 (不透明度 1−0.88×透過の強さ。Web と同じく色の alpha は使わない) に、マテリアルの extras の `shadow: false` は「影を落とさない」に (Web の `loadMeshes` も同じく、その部分の `castShadow` を切る)、`KHR_materials_unlit` は「光を受けない」にする。画像は PNG のまま入れ (sips があれば長い辺 1024 まで縮める)、Mac の host は MetalKit で、Windows の host は GDI+ で読む。
- 切り抜きの葉と豪華な模型: glb の材質が `alphaMode: "MASK"` なら、その部分は色の画像の不透明度が `alphaCutoff` より薄い所を抜く (本描画の縁は MSAA の覆う割合でならし、縮めた画像ほど濃くして遠くの葉が痩せないようにする。影・奥行き・動きのパスも同じ形で抜く)。画像の色は不透明度を掛けずに読む (縁の暗い線が出ない)。`KHR_materials_diffuse_transmission` の `diffuseTransmissionFactor` は裏から透ける光の割合で、0 より大きい面は裏を向いても法線を返さない (丸く曲げた葉の法線をそのまま使う)。`<ゲーム>/native/models` に `web/models` と同じ名前の glb を置くと、Mac と Windows の `.mesh` はそちらから焼く (画像の上限は 2048。Web は `web/models` のまま)。同じ中身の画像は Mac で 1 枚を使い回す。
- 急な面の絵: glb の材質の extras の `walls: <1 枚の幅 m>` (0.05〜6.35、5 cm 刻み) は、上から貼った絵が伸びる急な面で、絵 (色・法線・粗さ・AO) を世界の横 (x/y と z/y) から貼り直す。上を向いた面は UV のまま。面の向きで混ぜるので継ぎ目は出ない。上から UV を貼った地面や崖に使う。無ければ今までと同じ絵で、費用も増えない。Mac・Windows は `.mesh` の部分の旗、Web は `laidShader` が同じ式で描く (検査は `engine/tests/mesh_pbr_maps`)。
- 凹凸の深さのある絵: glb の材質の extras の `relief: <深さ m>` (0.5 まで) は、金属粗さの画像の青を高さ (明るいほど高い) として読む。`metallicFactor` は 0 にする (青を金属に使わない)。近くでは視線に沿って絵をずらして凹凸に見せ (16 歩と 2 回の詰め。浅い角度ではずれを抑える。画素が深さの 1/3 より粗い遠くではやめる)、低い所の奥行きを奥へ書くので、2 つの部分や模型がごく近い高さで交わる所は、まっすぐな線でなく石や葉の形で噛み合う。形・影・法線は動かさない (輪郭は元の形のまま)。切り抜きと透ける材質では効かない。`walls` と一緒に使える。Mac・Windows は `relief_fragment` (`.mesh` の旗 64)、Web は `laidShader` が同じ式で描く。無い材質の絵と費用は変わらない (検査は `engine/tests/mesh_pbr_maps`)。
- Web の three.js: kega が r160 の `three.module.js` (中身は同じ版の `three.module.min.js`。公開名と `ShaderChunk`・`ShaderLib` は縮めない版と同じで、配る大きさが zstd で 271 KB から 173 KB に減る。importmap を変えずに済むよう名前は変えない) と、host が使う addons (後処理の 6 つ・GLTFLoader と、それらが読む 5 つ。GLTFLoader は .glb を読むゲームだけが取りに行く) を `engine/web/vendor/three` に同梱する (npm の three@0.160.0 から。LICENSE も)。build が `web/engine` に写すので、ゲームの index.html の importmap は `"three": "./engine/vendor/three/build/three.module.js"`・`"three/addons/": "./engine/vendor/three/examples/jsm/"` を指す (CDN に届かなくても遊べ、エラーが同じ場所の script として読める)。ゲームが同梱に無い addons (exporters など) を使う時は、importmap に長い方の key (例 `"three/addons/exporters/"`) を足して自分の場所を指す。three は `look.js` が使い、host は両方を dynamic import する: `start` に `scene: false` を渡すゲームは読まない (overlay の canvas だけで描く。録画と画像の下地は透明。ロジックが 3D の物を出すと console に一度だけ出す)。hello は 3D を使わないので `scene: false`。
- Mac と Windows の host の 3D (`mac_gpu.kizu`・`win_gpu.kizu`。シェーダーは Metal と HLSL で同じ式、光の値を詰める `uniforms`・メッシュの部分の値 `part_fill`・粒 `particle` は共有): 形 (箱・ボール・円柱・輪) はインスタンスで、メッシュは部分ごとに 1 回ずつ描く。透ける物 (alpha が 1 未満の形・メッシュの透ける部分・粒) は不透明な物の後に、three.js と同じ順 (部分ごとの外接箱の中心の奥行きで奥から。カメラの後ろは一番奥) で、奥行きを書かず、影を落とさず、表を向いた面だけ描く (`sort_clear`・`draw_clear`)。透けた色は Web と同じく表示の色に直す前の光の強さで重ねる: 2 枚目 (16 bit の小数) に重ねて、画面の色の alpha に 0 のマーカーだけを書き、`join_fragment` がマーカーの付いたピクセルを 2 枚目から表示の色に直す。ライトは 16 個 (点とスポット。スポットは円錐の縁をぼかす)、影は太陽と、影を落とすスポット 4 つまで (1024 の地図。円錐が広いほど、影を調べる位置を法線の側へ多くずらす)。粒は Web と同じ式で位置を決めて、光を受けない角ばったボール (Web と同じ 6x4) を不透明度 0.9 で描く (Windows は形と合わせて 2048 個まで)。`set_env`・`set_sky` が無ければ `Look` の設定。縁は `Look` の `msaa` 倍 (既定 4) の MSAA でならす (Web も途中の描画先を同じ倍率にする)。メッシュの上塗り (glb の clearcoat) は、つやの層を 1 枚足して描く。物が込み合った所の暗さ (`Look` の `occlusion`) は、奥行きだけを下描きし (影の地図と同じシェーダーをカメラの行列で)、ピクセルごとにまわり 16 点の奥行きから囲まれ具合を出して (`dim_fragment`。向きは 4x4 ピクセルの模様で変える)、本描きで 4x4 を平均して光に掛ける。調べる半径は画面の高さの 7% までで、そこで止まる近くの面では、重みに使う `occlusion_reach` も同じ割合で縮める。Web は `look.js` の `OcclusionPass` が同じ式で、描いた画像に掛ける (乱数を使わないので毎回同じ画像)。光のにじみ (`Look` の `bloom`・`bloom_radius`・`bloom_threshold`。Web の `bloom` と同じ意味で、既定の値も同じ) は、本描きが画面の色と一緒に「表示の色に直す前の光の強さ」を 2 枚目 (16 bit の小数) に書き、しきい値より明るい所を 1/2 から 1/32 までの 5 段階に縦横でぼかして (`blur_fragment`。Web の UnrealBloomPass と同じ半径と重み)、最後に `join_fragment` が「にじみを足した時に増える明るさ」だけを画面の色へ足す (にじみが 0 なら画像はそのまま)。重ねる 2D はその後に描く。
- `Look` (`look.kizu`): 光と空の設定を 1 か所に持ち、Web・Mac・Windows が同じ値で描く (太陽の高さ・方角・色・強さ、空と地面からの光 `ambient_*`、空の色 `sky_zenith`・`sky_horizon`・`sky_ground`・太陽のにじみ `sky_glow`・太陽の円盤 `sky_disk`・色の移り方 `sky_curve`、雲 `cloud_*` (`cloud_amount` が 0 なら出さない)、霞の色と始まりと終わり、露出、影の地図の大きさ `shadow_size`・範囲 `shadow_range`・奥行き `shadow_far`、鮮やかさ・明暗の差・四隅の減光 `vignette`・暗い所に足す色 `lift`、空から届く光と映り込みの割合 `sky_light`、込み合った所の暗さ `occlusion`・`occlusion_reach`、光のにじみ `bloom`・`bloom_radius`・`bloom_threshold`、下の「ほかのエンジンの画面に合わせる設定」)。色は 0xRRGGBB の数、`sky_*`・`cloud_*`・`lift` は 0..1 の 3 つの数。項目が増えても動くように、ゲームは `default_look()` から始めて替えたい項目だけ入れる。ゲームは `game::look()` に書き、desktop の binding が `mac_use_look`・`win_use_look` (shot は `mac_shot_meshes`・`win_shot_meshes` の引数) で、browser の binding が `emit_look` で渡す。`emit_look` は項目ごとに番号と f64 の上下 32 bit を `give_look` で送り (番号は `lookOf` が読む順。配列に詰めると wasm が大きくなるので直に呼ぶ) (browser の host 関数は f64 を受けないので)、`look.js` の `lookOf` が three.js の設定に直す (`vignette`・`saturation`・`contrast`・`lift` が既定なら仕上げの pass を足さず、`occlusion` が 0 なら暗くする pass を足さない)。Mac と Windows は空・雲・霞の色・`lift` を uniform の末尾 8 個の float4 で shader に渡し、影の地図は `shadow_size` が変わった時に作り直す。
- `Look` のほかのエンジンの画面に合わせる設定 (どれも既定の値なら今までと同じ絵。Web・Mac・Windows で同じ式):
  - 霞の濃さ `fog_density` (1/m。フレームごとに替えるのは `set_fog_density`): 0 より大きいと霞を「1 - exp(-濃さ × カメラからの距離)」にする (`fog_near`・`fog_far` と `set_sky` の距離は使わない。色は使う)。0 なら今の直線の霞 (カメラの向きの奥行きで `fog_near` から `fog_far`)。Web は `THREE.FogExp2` を使い、`look.js` が three.js の fog の chunk をこの式に替える (距離は画素ごとに出す)。Mac と Windows は `finish` の shader。
  - 空に霞を掛ける割合 `fog_sky` (0..1): 空の色を霞の色へ寄せる (無限に遠いので、指数の霞ではこの割合がそのまま掛かる)。映り込みに使う空には掛けない。
  - 空から面に届く光 `sky_ambient` (強さ)・`sky_ambient_color` (掛ける色、0xRRGGBB) と、空の映り込み `sky_reflect` (強さ): `sky_light` は両方に掛かるので、そこから別々に変える。`ambient_*` の半球の光は別にある (空の光を 0 にして、色と強さは `ambient_*` だけで決めることもできる)。Web は環境マップの放射照度と輝度に掛ける値を `lights_fragment_maps` の chunk に数で埋め (1 ページで変わらないので。既定の値なら元の chunk)、Mac と Windows は uniform の `skylit`・`haze.z` を `shade` で掛ける。映り込みを空の 3 色でなく風景写真から読むのは `reflect_image`・`reflect_turn`・`reflect_ambient` (下の「映り込みの絵」)。
  - にじみの重ね方 `glow_mode` (`glow_bright()` 0・`glow_soft_light()` 1・`glow_screen()` 2・`glow_additive()` 3) と `glow_intensity`・`glow_bloom`・`glow_threshold`・`glow_scale`: 0 なら今の `bloom` (しきい値より明るい所だけを光の強さに足す)。1..3 は、表示の色に直す前の光の強さから「最も明るい成分が `glow_threshold` から幅 `glow_scale` で上がる割合と、画面全体を入れる割合 `glow_bloom` の大きい方」を取り (12 で頭打ち)、ぼかしの段 (1/2 から 1/128 までの 7 段。半径は 3, 5, .., 15) を `glow_levels` の重みで足して `glow_intensity` を掛け、露出と ACES で表示の色にしてから、仕上げた画面にソフトライト・スクリーン・足し算で重ねる (Godot 4 の glow の hdr_threshold・hdr_scale・bloom・intensity・levels・normalized と重ね方にあたる。既定の重みは levels の 3 と 5 だけ)。重みは `glow_weights` が 1 か所で決め (負は 0。`glow_normalize` なら和で割る。和が 0 なら割らない)、ぼかすのは 5 段か、6・7 段目に重みがあればそこまで (`glow_stages`。重みが既定なら今までと同じ 5 段で同じ絵)。`bloom`・`bloom_radius`・`bloom_threshold` は使わない。四隅の減光と鮮やかさ・明暗の差はにじみに掛けない。Web は `UnrealBloomPass` の明るい所を選ぶ shader と段の重み (`bloomFactors`) を替え (6・7 段目が要る時は `widenGlow` が段と合わせる shader を足す)、元の絵には足さずに `GlowOverPass` (`OutputPass` の後) が重ねる。Mac と Windows は `blur_fragment` の 1 段目と `join_fragment` が uniform の `haze.w`・`glowset`・`glowlv`・`glowlv2` を見る (`join_fragment` は重みが 0 の段を読まない。重みが既定と同じ時は `glowlv2.w` が 1 で、今までと同じ式の枝を通る: 式の形が変わると Metal の速い計算が丸めを変え、画素が 1 ずれるため)。`bloom` (`glow_mode` 0) は `glow_levels` を使わない。
  - にじみの作り方 `glow_style` (`glow_style_classic()` 0・`glow_style_godot()` 1。`glow_mode` が 1..3 の時だけ効く。`glow_godot`): 0 なら上の作り方。1 なら Godot 4.6 (Forward+) の glow と同じ式で作る。段は 1/2 から、前の段を半分に縮め (線形の補間で 2x2 の平均) ながら 9 タップの決まった核 (0.2024, 0.1790, 0.1240, 0.0672, 0.0285) で横と縦にぼかす。1 段目は、ぼかす前の色を明るさ (0.299, 0.587, 0.114 を 12 で割った重み) で割って明るい点の重みを下げ、ぼかした後に戻してから露出を掛け、最も明るい成分でしきい値を見る (細い線は、ぼかした後に暗くなるので `glow_bloom` の分だけが通り、元の色のままにじむ)。ぼかすのは重みのある一番広い段まで (`glow_stages`)。重ねる時は段をバイキュービック (B-spline。線形の補間 4 回) で拡大して重みで足し、`glow_intensity` を掛ける。ソフトライトは、にじみを ACES (露出は掛け済みなので 1) で表示の色にし、表示の色を線形に戻した上に Godot の式 (c + g × (D(c) - c)。D は c ≤ 0.25 で ((16c - 12)c + 4)c、ほかは √c) で重ねる。スクリーンと足し算は、トーンマップの前の光の強さ (露出を掛けた物) に重ね (スクリーンは Godot の既定の white 1 で、にじみを 0..1 に切る)、Mac と Windows は増えた分を、Web は重ねた絵を仕上げ・`OutputPass` へ渡す。Mac と Windows は `chain_fragment` (`way`・`origin` の z が 1 なら 1 段目の横、2 なら 1 段目の縦) と `join_fragment` の `glowlv2.w` が 2 の枝、Web は `GodotGlowPass` (段と、スクリーン・足し算の重ね) と `GodotGlowOverPass` (ソフトライト。`OutputPass` の後)。Godot 4.6 で撮った絵と 8 bit の差が 1 以内になる (`engine/tests/godot_look`。kega の露出は three.js と同じ c × 露出 / 0.6 なので、Godot の露出 e は kega の 1.08 × e、しきい値と幅も 1.08 倍)。Godot は小さな段の大きさを切り上げ、画面の端を自分の形で読むので、にじみが画面の端まで届くと端の近くは合わない (撮り比べは端に届かない場面で見る)。
  - にじみに入る値の守り (Mac・Windows の `mended`・`mended_at`、Web の `GLOW_MENDED`): シェーダーが 1 画素でも NaN を出すと、ぼかしの段で画面全部へ広がって黒くなる。そこで、3D の絵を最初に縮めて読む所だけで、NaN と負は 0、16384 より大きい値は 16384 に直す (Mac・Windows は `bright`・`chain_fragment` の 1 段目・`compat_filter_fragment`、Web は `UnrealBloomPass` の明るい所を選ぶ shader・`GodotGlowPass` の 1 段目・`CompatPass` の `codeAt`)。線形の補間で読んだ値 (4 画素の平均) が 0..4096 ならそのまま使うので、普段の絵は 1 画素も変わらず、読む回数も増えない。外れた時だけ 4 画素を別々に読み、直してから混ぜる (壊れた画素だけが 0 と数えられ、隣の光は残る)。見分けは小数の比べではなく bit の並び (`as_type`・`asuint`・`floatBitsToUint`) で行う: Metal の速い計算は NaN が来ないとみなすので、NaN との比べは消され得る。上限の 16384 は、既定の強さの `bloom` で段を足しても半精度の小数の上限 (65504) を超えない大きさ。壊れた画素そのものの色は直さない。Mac は MSAA をまとめる段が NaN を 0 にするので、`msaa` が 1 の時だけ起きる。検査は `engine/tests/glow_broken` (1 画素だけを NaN・負・大きすぎる値にした絵を、6 通りのにじみで Mac・Chrome・WebKit と、`--windows` で WARP と実 GPU で撮り、ほかの画素が 0 にした絵と 1 段以内で同じこと)。
  - MSAA の倍率 `msaa` (1・2・4・8。既定 4): `msaa_asked` が 1・2・4・8 のどれかに下げ (間の数は下へ)、host が GPU で描けるまで `msaa_below` で半分ずつ下げる (Mac は `supportsTextureSampleCount:`、Windows は 3 つの形式 (奥行き D32・画面の色 B8G8R8A8・光の強さ R16G16B16A16) の `CheckMultisampleQualityLevels`、Web は途中の描画先の形式 (RGBA16F と DEPTH_COMPONENT24) の `getInternalformatParameter(RENDERBUFFER, 形式, SAMPLES)` に入っている倍率。WebGL は持たない倍率を頼むと上の倍率で作るので、自分で下げる)。Mac は場面の 6 つの pipeline (`make_scene_pipelines`) を倍率ごとに作り直し、描画先は `fit_depth` が倍率の変わった時に作り直す。1 の時は MSAA の描画先を作らず、本描きが `ldr`・`hdr` に直に描く (resolve も Windows の `ResolveSubresource` もしない)。Web は `emit_look` の 58 番で、composer の描画先の `samples` にする (1 なら 0)。
  - 影の地図の奥行き `shadow_far` (m。既定 260): 影の地図は、見ている所から日の側へ離れた所から、この奥行きの中にある物だけを写す (影を落とす物も受ける物も)。撮る所は見ている所が奥行きの真ん中に来る所で、日の側は多くて 120 m (Mac と Windows は `beam_back`、Web は `follow`)。240 以上ならいつも 120 m。日の側へ半分より高い物の影は切れる。影の比べの余裕は奥行きに比例するので、小さくすると細かくなり、物の足元と影のすき間が縮む。余裕が足りないと日の当たる面に縞が出るので、影の地図の 1 画素 (`shadow_range` × 2 / `shadow_size`) が粗い時は奥行きを広げて使う (`shadow_depth`。3 つの host とも、`shadow_far` でなくこの値を使う): 1.5 cm 以下なら書いた値のまま、4 cm 以上なら 260、間は比例で、書いた値の方が大きければそのまま。既定 (45 m を 2048) は 4.4 cm なので、260 より小さい値は、範囲を狭めるか画素を増やした時だけ効く。数は「比べる幅 (片側 2 画素) で変わる奥行き ≦ 余裕 (0.0004 × 奥行き) + 法線の向きのずらし (3 cm)」を、日が 24° (既定の高さ) で当たる面で解いた物。`shade_style_physical` は幅が 3.2 画素、余裕が 0.00018 なので、1 cm と 1.65 cm。検査は `engine/tests/short_shadow` (細かい地図・粗い地図・physical で、地面と高い階を、既定と 12 m の奥行きで撮り、影があって既定と同じこと)。
  - 木の多い場面の影 `shadow_near`・`canopy`・`canopy_range`: `shadow_near` (m。既定 0 で今まで通り) を入れると、目の前のその広さに影の地図をもう 1 枚使い、遮る物までの距離で縁のぼけが変わる細かい影にする。`canopy` (0..1。既定 0 で今まで通り) は真上からの深さの地図で上を覆われた所を見つけ、空の光をその割合まで減らす (木の下・庇の下が暗くなる)。`canopy_range` は真上の地図の広さ (m)。Mac・Windows は 1 枚の影の地図を分けて描き、Web は強さ 0 の平行光の影として three.js に描かせる。 Web は three.js の chunk の文字を書き換えて組むので、`shade_style` の書き換え (`godotShadeChunks`) が先に済んだ文字にも掛かるように、平行光のループはその始まりと終わりの印で探す (`sunAlone`)。探す文字が無ければ `swapped` と同じく例外で止める。`shade_style` との組は `engine/tests/look_mix` が 20 通り描いて Mac と比べる。
  - 空から面に届く光の作り方 `sky_source` (`sky_source_fixed()` 0・`sky_source_colors()` 1): 0 なら今まで通り。Mac と Windows は空から面に届く光と、ざらついた面のぼけた映り込み (`shade` の `sky_irradiance`) を決め打ちの灰青色 (上 (0.36, 0.48, 0.72)・横 (0.62, 0.64, 0.68)・下 (0.47, 0.44, 0.40) を法線の y で混ぜる) で出し、Web は空から作った環境マップ (PMREM) の放射照度を使う。1 なら 3 つの host とも、その時の空の色 (天頂・地平線は `set_sky` があればその色、地面は `sky_ground`) から上・横・下の色を作って、同じく法線の y で混ぜる: 上 = 地平線 + (天頂 - 地平線) × 2 / (`sky_curve` + 2)、下 = 地平線 + (地面 - 地平線) × 2 / 2.4、横 = 地平線 + (天頂 - 地平線) × a + (地面 - 地平線) × b (空のグラデーションを法線の向きの cos で重みを付けて半球で平均した物。a・b は `sky_fill_weights` が数値積分で出す)。重み 4 つを `sky_fill_weights` が出し (0 なら決め打ち)、Mac と Windows は uniform の `skyfill`、Web は `emit_look` の 59..62 番で受ける。Web は `lights_fragment_maps` の放射照度を同じ式の `kegaSkyIrradiance` に替え、空の色と重みは場面に足した `LightProbe` の係数の 0..4 番で渡す (係数としては足さないよう、`lights_fragment_begin` の light probe の行を消す。`setSky` が毎フレーム替える)。雲・太陽のにじみ・霞は入れない (グラデーションの空だけ)。映り込みのくっきりした所は今まで通り (Mac と Windows は shader の空の色、Web は環境マップ) で、どちらも空の色に追いつく。
  - トーンマップの白 `tonemap_white` (0 なら割らない。正なら 1 より小さい値は 1): Godot の ACES と同じく、ACES の後で ACES(1.8 × 白) で割る (`tonemap_divisor`。白 1 なら 0.781 で割るので、明るい所が約 1.28 倍。0 の時の今の絵は Godot の白 16 とほぼ同じ)。にじみの `glow_style_godot()` では、ソフトライトのにじみのトーンマップも白で割り、スクリーンはにじみを白 (kega の単位で 1.08 × 白。`screen_white`) で切って白で割る (Godot の apply_glow)。
  - 仕上げの作り方 `post_style` (`post_style_standard()` 0・`post_style_compatibility()` 1。`post_compatibility`): 1 なら Godot 4.6 の Compatibility の描画と同じ仕上げ。sRGB は Godot の近い式 (線形の部分の無い 1.055 × c^(1/2.4) - 0.055 と、戻す時は 3 次の式 c × (c × (c × 0.305306 + 0.682171) + 0.012523)) で、表示の色は 10 bit に丸める (Godot の画面は RGB10_A2)。にじみ (`glow_mode` が 1..3。`glow_style`・`glow_levels`・`glow_normalize` と重ね方は使わず、いつもスクリーン。`glow_mode` 0 の `bloom` は Godot の glow を切った時と同じく使わない) がある時は、Godot と同じく 3D の絵を露出を掛けた sRGB の値 × 0.25 の 10 bit (整数 0..1023。HDR は sRGB の値で 4 まで) で持ち、1/2 の段で 4x4 の画素を Godot の 5 タップ (真ん中 4・斜め 4 つ) と同じ重みで平均してから、最も明るい成分でしきい値を見て (`glow_threshold`・`glow_scale` は Godot の値そのまま。sRGB の値で比べる)、`glow_bloom` と 12 で頭打ち。1/4・1/8・1/16 へ 5 タップで縮めて、1/8・1/4・1/2 へ 8 タップで戻し (前の段は使わず置き換える)、どの段も 10 bit の整数に丸める (偶数への丸め)。仕上げは 8 タップでにじみを全画面に広げて `glow_intensity` を掛け、白の sRGB の値 (`srgb_white`) で切って sRGB の値の絵にスクリーンで重ね、3 次の式で線形に戻して ACES (露出は掛け済み。白で割る) で表示の色にする。Mac と Windows は本描きが 2 枚目 (光の強さ) へ、光の強さの代わりにこの 10 bit の整数を書き (`strong`。16 bit の小数に光の強さを持つと、丸めの境目の値が 1 つずれるため。透ける物と MSAA は Godot と同じく sRGB の値で混ぜる)、`compat_filter_fragment`・`compat_down_fragment`・`compat_up_fragment` で段を作って、`compat_join` が仕上げる。Web は composer の描画先を 32 bit の小数にして、`CompatPass` が `OutputPass` の代わりに同じことをする。Godot は 1 段目で 3D の絵を最近傍で画素の境目ちょうどを読むので、明るいくっきりした縁のにじみは GPU の丸めで Godot 自身も変わる (撮り比べは段のなだらかな光で見る)。また Godot はにじみの段を 10 bit で持つので、`glow_intensity` が大きいと丸め 1 つで画面が約 1.5 × 強さの段ずれる (撮り比べの Compatibility の場面は強さ 0.8 以下)。shader の `ALBEDO`・`EMISSION` を sRGB として 3 次の式で線形にする (光る強さを掛けた後の値にも掛かる) のは、材質の話なので `post_style` には入れていない。
  - 面の光の式 `shade_style` (`shade_style_standard()` 0・`shade_style_compatibility()` 1。`shade_compatibility`) と日の鏡面反射の強さ `sun_specular` (既定 1。Godot の DirectionalLight3D の `light_specular`。式が 1 の時だけ使う): 1 なら形 (`add_shape`) とメッシュの面を Godot 4.6 の Compatibility の StandardMaterial3D と同じ式で照らす。色 (形の色とメッシュの tint) は 3 次の式で線形にする (メッシュの元の色と模様の画像はそのまま)。日と明かりは Burley の拡散 (粗さと向きで変わる) と GGX (Godot の V_GGX の近い式) で、F90 は F0 × 50 を 0..1 に切った値 (`set_*_fresnel` は使わない。Godot の specular s は kega の specular 4s² と同じ F0)、日の鏡面反射に `sun_specular` を掛ける (明かりは 1)。環境光 (`ambient_*` の半球の光と空の光) は今と同じで、その明るさ (0.3, 0.59, 0.11 の重みの和 × 8 を 1 で切る。滑らかな金属は × 10 まで) で空の映り込みを弱める (Godot の specular occlusion。色の付いた環境光が暗いと映り込みが消える)。空の映り込みは、反射の向きを法線へ粗さ² の割合で寄せ、空 (天頂・地平線・地面と太陽のにじみ。雲と太陽の玉は入れない) に露出とトーンマップ (ACES と白) を掛けて sRGB の近い式を往復した物を読む。Godot は空の cubemap を作る時にもトーンマップの指定を掛ける (sky.glsl の `APPLY_TONEMAPPING` の既定が true で、cubemap の pass もそのまま bind する) ので、映り込みは露出とトーンマップを 2 度通る。粗い面が今の式より明るく出るのはこのため。粗さで決まる cubemap の段 (√粗さ × 5。0..6) の値は、段 3..6 では Godot がその段を作る GGX のサンプルを開きの角で 2 つに分けた輪 (それぞれ 6 方向。角は `godot_layer` の表) の平均で近似し、段 0..2 はぼけが小さいので真ん中の 1 つ、段の間は線形に補間する (`godot_radiance`)。Godot の cubemap (256 画素の 7 段) をそのまま作って読んだ値との差は、撮り比べの板 (誘電体) で 8 bit の 1 以内 (金属の滑らかな面では数段ずれる)。式は Mac・Windows の `shade_godot` (Windows は `POST` の shader の中だけ。`win_fit_post` は式が 1 の時も作り直す) と Web の `godotShadeChunks` (three.js の `RE_Direct`・`RE_IndirectSpecular` を差し替え、`lights_fragment_maps` の映り込みを `kegaGodotRadiance` にし、粗さは three.js の下限と法線の揺れを足さない `roughnessFactor` のまま使う。空の天頂・地平線 (`set_sky`) と露出 (`set_env`) は LightProbe の係数の 5・6・7 番で渡し、ほかは文字にして埋める)。Godot の ProceduralSkyMaterial は色を sRGB の値で混ぜ、地平線からの移り方も kega の空と違うので、空の色の付き方は下の `sky_style_procedural` で合わせる。Godot の DirectionalLight3D の `light_specular` の既定は 1 (0.5 は OmniLight3D・SpotLight3D の既定) なので、既定の日を移すなら `sun_specular` は 1 のまま。
  - 影を落とす日 `shade_style_compatibility_shadow()` (2。`sun_own_pass`。`shade_compatibility` も真): 面の式は 1 と同じで、日の光だけを別に持つ (Godot の Compatibility は影を落とす DirectionalLight3D を別の pass で描き、露出を掛けた sRGB の値を画面に足す。影の無い日は 1 の pass の中)。日の光は霞の分だけ弱め (霞は日の外の光を霞の色へ寄せる)、日の外の光と日をそれぞれ露出を掛けて Godot の sRGB の式にして足す。sRGB の値で足すので、線形で足すより明るい (暗い地面ほど差が大きく、#153 の場面の地面は 8 bit で約 60 段)。足した値は Compatibility の仕上げならにじみがあれば 4、無ければ 1 で切り、Godot の近い式の逆 (pow の形) で光の強さに戻して今までの流れ (10 bit の値・にじみ・トーンマップ) に渡す (`joined`)。仕上げの pass が無い Compatibility (にじみも adjustment も無い) は Godot と同じく pass ごとにトーンマップしてから足す。Mac の Godot は先の pass の値を 10 bit に丸めずに足して 1 回だけ丸めるので、kega も足した値を 1 回だけ丸める (それぞれ丸めて足すと、にじみのある時の 0.25 倍の 10 bit の段がずれて 8 bit で 2 違う所が多く出た)。Mac と Windows は `shade_godot` が日の光を `apart` に分け、`finish_apart` が足す。Web は three.js の方向の光の分を `kegaSun` に分け、霞の chunk の後で `kegaJoined` が足す (pass ごとにトーンマップする時は、足した表示の色を CompatPass がそのまま出すよう ACES を逆に解いた光の強さを出す)。
  - 空の作り方 `sky_style` (`sky_style_standard()` 0・`sky_style_procedural()` 1。`sky_procedural`) と地面の地平線の色 `sky_ground_horizon`・移り方 `sky_ground_curve` (既定は Godot の既定の (0.6463, 0.6558, 0.6708) と 0.02): 1 なら空を Godot 4.6 の Compatibility の ProceduralSkyMaterial と同じ式で描く (背景と、`shade_style_compatibility` の映り込みの空。kega の空の glow・太陽の玉・雲は使わない)。`sky_zenith` は sky_top_color、`sky_horizon` は sky_horizon_color、`sky_ground` は ground_bottom_color、`sky_curve` は sky_curve (Godot の値。0.6 / curve 乗) で、色は sRGB の値のまま混ぜてから 3 次の式で線形にする。太陽のまわり 30 度までは日の色 (sRGB の値) × 強さ (`sun_power` / π) へ寄せる (Godot の既定の sun_angle_max 30・sun_curve 0.15。太陽の玉は DirectionalLight3D の angular_distance の既定 0 なので無い)。Godot の既定の debanding (空に足す揺れ) は真似しないので、Godot の側は `use_debanding` を切って比べる。
  - Compatibility の adjustment: `post_style_compatibility()` の時、`saturation`・`contrast` は Godot の adjustment と同じ式で掛かる (トーンマップの後、Godot の sRGB の値で明暗の差を 0.5 のまわりに広げ、鮮やかさを 3 色の平均のまわりに広げる。`godot_bcs`)。どちらかが 1 でなければ、Godot と同じく仕上げの pass を通す: にじみが無い時も 3D の絵を 10 bit の sRGB の値 (1 で切る) にして、3 次の式で線形に戻し ACES と adjustment を掛ける (`adjusted`。Mac と Windows は 2 枚目に 10 bit の整数を持つ。半精度の小数で持つと丸めの境目が 1 つずれる)。Web は CompatPass が同じ式 (`ADJUST`) で、kega の仕上げの鮮やかさと明暗は掛けない。
  - 白か Compatibility の時の仕上げは、既定の絵の shader をそのまま残すために別に持つ: Mac は `join_post_fragment` (`finisher` が選ぶ)、Windows は D3DCompile のマクロ `POST` を付けて作り直した shader (`win_fit_post`。`#ifdef POST` の所だけ新しい式)、Web は白の割り算を shader の文字に足す (`byWhite`。白が無ければ足さない)。Metal と HLSL は式の形が変わると速い計算が丸めを変え、既定の絵が画素 1 つずれるため。
  - uniform は末尾の 8 つの float4 (`haze`: 霞の濃さ・空の霞・映り込み・重ね方、`glowset`: 強さ・全体の割合・しきい値・幅、`skylit`: 空から面に届く光の色、`skyfill`: 空の色から空の光を作る重み、`glowlv`・`glowlv2`: にじみの段の重み (`glow_weights`) の 1..4 段と 5..7 段。`glowlv2.w` は重みが既定と同じなら 1、`glow_style_godot()` なら 2、`post`: 白で割る値 (`tonemap_divisor`)・Compatibility なら 1 (にじみもあれば 2)・`srgb_white`・スクリーンの白 (Compatibility では代わりに Godot の露出)、`shading`: 面の光の式が Compatibility なら 1・`sun_specular`・日を別に持つなら 1・Compatibility の adjustment がにじみ無しなら 1 (にじみもあれば 2)、`procsky`: 地面の地平線の色と 0.6 / `sky_ground_curve`、`sunsky`: ProceduralSky の日の色 x 強さと 1.6 / 0.15^1.4 (0 なら kega の空)。ProceduralSky の時は `sky_zen.w` が 0.6 / `sky_curve`)。Web は `emit_look` の 48..79 番 (63..69 番は `glow_weights`、70 番は `glow_style`、71 番は `tonemap_white`、72 番は `post_style`、73 番は `shade_style`、74 番は `sun_specular`、75 番は `sky_style`、76..78 番は `sky_ground_horizon`、79 番は `sky_ground_curve`。ProceduralSky の日の色 x 強さは LightProbe の係数の 8 番。88..90 番は `reflect_image`・`reflect_turn`・`reflect_ambient` で、Mac・Windows では `sw_meta` の z (写真の横の向き) と w (面に届く光に混ぜる割合))。Roblox の host は `Look` を読まない。
  - Godot との撮り比べ (`engine/tests/godot_look`): `scene.py` の平らな矩形 (光を受けず、決まった光の強さを出す) の場面を、Godot 4.6 (`godot/` の project。Compatibility は shader の `ALBEDO` を 3 次の式で線形にするので、その逆を渡す) で Forward+ と Compatibility の場面ごとに撮った `refs/` の絵と、kega が同じ値の `Look` で撮った絵 (Mac の shot と Web の Chrome。`--windows` で Windows も) を比べ、どの画素のどの色も 8 bit の差が 1 以内であることを見る。kega の側の矩形は透視のカメラの奥行きに合わせて大きさを縮め、Godot の直交のカメラと同じ画素に置く。Godot の側を撮り直すのは `shoot_godot.py` (Mac の Godot が窓を出すので、描画の方式ごとに 1 回の起動で全部の場面を撮る)。 光の当たる場面 (`compat_lit*`。`scene.py` の `LIT_CASES`) は、粗さ 0.58・1.0 と specular 0.35・0.5 の組の StandardMaterial3D の板を、カメラへの向きから 0°・75°・86° 傾けて置き、DirectionalLight (空には出さない)・色の付いた環境光・空の映り込みと ACES (白・露出) で Compatibility で撮った絵と、同じ値の `shade_style_compatibility` のメッシュ (`run.py` が glb を作り、Mac・Windows は `tools/mesh.py` で焼き、Web は `loadMeshes`・`setMeshes` を通す) を比べる。空は kega の空の式を書いた Godot の sky shader か、一色の ProceduralSkyMaterial (上の通り、色の移り方が違うため)。板の縁 (Godot の絵で 8 より大きい段差から 2 画素以内) は比べない (kega の fov は 1571 mrad で 0.04% 違い、縁の画素の塗り方も GPU で違う)。Godot の映り込みの作り方を Python で写して、kega の近似を決めた時の手順と数は #140。 野原の場面 (`compat_field*`。`scene.py` の `FIELD_CASES`) は、ProceduralSkyMaterial・色の付いた環境光・ACES・adjustment・にじみ (bloom 0.05)・指数の霞・影を落とす DirectionalLight3D と、粗さ 1 の 400 km の地面をすれすれに見下ろすカメラ (near と far は kega の 0.1 m と 1500 m) の場面 (#153) で、kega は `sky_style_procedural`・`shade_style_compatibility_shadow` の箱で描く。トーンマップの前に 10 bit に丸めない変種 (`field_bare`・`field_bare_unshadowed`・`field_fog`) は差 1 以内、にじみか adjustment のある場面 (`field`・`field_red`・`field_adjust`) は 2 まで許す (場面ごとの `limit`)。この 2 つでは Godot がトーンマップの前の 3D の絵を 10 bit で持ち (にじみがあれば 0.25 倍なので 1 段で画面が約 2 段変わる)、段の境目が 1 画素ずれると 2 違う (Mac と Web の `field_adjust` は 1 以内、Windows の WARP は境目の 1 行を別に丸める)。また粗い面の映り込みの輪の近似は、この空 (地平線の上下で色が大きく変わり、太陽のまわりが明るい) では Godot の cubemap より 1〜13% 違い、段の境目を動かす (#156)。Godot の参照画像は、Mac の GL が 10 bit の画面を 8 bit で読む時に下位 2 bit を捨てた値 (四捨五入でない) なので、kega は全体に 1 段暗く出やすい (許す差 1 の中)。
- メッシュは `Assets` の表をアセットのルートの meshes から読む・`mac_features`・`win_features` (その host にできること。desktop binding が `event_feature` で渡す)・`mac_shot`・`win_shot` (アセットと Look つきの shot)。
- Mac のウィンドウの入力 (`mac_window.kizu`): キーを離した・Shift・右ボタン・離した・ホイールも event にする。知らせ `note_capture` でポインタを捕まえ (カーソルを舞台の真ん中へ動かして隠し、動いた量を `event_look` で渡す)、Esc かウィンドウが前面でなくなった時に外す。捕まえている間は、押した所を舞台の真ん中として渡し、画面のボタンには当てない。Windows のウィンドウ (`win_window.kizu`) も同じ event を出す (捕まえている間は毎フレーム、カーソルを舞台の真ん中へ戻して動いた量を測る)。
- `scene_fingerprint`: 描画コマンド列のハッシュ (形・モデル・マーカー・ライト・カメラの全部の数を混ぜる)。描画をターゲットの間で比べる時に使う。

## engine/kizu/engine/shots.kizu

- `shots_name`: 続けて撮るコマの path。out が .bgra ならそのまま (1 本に足す)、ほかは `<out><100000 + n>.png` (連番。ffmpeg の `-i <out>1%05d.png` で読める)。

## engine/kizu/engine/sound.kizu

- `Sound`: 次の説明

```text
音のコマンド。効果音は「このフレームに鳴らす音」(番号・大きさ・高さ) の列、BGM と連続音の強さ (level) は今の状態として渡す。
level (1000 で 1) をどんな音にするかはゲームが host に渡す (Web は config.level。渡さなければ鳴らない)。
番号の名前はゲームが表で決め (sound_name / song_name)、host は名前で音のファイルや Sound を選ぶ。
大きさ (gain) と高さ (pitch: 再生の速さ) は 1000 が元のまま。muted なら host は全部の音を消す。
```

- `play`: 効果音を 1 つ鳴らす (gain と pitch は 1 が元のまま)。pitch はどの host も 0.5..2 に収める。24 を超えた分は捨てる。前フレーム分が `sent` または `delivered` なら先に `open_sound` で空にする。
- `open_sound`・`sound_pending`・`sound_delivered`: 効果音・`cut` のワンショット状態 (未送出か・送出済みか) を管理する (`sound_fingerprint` には含めない)。
- `music`: BGM を song にする。now なら すぐ、そうでなければ次の小節の頭で替える。同じ曲なら何もしない。
- `music_layer(sound, 層, 大きさ)`: 曲の層ごとの大きさ (0..1。層 0 は土台で既定 1、ほかは既定 0。8 層まで)。層のファイルは `bgm_<曲>` (層 0)・`bgm_<曲>_top` か `bgm_<曲>_1` (層 1)・`bgm_<曲>_2` … `_7`。どの層も同じ時刻に始めて回し、大きさだけで混ぜる (昼・夕・夜を時間で混ぜる、盛り上がりで重ねる)。前からの `sound.layer` は層 1 の大きさとして続けて効く (大きい方)。Web は `set_music_layers`、Mac・Windows は `layer_volume` を毎フレーム入れる。Roblox はまだ層 1 (`layer`) だけ。
- `effects_volume`: 効果音全体の大きさ (1 が元のまま)。今の状態として持ち、それからの `play` の gain に掛ける (host は変えない。どの host も同じ数になる)。
- `music_volume`: BGM だけの大きさ (1 が元のまま)。今の状態として持つので、変えるまで続く。どの host もすぐ効かせる。
- `cut_music`: BGM をテープが止まるように音程ごと落として止める。
- `loop_set(sound, slot, id, gain, pitch)`: 繰り返しの効果音 (エンジン音・風の音・回るモーター音など)。slot (0..`max_loops()` - 1 = 7) で効果音の表の id を鳴らし続ける。gain は `play` と同じく `effects_volume` を掛けて持ち、pitch は 0.5..2 に収める。`loop_id`・`loop_gain`・`loop_pitch` は「このフレームに鳴っていてほしい状態」で、`open_sound` が空にする (-1) ので、鳴らし続ける間は毎フレーム (app_frame の描く所で) 呼ぶ。呼ばれなかった slot・gain 0・id が負の slot は止まる。状態なので、同じフレームを何度送っても二重には鳴らない。素材は頭と終わりをつなぐだけ (継ぎ目は素材の側で作る)。Web は emit の `set_loop` を毎フレーム 8 つ送り、audio.js の `loop` が `setTargetAtTime` (時定数 40 ms) で寄せる。Mac・Windows はフレームの Sound を直に読み `sound_loops_step` で寄せ、Roblox は Audio.luau の `loopFrame` が同じ寄せ方をする。どの host も `?record`・`?at`・`?verify`・画像の作成 (`app_snapshot`) の間は鳴らさない (Web の録画の動画にも入らない)。`sound_fingerprint` には鳴っている slot だけを足す (ループを使わないフレームは前と同じ値)。
- `loop_stop(sound, slot)`: その slot を止める (このフレームの中で `loop_set` を取り消す)。
- `sound_speed(sound, 速さ)`: 全部の音 (効果音・`loop_set` の音・BGM) の再生速度 (Godot の `AudioServer.playback_speed_scale` と同じ働き)。テープを遅く回すのと同じく高さも一緒に変わり、`play`・`loop_set` の pitch と BGM の rate に掛ける。`min_sound_speed()` 0.25 .. `max_sound_speed()` 2 に収め (NaN は 1)、1000 倍の整数 (`speed`) で今の状態として持つ (`open_sound` は空にしないので、変えるまで続く。毎フレーム呼んでよい)。host は目標へ毎フレーム寄せる (Mac・Windows・Roblox は差の 0.35、Web は `setTargetAtTime` の時定数 40 ms。`loop_set` と同じ速さ) ので、毎フレーム変えても切れたり跳ねたりしない。鳴らし始めの音だけでなく、鳴っている効果音・ループ・BGM (消えていく前の曲も) にすぐ効く。動的 PCM (`pcm_*`) と、ゲームがその場で合成する音 (Web の config.level) には掛けない。`sound_fingerprint` には 1 でない時だけ足す (使わないゲームは前と同じ値)。Web は emit の `set_sound_speed` を毎フレーム送り、audio.js の `soundSpeed` が鳴っている効果音 (終わるまで覚える)・ループ・BGM・消えていく前の曲の playbackRate を寄せる。Web の曲を替える小節の頭は、曲の中の位置 (速さを変えた所まではその時の速さで数える) から求める (Mac・Windows は再生位置を読む)。Web の録画 (`?record`) の間は効果音の鳴らし始めの高さにだけ掛け、BGM は変えない (rate と同じ)。検査は `engine/tests/sound_speed`: `run.py` (値・指紋・寄せ方・native と wasm)、`mac.py` (Mac の音の道を AVAudioEngine の offline 描画で鳴らし、試験音の高さと毎フレーム変えた時の波を測る。offline では「今すぐ」の始まりが速さの varispeed の手前の時刻とずれるので、場面ごとに engine を作り直す)、`web.py` (audio.js を OfflineAudioContext で同じ場面に)、`windows.py` (Windows 機で音量 0 の XAudio2 に同じ場面を流し、声が 1 秒に読む量と周波数比を見る。窓は出さずタスク スケジューラで流し、終わったらタスクとフォルダを消す。verify には入れず、Windows の音を変えた時に流す)、Roblox は `engine/roblox/tests/sound_speed.luau`。決めた理由: 速さの口を 1 つにしたのは、鳴っている音の pitch を後から変える口が無く、ゲームが全部の音を鳴らし直せないから。範囲の下限 0.25 は Mac の AVAudioUnitVarispeed の下限、上限 2 は早送りに足りる所で、pitch 2 と掛けても 4 (Windows の声の上限に上げた値) に収まる。寄せ方を `loop_set` と同じにしたのは、ヒットストップのように毎フレーム値を変えても 1 フレームで大きく跳ねず、`loop_set` と同じ速さで付いて来るから。Mac だけ速さを 1 つの varispeed で掛けるのは、AVAudioEngine の途中に置ける (Web Audio と XAudio2 には全体の速さを変える所が無く、声ごとに掛ける) から。Mac の BGM を AVAudioPlayer から AVAudioEngine に移したのは、AVAudioPlayer の rate は高さを保ち、高さを下げる口が無いから。
- `watch_music(sound)`: 鳴っている BGM の位置を host に頼む (`event_music`)。今の状態として持つので 1 度呼べば続き、`sound_fingerprint` には足さない。Web は emit の `watch_music_position` を頼んだ時だけ呼ぶので、使わないゲームの呼び出しは前と同じ。
## engine/kizu/engine/sound_loops.kizu

- `SoundLoops`・`sound_loops_step`: Mac・Windows の host が繰り返しの効果音を滑らかに変える寄せ方 (Roblox の Audio.luau も同じ数で書く)。slot ごとに今鳴らしている id・大きさ・高さを持ち、毎フレーム目標へ差の 0.35 だけ寄せる (60 fps でおよそ 40 ms)。目標が無い・ミュート・別の id の時は、まず大きさを 0 へ寄せ、0.001 を切ったら止める (`loop_step_stop`)。別の id ならその次に 0 から始める (`loop_step_start`)。それ以外は `loop_step_keep` で、host は大きさと高さを入れるだけ。
- `forget_loop`: host が鳴らせなくなった slot を忘れる (次に目標があれば始め直す)。
- `sound_loops_busy`: 鳴っている slot か鳴らしたい slot があるか (無ければ Mac は engine を起こしに行かない)。
- `SoundSpeed`・`sound_speed_step`: Mac・Windows の host が全部の音の速さ (`sound_speed`) を寄せる。毎フレーム目標へ差の 0.35 だけ寄せ (差が 0.0005 を切ったら目標にする)、前に入れた値から変わった時だけ true を返す (host はその時だけ声に入れ直す)。Roblox の Audio.luau の `speedFrame` も同じ数で書く。
- `sound_rate`: 声に入れる速さ (pitch × 速さ) を 0.125..4 に収める (Windows の声の最大の速さ 4 の中)。
## engine/kizu/engine/win_music.kizu

```text
Windows の BGM (`WinMusic`)。`win_use_music(&var win, 曲の名前の関数, 数)` で曲の表を受け、曲の層を初めて鳴らす時に PCM にして持つ (wav はそのまま、
mp3 は Media Foundation の source reader でメモリから 16 bit の PCM に直す。160 秒の層で約 28 MB)。層ごとに XAudio2 の source voice を作り、
無限に回す buffer を入れ、同じ操作の組 (operation set) で同時に始める。曲を替える時は、層 0 の再生位置 (SamplesPlayed。曲の中の位置なので速さを変えてもずれない)
で次の小節の頭を待って始め (コマごとに見るので最大 1 コマ遅れる)、古い曲を bar/8 を今の速さ (rate × sound_speed) で割った秒で消す。
声の速さは rate × sound_speed (`sound_rate` で 4 まで。声の最大の速さは 4)。mp3 は audio/bgm_* だけを `.pak` に入れる (効果音の mp3 は入れない。tools/pack.py)。
鳴っている BGM の位置 (`event_music`。`win_music_poll`) は、層 0 の SamplesPlayed を曲の長さで割った余り。
```

- `win_voice_seconds`: 層 0 の声が曲の中で進んだ秒。XAUDIO2_VOICE_STATE は packed(1) なので、SamplesPlayed は byte 12 から (`win_pcm_voice_state` で読む)。

## engine/kizu/engine/states.kizu

-  次の説明

```text
状態の移り変わりを集める (./kega states <ゲーム> の元。headless の `states` から使う)。
ゲームは、見たいステートマシン (画面の段階・シーンなど) を states_machine で並べ、遊びながら毎回 (入力を渡した後と、フレームを
進めた後) 各ステートマシンの今の状態の番号を StatesNow に入れて states_watch に渡す。states_watch は前と比べて、変わったステートマシンの
move の行を出す。行の形は kega の tools/states.py の頭にある。
状態の番号を名前にするのはゲームの関数 names(ステートマシンの番号, 状態の番号) (英数字。空白を含まない)。
子のステートマシン (states_parent) は、親のステートマシンが親の状態の間だけ数える (例: 挑戦中だけボードのシーンを見る。リプレイで同じ挑戦を
流し直す間は数えない)。draw なら俯瞰の図で親の状態の箱の中に描く。
開発ウィンドウ (studio.kizu) は quiet な States で同じことをし、行を出す代わりに、入った状態・通った矢印・移り変わった tick (マーカー) を覚えて図と
timeline に描く。Luau には変換しない (headless と開発ウィンドウだけが呼ぶ)。
```

- `StatesNow`: 各ステートマシンの今の状態の番号 (value) と、変わった時のきっかけに使う名前の番号 (note。-1 なら打った文字か time。 0 以上なら names(1000 + ステートマシンの番号, note) をきっかけにする。例: マップから入った節の種類)。again なら、値が同じでも 同じ状態にもう一度入った (自分へ戻る矢印) として数える。
- ステートマシン k の知っている状態 (k * 32 から known_count[k] 個): 値、今の回で初めて入った tick (-1 はまだ)、このウィンドウで入ったか。
- ステートマシン k の通った矢印 (k * 32 から edge_count[k] 個)。
- 今の回の移り変わりのマーカー (tick、ステートマシン、入った状態)。
- `new_quiet_states`: 行を出さない States (開発ウィンドウで、図と timeline のために覚えるだけ)。
- `states_machine`: ステートマシンを足して番号を返す。id は英数字の名前、title は見出し。
- `states_state`: ステートマシン m の状態 value の見出し (遊びで一度も入らなかった状態も、図に点線で出る)。
- `states_label`: 名前 name の見出し (states_state で書かなかった状態。入った時だけ図に出る)。
- `states_parent`: ステートマシン child は、ステートマシン parent が状態 value の間 (に入る時・出る時も) だけ数える。draw なら俯瞰の図で、その状態の箱の中に描く。
- `states_begin`: 回 run を始める。次の states_watch は始めの状態 (start の行) を出して覚える。
- `states_end`: 回の終わり: 「run <回>」を出す。次の行には、ゲームがその回を流し直す文字 (headless の shot に渡す物。例: <種 + 1>:<入力列>) を出す。
- `states_shot_delay`: 状態に入ってから何 tick 後の画面を撮るか (シーンが切り替わった画像が出るまで待つ。省くと 0)。
- `states_watch`: 今の状態を前と比べ、変わったステートマシンの move の行を出す。ch は今打った文字 (0 なら時間で変わった)、tick は回の中の時刻 (その画面を撮れる tick。撮れない画面なら -1)。
- `states_restart`: states_watch と同じだが、ボードを作り直した時 (新しい回・リプレイの始め) に呼ぶ。親を持たないステートマシンの変化だけ出し、 子のステートマシンは今の値を覚えるだけ (作り直しで戻った値を、遊びの移り変わりとして数えない)。
- 作り直したボードの子の状態は、移り変わりにせず「入った」とだけ覚える (開発ウィンドウの図と timeline)。
- `say_starts`: 回の始めの状態を「start <回> <ステートマシン> <状態> <tick>」で出す。
- `counted`: 親が親の状態にいるか (前か今のどちらか。親に入ったのと同じ時、出たのと同じ時に子が変わっても数える)。
- `inside_now`: 親が今、親の状態にいるか (上まで)。
- `put_cause`: きっかけ: 打った文字 (記号と英数字はそのまま、Enter Esc BS Space は名前)。0 なら time。
- `known_at`: ステートマシン m の状態 value の、known の場所 (無ければ足す。足せなければ -1)。
- `enter`: 状態に入った (tick が 0 以上なら、今の回のマーカーにする)。
- `states_adopt`: 今の値を覚えるだけ (開発ウィンドウで tick を動かした時。流し直しで戻った値を、移り変わりとして数えない)。
- `states_forget`: tick より後のマーカーと「初めて入った tick」を消す (戻した後に打った・値を変えた時。その先は別の流れになる)。
- `nth_name`: names (空白で区切った名前) の value 番目 (範囲の外は "-")。ゲームの names 関数で使う。
- `states_gap`: 回ごとの打つ間 (tick)。gap が 0 以下なら、回ごとに 8・14・20 と変える (遅い回は負けて、負けた所にも入る)。

## engine/kizu/engine/studio.kizu

-  次の説明

```text
開発ウィンドウ (./kega run <ゲーム> window): Godot のように、舞台 (ゲームの画面) を真ん中に置き、周りにツールパネルを並べる。
  左: 状態の図 (states.kizu のステートマシン。今いる状態を光らせ、押すとその状態に初めて入った tick へ動く)
  右: inspector (run は今の状態の行と調整する値、start は開始点の editor)
  下: timeline (止める・進める・戻すのボタンと、tick を動かすスライダー。スライダーには状態が移り変わったマーカー)
ツールパネルの単位は、ウィンドウの高さを 1000 とする (幅はウィンドウの縦横の比で変わる)。舞台の置き場所は studio_layout が決め、host
(mac_window の measure) もこれで舞台を置く。押せる物は viewer の overlay のボタンで、host は event_button の a を
viewer_button_base() + 番号、b c を押した位置にして渡す。ゲームの desktop binding はそれを studio_click に回す。
binding 層の物なので、Luau には変換しない。
```

- `dock_left`: ツールパネルの幅 (左・右) と、下の timeline の高さ。
- `StudioLayout`: 舞台の場所 (ツールパネルの単位、左上から)。width はウィンドウの幅、line_top は timeline の上の端 (舞台のすぐ下)。
- `studio_layout`: ウィンドウの幅 width (高さ 1000 とした単位) の時の舞台の場所。左右のパネルの間で、下に timeline の場所を残して 16:9 で入る一番大きな四角 (上に寄せ、timeline はそのすぐ下)。
- `timeline_button`: timeline のスライダーのボタンの番号 (押した・引いた位置で tick を決める)。
- `node_button`: 状態の図の箱のボタン (40000 + ステートマシン * 100 + known の番号)。
- `studio_click`: 板のボタンを押した (event_button の a が viewer_button_base() 以上の時。x は押した位置)。timeline と状態の図は 「その tick へ動く」(viewer_seek) にし、ほかは viewer_click と同じ。
- `viewer_time`: 今の tick と、timeline の終わり (残している入力の最後か、進んだ一番先) を渡す (毎フレーム、studio_paint の前に)。
- `studio_paint`: ツールパネルを描く (overlay に積む。状態の行 viewer_add を足し終えてから)。width はウィンドウの幅 (高さ 1000 とした単位)。
- パネルの地。
- `machine_shown`: 状態の図 (左)
- `machine_shown`: ステートマシン k を描くか: 親の無いステートマシンと、親が親の状態にいるステートマシン (今のシーンに関わる物だけ)。入れ子で描かない子 (states_parent の draw が false。例: 種類ごとの行動) は、最初の状態から動いている間だけ。
- `machine_color`: ステートマシンの色 (timeline のマーカーと図の見出しで同じ)。
- `paint_machine`: ステートマシン k を y から描き、次の y を返す。状態は楕円の上に並べ、通った矢印を引く。
- 箱の場所。
- 通った矢印 (多く通った物ほど濃い)。行き来する組は少しずらす。
- 箱 (今いる状態は光らせる。このウィンドウで入った状態ははっきり、まだ入っていない状態は薄く)。
- `box_cut`: 中心から (dx, dy) の向きに進んで、半分の大きさ hw x hh の箱の縁に着く割合 (0..1)。
- `paint_inspector`: inspector (右)
- 今の回を残す (開始点:入力列 tick)。
- 今の状態の行。
- 調整する値 (editor の live の項目。[-] [+] で変えると、同じ入力をその値で流し直す)。
- `paint_timeline`: timeline (下)
- 操作のボタン。
- スライダー (押す・引くとその tick へ)。
- 移り変わりのマーカー (ステートマシンの色。同じステートマシンで近すぎるマーカーは 1 本にまとめる)。
- 今の tick。
- ステートマシンの色の見本。

## engine/kizu/engine/view.kizu

- カメラから見た画面の位置。host が描くのと同じカメラ (Scene の eye / target / fov、上は +y) で、3D の点を 画面の座標 (高さ 1000、幅 aspect。input.kizu) に写す。目印や画面の上の文字を物に合わせて置く時と、 タップした所の物を選ぶ時に使う。
- `Spot`: 画面の位置 (x, y) と、カメラの前への距離 depth (m)。depth が 0 以下ならカメラの後ろ。
- `view_of`: scene のカメラの View。aspect は画面の幅 (高さ 1000 とした単位)。
- 右 = 前 × 上 (上は +y)、カメラの上 = 右 × 前。
- `project_target`: カメラが見ている点 (Scene の target) の画面の位置 (消失点)。

## engine/kizu/engine/viewer.kizu

-  次の説明

```text
確かめ用の viewer: 開発ウィンドウのツールパネル (studio.kizu) の中身と操作。止める・1 tick ずつ進める・戻す・開始点からやり直す・
調整する値を変える。操作はマウスだけ (遊ぶキーと混ざらないように、キーは使わない。.app では出さない)。host はパネルのボタンを
押した時、event_button の a に viewer_button_base() + 番号を入れる。
何をするか (戻す・やり直す・値を変える) はゲームの desktop binding が決める。engine は操作の読み取りと、パネルの描画だけ持つ。
行の文字は文言の表を通さず、そのまま描く (ViewerText。overlay の文言の番号 -2 - k が k 行目)。確かめ用なので英数字で書く。
binding 層の物なので、Luau には変換しない。
```

- `ViewerLine`: 1 行を組み立てる。
- `line_pair`: 「名前 値」を空白で区切って足す。
- `line_name`: names (空白で区切った名前) の value 番目 (範囲の外は -)。
- `Viewer`: 開発ウィンドウのツールパネル (studio.kizu) の中身。paused は止めている、status は状態の行の数、tab は inspector のページ (0 run、1 start)。 editor は開始点の editor (editor.kizu。live の項目は調整する値の行に出る)。pick は最後に変えた値 (目立たせる)。 saved は残した後、ボタンを「saved」にしておくフレームの数。tick と end は timeline の今と終わり、line_* はスライダーの場所。
- `viewer_button_base`: 板のボタンを押した時の event_button の番号の始まり (ゲームのボタンと重ならない)。
- `viewer_none`: ゲームにしてもらうことの種類 (viewer_click が返す)。
- `viewer_start`: editor の start: 開始点 (editor_spec) から始める。
- `viewer_save`: save: 今の回 (開始点:入力列 tick) を残す。
- `viewer_edit`: editor の値を変えた: 開始点 (editor_spec) のボードを止めて見せる。
- `viewer_seek`: timeline や状態の図を押した: tick (amount) へ動く。
- `ViewerAction`: kind は viewer_* の種類、amount は何 tick か (進める・戻す)、param は変えた editor の項目 (change)。 change の時は、editor の値はもう変えてある (ゲームは editor_spec を読んで流し直す)。
- `press_button`: ボタンの番号: 1 やり直す、2 1 秒戻す、3 1 tick 戻す、4 止める・動かす、5 1 tick 進める、6 1 秒進める、10 残す、20 editor の start、 31 32 inspector のページ (run・start)、100 + k は editor の項目 k を下げる、200 + k は上げる、10000 から上は editor の中のボタン (editor_press)。timeline (30) と状態の図 (40000 から) は studio_click が見る。
- `viewer_click`: 板のボタンを押した (event_button の a が viewer_button_base() 以上の時)。
- `viewer_clear`: 行を空にする (毎フレーム、行を足す前に)。
- `viewer_add`: 状態の行を足す (調整する値より前に)。
- `push_line_at`: 行を足して、その番号を返す。
- `viewer_button`: ボタン (四角と文字)。
- `viewer_keep`: 1 行 (line) を path の終わりに書き足し、同じ行を標準出力にも出す (save。開発ウィンドウだけ)。

## engine/kizu/engine/win_assets.kizu

```text
Windows のアセットを読む。exe の拡張子を .pak に替えたファイル (tools/pack.py) を先に探し、無ければ exe の隣のフォルダから読む (開発用)。
末尾の形 (little endian): ファイルの中身 … | 目次 | "KEGAPAK1" | 目次の位置 (u64)。目次は数 (u32) と、ファイルごとに名前の長さ (u32)・名前・位置 (u64)・大きさ (u64)。
名前は "<種類>/<名前><拡張子>" (例 audio/se_hit.wav・images/ja/title.png・meshes/cat.mesh)。
```

- `win_asset`: 1 つのアセットをメモリ (VirtualAlloc) に読む。読むたびに `.pak` を開いて目次を引く (アセットは始めに 1 回ずつ読むだけなので、目次を持ち続けない)。使い終えたら `win_free`。
- `win_picture`: PNG のバイト列から GDI+ の bitmap を作る (SHCreateMemStream で写した IStream から。bitmap が生きている間 stream を放さないので、組で持ち `win_drop_picture` で放す)。
- `win_image`: 画面に重ねる画像。プレイヤーの言語の images/<ja|en>/<file> を先に、無ければ images/<file>。

## engine/kizu/engine/win_audio.kizu

-  次の説明

```text
Windows の効果音。audio の <名前>.wav (16 bit などの PCM。./kega build <ゲーム> win が web/audio を `.pak` に入れる) を
XAudio2 (Windows 10 から入っている xaudio2_9.dll) で鳴らす。Mac (mac_audio.kizu) と同じく、同じ音が重なってよいよう 1 つの音に 4 つの声を持ち、順に使う。
高さ (pitch) は `SetFrequencyRatio`。.mp3 は読まない。binding 層なので Luau には変換しない。
全部の音の速さ (`sound_speed`) は声ごとに掛ける (XAudio2 には全体の速さを変える所が無い): 効果音の声は鳴らし始めた pitch を覚えて (`voice_pitch`)、
寄せた速さが変わったコマに全部の声の `SetFrequencyRatio` を pitch × 速さにし直す。ループの声と BGM の声も毎フレーム pitch × 速さ・rate × 速さを入れる。
XAudio2 は入れた比を次の処理 (約 10 ms ごと) で効かせ、比を変えても声は鳴らし直さないので切れない。
```

- 音ごとの PCM の番地と byte の数 (読んだ file の中。プロセスの終わりまで持つ)。
- `win_load_audio`: 音の表 (番号 0..count の名前を names で引く) を読む (`win_use_assets` から)。
- COINIT_MULTITHREADED は 0。
- XAUDIO2_DEFAULT_PROCESSOR は 1。
- CreateMasteringVoice 7 (既定の出口。AudioCategory_GameEffects 6)。
- exe の dir (終わりの \ まで)。
- exe\..\audio\<名前>.wav、無ければ <dir>/<名前>.wav。
- `win_append`: 終わりに 0 を置いた UTF-16 の path に text (ASCII) を足し、次の位置を返す。
- `win_read_file`: file をまるごと読む (読めなければ data が 0)。読んだ memory は放さない。
- GENERIC_READ、FILE_SHARE_READ 1、OPEN_EXISTING 3。
- `win_open_wav`: RIFF の WAVE から fmt と data を探し、音 id の声を作る。
- PCM (WAVE_FORMAT_PCM 1) だけ。WAVEFORMATEX の cbSize は PCM では読まれない。
- CreateSourceVoice 5 (flags 0、最大の速さ 4 倍 (`win_max_ratio`。pitch 2 × sound_speed 2)、callback・送り先・効果は無し)。
- `win_play_sounds`: このフレームの効果音を鳴らす。先に `win_play_loops` を呼ぶ。
- `win_play_loops`: 繰り返しの効果音 (`loop_set`)。slot ごとに source voice を 1 つ持ち (その音の wav の形で作り、別の形の音に替える時は作り直す。`win_loop_voice`)、`sound_loops_step` の結果で、無限に回す buffer (LoopCount = XAUDIO2_LOOP_INFINITE) を入れて始める・大きさと高さを入れる・止める。
- IXAudio2SourceVoice (IUnknown ではない) の Stop 20、FlushSourceBuffers 22、SubmitSourceBuffer 21、SetVolume 12、 Start 19。XAUDIO2_BUFFER は flags (XAUDIO2_END_OF_STREAM 0x40)、byte の数、番地、残りは 0。
- 動的 PCM (`WinPcm`・`win_audio_set_pcm` ほか): 16 スロット分のステレオ IEEE float (`WAVE_FORMAT_IEEE_FLOAT = 3`、2ch、32bit) PCM を `VirtualAlloc` に置き、XAudio2 のソースボイスで再生する (`win_ensure_audio_engine` で遅延初期化)。ループ時の途中シークは残り区間と先頭ループ区間を 2 本連続で `SubmitSourceBuffer` して XAudio2 の `LoopBegin >= PlayBegin` 制約を満たし、`GetState` (25、packed(1) の `BuffersQueued` と `SamplesPlayed`) から現在位置を求める。差し替え時は古いボイスを停止・解放し `VirtualFree` で解放する。

## engine/kizu/engine/win_gpu.kizu

-  次の説明

```text
3D の描画 (Direct3D 11)。Mac の host (mac_gpu.kizu の Metal) と同じ shader を HLSL に写し、同じ見た目に描く。
形・行列・インスタンスの中身 (box_mesh・camera_of・uniforms・instance など) は mac_gpu.kizu のものをそのまま使う。
shader は起動の時に D3DCompile (Windows に入っている d3dcompiler_47.dll) で作る。COM の物は vtable の番号で呼ぶ
(番号は d3d11.h・dxgi.h の並び)。頂点とインスタンスは StructuredBuffer で渡し、頂点の番号から読む (Metal と同じ)。
```

- 形ごとの頂点の始まりと数 (block, ball, cylinder, ring)。
- `WinStage`: 舞台の場所 (ピクセル、左上から)。
- `win_method`: COM の物の vtable の index 番目の関数。
- `win_call0`: 整数と番地だけを受け取る method (UINT は下の 32 bit だけが読まれる)。戻り値は HRESULT (void の method では意味が無い)。
- `win_make1`: 物を作る method (最後の引数に作った物が返る)。
- `win_get`: 番地や大きさを返す method (ID3DBlob の GetBufferPointer・GetBufferSize)。
- `win_open_gpu`: 描く用意。device と context は D3D11CreateDevice などで作った物。
- ID3D11Device の CreateVertexShader 12、CreatePixelShader 15。
- 影の深さの画像 (R32_TYPELESS 39 を、深さ D32_FLOAT 40 として描き、R32_FLOAT 41 として読む)。 BIND_SHADER_RESOURCE 8 | BIND_DEPTH_STENCIL 64。
- CreateDepthStencilView 10 (D3D11_DSV_DIMENSION_TEXTURE2D 3)。
- CreateShaderResourceView 7 (D3D11_SRV_DIMENSION_TEXTURE2D 4、mip 0 から 1 枚)。
- 比べて読む (COMPARISON_MIN_MAG_LINEAR_MIP_POINT 0x94、CLAMP 3、LESS 2、MaxLOD は FLT_MAX)。
- CreateSamplerState 23。
- 裏も描く (FILL_SOLID 3、CULL_NONE 1、深さで切る)。Metal の既定と同じ。
- CreateRasterizerState 22。
- alpha を掛けてある色を上に重ねる (ONE 2、INV_SRC_ALPHA 6、ADD 1)。
- CreateBlendState 20。
- `win_shader`: HLSL の entry を target (vs_5_0・ps_5_0) で作り、device の make 番目の method で shader にする。
- D3DCOMPILE_OPTIMIZATION_LEVEL3 は 1 << 15。
- ID3DBlob の GetBufferPointer 3、GetBufferSize 4。
- `win_constants`: 定数の buffer (BIND_CONSTANT_BUFFER 4)。
- CreateBuffer 3。
- `win_structured`: stride byte の要素 count 個の StructuredBuffer (BIND_SHADER_RESOURCE 8、MISC_BUFFER_STRUCTURED 0x40)。data が 0 で なければ、その中身で始める。
- `win_buffer_view`: buffer の count 個の要素を shader から読む view (D3D11_SRV_DIMENSION_BUFFER 1)。
- `win_texture`: 2D の画像 (format は DXGI_FORMAT、usage は D3D11_USAGE、bind と access は D3D11_BIND・D3D11_CPU_ACCESS の和)。
- CreateTexture2D 5。
- `win_depth_state`: 深さの比べ方 (LESS 2・ALWAYS 8) と、書くか。stencil は使わない (KEEP 1、ALWAYS 8)。
- CreateDepthStencilState 21。
- `win_fit_depth`: 深さの画像を描く先の大きさに合わせる (D32_FLOAT 40、BIND_DEPTH_STENCIL 64)。
- `win_upload_layer`: 重ねる 2D のピクセルを GPU へ写す (B8G8R8A8_UNORM 87、BIND_SHADER_RESOURCE 8)。前のフレームから描き直していなければ写さず、範囲だけ描き直したならその範囲だけ写す (UpdateSubresource の box)。
- 遮蔽 (occlusion) を使わない時は、その深さと暗さの画像を作らない。撮った絵 (note_photo) のための舞台の大きさの画像は、撮り終えたら放す (Mac も同じ)。
- UpdateSubresource 48。
- RSSetViewports 44。
- ClearDepthStencilView 53 (D3D11_CLEAR_DEPTH 1、深さ 1)。
- `win_draw_scene`: 描く先 (target: 描く先の view、width x height ピクセル) の、舞台の場所に scene を描き、canvas (舞台の大きさの重ねる 2D) を 重ねる。外は黒。 3D (`win_draw_3d`)・GPU へ写す (`win_upload_layer`)・重ねる (`win_put_layer`) の順で、窓の host はコマごとの時間を測るために 3 つを別々に呼ぶ。
- 形を種類ごとにまとめてインスタンスにする。
- 影: 太陽から見た深さだけを描く。前のフレームで読んだ影の画像を外してから描く先にする。 PSSetShaderResources 8、OMSetRenderTargets 33。
- RSSetState 43、IASetPrimitiveTopology 24 (TRIANGLELIST 4)、IASetInputLayout 17。
- VSSetConstantBuffers 7、PSSetConstantBuffers 16、VSSetShaderResources 25。
- VSSetShader 11、PSSetShader 9、OMSetDepthStencilState 36、OMSetBlendState 35。
- DrawInstanced 21。
- ClearRenderTargetView 50。
- Draw 13。
- PSSetSamplers 10。

## engine/kizu/engine/win_host.kizu

-  次の説明

```text
Windows の host (外部のライブラリを使わず、Windows 10 から入っている Win32・Direct3D 11・GDI+ を直接呼ぶ)。Mac の host
(mac_host.kizu) と同じ形: ゲームの desktop binding は、毎フレーム win_begin で入力と経過時間を受け取って App に渡し、
win_draw で App のフレームを描く。見せるのは flip model の swap chain で、画面の書き換えに合わせる (vsync)。
ウィンドウを出さない win_shot は WARP (CPU で描く Direct3D) で描くので、画面の無い ssh からでも使える。
binding 層なので unsafe を使い、Luau には変換しない。x64 の Windows 10 から。
```

- `win_hardware`: D3D_DRIVER_TYPE_HARDWARE 1、D3D_DRIVER_TYPE_WARP 5。
- `win_levels`: D3D_FEATURE_LEVEL_11_0 だけを頼む (shader model 5)。
- `open_win`: ウィンドウを開いて描く用意をする。描けなければ gpu.failed。texts は文言の番号から文 (プレイヤーの言語。win_japanese で選ぶ)。
- DXGI_SWAP_CHAIN_DESC: 大きさはウィンドウの中身に合わせ (0)、B8G8R8A8_UNORM 87、DXGI_USAGE_RENDER_TARGET_OUTPUT 0x20、 2 枚、ウィンドウ (hwnd)、Windowed、DXGI_SWAP_EFFECT_FLIP_DISCARD 4。
- GPU が無ければ (仮想マシンなど) WARP で描く。
- `win_aspect`: 舞台の幅 (高さ 1000 とした単位)。始めに event_aspect で App に渡す。
- `win_begin`: フレームの始め: 溜まった入力を events に入れ (前のフレームの画面のボタンの上で押したならボタンの番号にする)、 前のフレームからの経過時間 (マイクロ秒、最大 0.1 秒) を返す。
- `win_fit_swap`: swap chain の画像をウィンドウの中身の大きさに合わせ、描く先の view を作り直す。
- IDXGISwapChain の ResizeBuffers 13 (枚数と形はそのまま)、GetBuffer 9。
- ID3D11Texture2D の IID {6f15aaf2-d208-4e89-9ab4-489535d34f9c}。
- ID3D11Device の CreateRenderTargetView 9。
- `win_draw`: フレームを描いて見せ、未送出のワンショット出力 (効果音・`cut`・知らせ) を処理して `frame_delivered` にする。
- `win_set_pcm`・`win_set_pcm_array`・`win_clear_pcm`・`win_pcm_*` と `pub audio`: `WinAudio` の動的 PCM スロット操作の公開ラッパー。`Win` は `Assets` 経由で view を内包するため、ローカル `[]f64` スライスを渡す場合は `pub audio` (`win_audio_set_pcm(&var win.audio, ...)`) または `win_set_pcm_array(&var win, ...)` を使う。`win_begin` が `win_audio_pcm_poll` で `event_pcm_state` を流し、`win_draw` がミュート連動と `note_pcm_*` のワンショット処理を行う。
- Present 8 (画面の書き換え 1 回を待つ)。
- `win_shots_open`・`win_shots_frame`・`win_shots_close`: `mac_shots_*` と同じ形 (WARP の device とモデルを 1 回だけ作る)。
- `win_shot`: ウィンドウを出さずに frame を width x height で、ゲームのアセット (Assets) と Look で描き、ピクセル (BGRA、上の行から) を path に書く (確かめ用)。path が .png なら PNG で。アセットが読めなければ描かずに false。
- 描く先 (BIND_RENDER_TARGET 0x20) と、CPU で読む写し (USAGE_STAGING 3、CPU_ACCESS_READ 0x20000)。
- CopyResource 47、Map 14 (D3D11_MAP_READ 1)、Unmap 15。D3D11_MAPPED_SUBRESOURCE は番地と 1 行の byte。
- `win_copy_rows`: 1 行 row byte のピクセルの、各行の前の used byte を out に並べる。

- `win_loading`: 素材の読み込みが 0.4 秒を超えたら、最初のコマを待たずに窓を出し、進み具合の棒を 0.05 秒ごとに描く (`win_use_assets` が模型を 1 つ読むごとに呼ぶ)。それより早く済むゲームは今まで通り、最初のコマと一緒に窓が出る。棒はシェーダーを使わず、ClearRenderTargetView 50 と back buffer への UpdateSubresource 48 で描く。その間の入力はゲームに渡さずに捨て (`win_pump_loading`)、窓を閉じたら残りを読まずに終わる。

### 場面の切替 (`win_next_run`)

- 前は切り替えるたびに exe を起動し直したので、素材の多いゲームは毎回読み込みを待った。今は `KEGA_DEV_NEXT` (起動側が渡すパス) のファイルに次の回の `KEGA_DEV_*` を `名前=値` の行で受け取り、`DevPlay`・保存・音・パッド・写真・知らせ済みの値を初めの状態に戻して、ゲームが新しい App で始める。GPU に載せた模型と絵・デバイス・ウィンドウ・曲の読み込みは残す。
- 枠の操作 (場面・F8・巻き戻し) は今までどおり信号のファイルを書いてから回を終え、起動側がファイルを置くのを 5 秒まで待つ。来なければ false を返して exe が終わり、起動側が起動し直す。起動側から先に置いた時は 0.1 秒ごとの確認で見つけて切り替える。
- 起動側は別名で書いてから改名する (書きかけを読ませない)。受け取ったかどうかは、ファイルが消えたかで見る。
- host に毎回の状態を足す時は `win_restart_run` でも戻す。

## engine/kizu/engine/win_overlay.kizu

-  次の説明

```text
画面に重ねる 2D (overlay.kizu の Overlay) を GDI+ (Windows に入っている gdiplus.dll の flat API) で描く。手順は Mac の
host (mac_overlay.kizu) と同じで、色は sRGB のまま重ねる。描く先は自分で取った BGRA のピクセル (alpha は掛けてある) で、
GPU へは描き直した範囲だけを写す (mac_painted.kizu)。文字は形 (path) にして塗るので、回しても縁取りしても同じ形になる。フォントは游ゴシック
(Yu Gothic) の Bold (無ければ Meiryo の Bold) を、同じ色の縁で太らせて Mac の Hiragino Sans W9 に近づける (UI 用の
Yu Gothic UI は仮名の幅が狭く、Mac より文が短くなる)。ゲームがフォントを同梱していれば win_canvas_font で替える (そのままの太さで描く)。
文言を埋める手順 (fill_text) は Mac と同じものを使う。
```

- 呼び出しで返ってくる物 (作った物の handle など)。
- `WinCanvas`: 重ねる 2D の描く先 (舞台の大きさの BGRA、alpha は掛けてある)。
- フォントと、行の頭の余白を除いて測る文字の並べ方。
- フォントの上の高さと、行の真ん中から基準線までの長さ (文字の大きさに対する割合)、文字の太さ、太らせる縁の太さ。
- 行の終わりの空白も幅に入れる (StringFormatFlagsMeasureTrailingSpaces は 0x800)。CoreText と同じ。
- `win_canvas_font`: ゲームが同梱するフォントで描く (fonts/<file> を `win_asset` でメモリに読み、GdipPrivateAddMemoryFont で足し、GdipGetFontCollectionFamilyList の先頭を写して使う。メモリは放さない)。読めなければ既定のフォントのまま。
- canvas の textBaseline "middle" と同じ (Mac も同じ計算)。
- `win_family`: 名前のフォント (無ければ 0)。
- `win_clear_canvas`: 大きさを合わせて、透明にする。
- `WinSurface`: 自分で取ったピクセル (BGRA、alpha を掛けてある) と、それに描く GDI+ の bitmap と graphics。
- MEM_COMMIT | MEM_RESERVE、PAGE_READWRITE。
- PixelFormat32bppPARGB。
- 縁をなめらかに (SmoothingModeAntiAlias 4)。座標は canvas と同じくピクセルの角 (PixelOffsetModeHalf 4)。
- 幅はピクセルに合わせずに測る (TextRenderingHintAntiAlias 4)。
- MEM_RELEASE は 0x8000。
- `win_argb`: 色 (0xRRGGBB) と不透明度 (0..1) を GDI+ の ARGB に。
- `win_pen`: 太さ width の筆 (cap: LineCapFlat 0・LineCapRound 2、join: LineJoinMiter 0・LineJoinRound 2)。
- UnitWorld は 0。
- `win_dash`: 破線 (Mac と同じく dash と dash * 0.8 の繰り返し。GDI+ は筆の太さを 1 とした長さで受け取る)。
- FillModeAlternate は 0。
- MatrixOrderPrepend は 0 (canvas の translate と同じ)。
- `win_turn`: 回す (mrad)。
- `win_paint_overlay`: overlay を出した順に描く。texts は文言の番号から文 (プレイヤーの言語)。
- 描き終えたピクセルを読めるようにする (FlushIntentionSync 1)。
- `win_box_path`: 中心が原点の四角 (角の丸み radius) の形。
- 縦のグラデーション (上が alpha、下が alpha2)。端の外は折り返して、端の色のままにする (WrapModeTileFlipXY 3)。
- `win_fill_points`: 点を並べた形を塗る。
- 先細りの線は台形で塗る。
- `win_fit_shade`: 周りを暗くして、真ん中へ目を集める (Mac と同じく、中心から高さの 0.35 倍までは透明、0.95 倍から外は alpha の黒)。 画面の隅まで覆う円の、中心へ向かう色の並びで、使い回す画像に描いておく。
- 位置は縁が 0、中心が 1。
- `win_utf16`: UTF-8 の文を UTF-16 に (終わりの 0 は付けない)。長さを返す。
- `win_text_width`: 1 行の幅 (行の頭の余白を除き、終わりの空白は入れる)。`GdipMeasureString` は字詰めを入れない (path は入れる) ので、同梱の書体で全部の字が書体にある行は `win_plain_width` が `shaped_width` (測る表と同じ数え方) で幅を出す。書体のファイルは `win_load_face` が放さずに持つ (`font_data`)。
- 字の書式は GenericTypographic の複製 (`GdipCloneStringFormat` は書式と出力先の 2 つの引数)。既定の書式は字を画素に合わせて送るので、同じ書体でも Mac・Web より 3% ほど広く描く。
- UnitPixel は 2。
- 行に分ける (最大 8 行)。行ごとに UTF-16 にして、同じ buffer に並べる。
- 入る幅を超えるなら小さくする。
- 同じ色の縁で太らせる (游ゴシックの Bold は W9 より細い)。縁取りはその太った形の外に出す。
- 字は `win_text_cache.kizu` が塗った結果を覚えて写す (下)。切り取り枠 (`set_clip`) のある字と、覚えるには大きすぎる字 (100 万画素を超える) だけは、今までどおり GDI+ でその場に塗る。
- 画像 (`overlay_image`) と画像の多角形 (`overlay_image_polygon`) は、`win_warp.kizu` の CPU 経路 (`win_image_cpu`・`win_image_polygon_cpu`) がキャッシュ済み premultiplied BGRA 画素 (通常画像の縮小時は `win_warp_mip` のミップ段、`view_image` / `photo_image` は `view_pixels` / `photo_pixels` を直接参照) から 16.16 固定小数点 bilinear / nearest で直接塗る (`set_part`・`set_flip`・`set_turn`・`color`・`alpha`・`set_clip`・`set_blend`・`win_layers` の下書きに対応)。連続する CPU 描画の間の不要な `GdipSaveGraphics` / `GdipRestoreGraphics` / `GdipFlush` は `WinCanvas.gdi_dirty` で省き、GDI+ へは CPU 経路を使えない時だけ落とす。

## engine/kizu/engine/win_text_cache.kizu

-  次の説明

```text
Windows の重ねる 2D の字を、塗った結果を覚えて写す (#164)。GDI+ は太らせる縁と縁取り (幅のある筆の DrawPath) を塗るのが
遅く、字が 1 つ 0.2〜0.3 ms 掛かる。字が毎コマ動いたり値が変わったりすると、垂直同期 (160 Hz なら 6.25 ms) に間に合わなかった。
覚えるのは 3 段: 文言の形 (GDI+ の path と外形・文の中の絵)、1 字ごとの塗った被覆、文言ごとの塗った被覆。
被覆は色と濃さを持たない 5 枚 (影の塗り・影の太らせ・縁取り・字の塗り・字の太らせ。0..255) で、写す時に部品の色と濃さで
今までと同じ順に重ねる (濃さが 1 未満でも、層ごとに重ねる今の絵のまま)。どれも部品の値だけで決まり、前のフレームに依らないので、
描き直さない・範囲だけ・全体のどれを通っても同じ絵になる (engine/tests/painted)。
```

- 文言の形 (`WinShapeSlot`): 埋めた後の文・大きさ・幅・揃え・折り返し・書体 (family・太さ・上の高さ・同梱の書体のファイル)・舞台の高さ・`text_epoch` (書体と画像を替えると進む) の hash (64 bit を 2 つ) で引く。`win_text_shape` の path (位置と回転を掛けない字の座標) と、その外形 (範囲 `PaintBox` を出すのに使う) を持つ。
- 文言の被覆: 形の hash に、太らせる幅・縁取りの幅・影のずれ・回転・拡大・置く位置の画素の端数を足した hash で引く。端数は、1 行で文の中の絵が無い文言 (`plain`) は端数のまま (下の 1 字ごとの合成で作るので安い)、ほかは 1/4 画素に揃える (動いても 16 通りで使い回す)。
- 1 行で絵の無い文言は、GDI+ で塗らずに 1 字ごとの被覆を並べて作る (`win_compose_mask`)。字の位置は文言の path の点から読む: 1 字の path (`WinGlyphSlot`。同じ書体と大きさで `GdipAddPathString`) の点の数だけ文言の path の点を進め、全部の点が同じずれで重なれば、そのずれがその字の位置 (字詰めも入る)。重ならない字 (合字など) があれば、文言をそのまま GDI+ で塗る。
- 1 字の被覆は、回転・拡大・太さ・縁取りと、置く位置の端数を 1/4 画素に揃えた値で引く (数字なら 10 字 × 16 通り)。並べる時は層ごとに `a + b - ab` で合わせる (1 つの path を塗った時と同じく、重なった所を 2 度重ねない)。影は同じ被覆を影のずれの位置に置く。端数を揃えるので、字の位置は今までより最大 1/8 画素ずれる。
- 表は 8 way の組 (`win_ways`) で、組の中の最も古い物を捨てる。組は hash を混ぜてから選ぶ (`win_way_start`。FNV の下の bit は偏り、少ない組に集まって捨て合った)。被覆は文言と 1 字で別の表に置く (毎コマ値が変わる文言が 1 字の被覆を追い出さないように)。それぞれ 64 MB を超えたら、全体で最も古い物から捨てる。
- 写す (`win_put_mask`): その前に GDI+ を `GdipFlush` して、canvas (加算の部品なら光の絵) のピクセルに、範囲 (`WinCanvas.area`。描き直す範囲か、加算の部品の範囲) の中だけ、層ごとに `色 × 濃さ × 被覆` を alpha を掛けた BGRA で重ねる。文の中の絵は写した後に GDI+ で描く。層ごとの式は `(色 × e + 下 × (255 − e) + 127) / 255` (e は濃さ × 被覆を同じく丸めた値) で、5 層を固定の順に開いて (`win_mask_layer`)、2 つの色を 1 つの 32 bit で同時に計算する (`(v + 127) / 255` と `(v + 128 + ((v + 128) >> 8)) >> 8` は 0..65025 の全部で同じ整数。#171 で字の重ねが 1 画素 6 ns から 4 ns ほどに)。
- 1 字ごとの被覆を文言の被覆に合わせる (`win_union`) のは、1 字につき 1 回のなぞりで縁取り・塗り・太らせの 3 層 (影は 2 層) を一緒に合わせる (層ごとに別々になぞっても、層どうしは別のバイトなので同じ値。#171 で 3 分の 1 ほどの時間に)。
- 測り方: `engine/tests/overlay_motion` (字 88 個が毎コマ動くか値が変わる場面) を Windows 機の 1280x720 の窓で 60 秒回し、1 秒ごとの fps と CPU を出す (`python3 engine/tests/overlay_motion/run.py`。窓はログオン中の画面にタスク スケジューラで出し、決めた秒で自分で閉じる)。`--scene cover` は全体を描き直す場面 (動かない部品 100 個の上に、濃さが毎コマ変わる全画面の矩形と動く線 60 本) を測る。`--scene layers` は、毎コマ動く線 60 本の上に動かない部品 100 個を置き、400 コマごとに新しい文言の字 30 個 (まだ描いたことのない漢字 4 字ずつ) が出る場面、`--scene prepare` は同じ場面で次の画面の字を 200 コマ前から `prepare_text` に渡す。`--scene changing` (#171) は、動かない部品 100 個の下に、濃さが毎コマ変わる全画面の矩形と縁の薄れる矩形 4 つ (左右は回した物) を置き、上に位置と濃さが毎コマ変わる角丸の札 20 個と、値・位置・大きさが毎コマ変わる縁取りした字 20 個を置く。
- 字を先に作る (`prepare_text(o, i)`。#169): 字が初めて出るコマは、1 字ごとの被覆を作るのに字 1 つ 0.18 ms ほど掛かる (縁取りの筆 0.1 ms・太らせる筆 0.05 ms・塗り 0.02 ms。新しい漢字 120 字で 21 ms)。GDI+ は中で 1 本の鍵を取るらしく、別のスレッドで塗っても速くならない (8 本で同じ時間)。そこで、ゲームが出す前の字を `prepare_text` で渡すと (描かない。alpha 0 と `blend` 2 にした部品なので、ほかの host と layout は描かない部品として飛ばす)、Windows の host が塗る前に 1 コマ 0.5 ms (`win_prepare_budget`) まで、その形と被覆を作っておく (`win_prepare_texts`。字 1 つごとに時間を見る)。位置・大きさ・縁取り・影・回転・拡大・書体を出す時と同じにすれば、出すコマでは作った被覆を引くだけになる。切り取り枠のある字は覚えないので作らない。渡さないゲームは今までと同じ。

## engine/kizu/engine/win_layers.kizu

-  次の説明

```text
Windows の重ねる 2D で、変わらない部品を GDI+ で毎コマ塗り直さず、部品ごとに覚えた絵を CPU で重ねる (#169)。
GDI+ の SourceOver (PARGB) は、何も無い所に塗った絵 S (alpha A) を使うと、どの部品の種類でも
「下の値 d → S + round(d × (255 − A) / 255)」になる (角丸の塗り・縁・線・回転した画像の bicubic と色の行列・グラデーションの
どれも、全部の d と A で GDI+ が塗った絵とバイトまで同じだった)。そこで部品の塗りを覚えて同じ式で重ねれば、絵は毎回塗るのと同じになる。
```

- 覚えるのは矩形・線・矢印・暗がり・画像・輪・多角形 (加算の部品、字、画像の多角形は覚えない。字は覚えた被覆を写す win_text_cache.kizu のまま)。1 つの部品に GDI+ の塗りが 2 つある種類 (矩形の塗りと縁、矢印の軸と頭、多角形の塗りと縁) は別々に覚えて順に重ねる (2 つを 1 枚にまとめると、丸めが 1 回減って絵が変わる)。塗る所は `WinCanvas.only` (-1 なら全部、0 か 1 ならその塗りだけ) で選ぶ。
- 引く鍵は部品の値 (`item_values` から引数の番号を除き、引数の中身を足した物) と canvas の大きさ・grid・text_cell の hash (64 bit を 2 つ)。番号では引かないので、下の部品の数が変わって番号がずれても使える。書体・画像・撮った絵・言語の表・大きさが変わった (範囲だけの描き直しができない) フレームでは全部を捨てる。
- 全体を描き直すコマで、前の全体の描き直しにも同じ部品があった時に覚える: canvas と同じ大きさの下書き (`WinLayers.scratch`) の部品の範囲 (`PaintBox`) に切り取り枠を掛けて消し、その塗りだけを描いて、0 でない画素を囲む枠と、行ごとの 0 でない並び (8 画素までの隙間はつなぐ) を持つ。範囲が部品の塗る所を覆うのは、範囲だけの描き直しと同じ前提。毎コマ変わる部品は覚えない。
- 重ねる (`win_layer_put`): GDI+ を `GdipFlush` してから、並びの画素ごとに、A が 255 なら S をそのまま、0 でなければ上の式。S の色が A を超えない (premultiplied として正しい) 部品は、2 つの色を 1 つの 32 bit で同時に計算する (同じ整数になる)。範囲だけの描き直しでも、範囲の中だけを重ねる。
- 回っていない一色の矩形の塗り (内側が `win_rect_least` 画素以上) は、覚える時に内側 (下の win_rects.kizu と同じ箱) が本当に 1 つの値かを下書きで確かめ、そうなら並びから内側を除き、重ねる時は内側をその 1 つの値で行ごとに重ねる (`win_put_inside`。画素ごとに覚えた絵を読まない。#171)。1 つでも違えば今までどおり全部を並びで重ねる。
- 置き場は 2048 の組 (8 way) で、組の中で最も前に見た物を捨てる。全部で 96 MB を超えたら、そのコマで使っていない物を古い順に捨て、それでも入らなければ覚えずに GDI+ で塗る。
- 確かめ方: `engine/tests/painted` が Windows で覚えた部品の絵を重ねる全体の描き直しを 3 つ以上通し (知らせの形 96・97)、毎回描いた絵とバイトまで同じかを見る。

## engine/kizu/engine/win_rects.kizu

-  次の説明

```text
Windows の重ねる 2D で、回っていない矩形 (角丸・縦の薄れを含む) の内側を CPU で塗り、縁だけを GDI+ で塗る (#171)。
全画面の幕や大きな札の濃さが毎コマ変わると、GDI+ の塗りは全画面 1 枚で 1.1〜1.4 ms 掛かる (塗る画素の数に比例する)。
内側の画素は覆う割合がいつも全部なので、GDI+ が塗る値は「何も無い所に塗った値 S」を win_layers.kizu の式で重ねた物と同じ。
```

- 使う矩形: 回っていない・切り取り枠が無い・加算でない・幅と高さが 0 より大きい・canvas に直に塗る (覚える下書きと光の絵ではない) 矩形で、内側が `win_rect_least` (16384) 画素以上の物。小さい矩形 (札 1 枚 7000 画素ほど) は、縁を GDI+ で塗る手間が内側の分と変わらないので、今までどおり GDI+ で塗る。`WinRects.on` が false なら使わない (`win_shots_gdiplus_rects`。検査が GDI+ だけの絵と比べるため)。
- 内側 (`win_rect_inside`): 舞台の座標の左右上下の縁 L・R・T・B と角の半径 r から、横の帯 `[ceil(L) + 1, floor(R) − 1) × [ceil(T + r) + 1, floor(B − r) − 1)` と縦の帯 `[ceil(L + r) + 1, floor(R − r) − 1) × [ceil(T) + 1, floor(B) − 1)` を、重ならない 3 つの箱 (横の帯と、縦の帯の上と下) にし、canvas と描き直す範囲 (`WinCanvas.area`) で切る。縁から 1 画素以上内なので、画素の中心の取り方と f32 の丸めに依らず、どの画素も全部覆われる。
- 塗り方 (`win_rect_fill_inside`): GDI+ に内側の箱を切り取り枠から除いて (`GdipSetClipRect` の Exclude) 塗りを描かせ、`GdipFlush` してから内側を CPU で重ねる。縁取りはその後で今までどおり GDI+ が描く (塗りの後に重ねる順は同じ)。GDI+ が除いた箱の外に描く値は、除かない時と同じ (整数の箱の切り取り枠は画素を落とすだけ)。
- 内側の値 S: 一色なら、下書きの 1 画素に同じ塗りを描かせて読む (`win_rect_solid`。ARGB ごとに 64 の表で覚える)。縦の薄れなら、内側の 1 列 (縦の帯の中) に同じ塗りを描かせ、行ごとの値を読む (`win_rect_column`。回っていない縦のグラデーションの色は行だけで決まる)。
- 重ねる (`win_over_row`): 1 行の並びに同じ S を、A が 255 なら写し、ほかは `S + round(d × (255 − A) / 255)` を 2 つの色ずつ 32 bit で。
- 被覆と色の式 (調べた事実。今は使っていない): GDI+ の塗りの被覆は 32 段 (k = 0..32) で、白で塗ると `(255k + 16) >> 5`。色 (r, g, b, A) の塗りの値は、先に `P = (c × A + 127) / 255` (alpha は A) にしてから各成分を `(P × k + 16) >> 5` にした物 (角丸の塗りと縁取りで、全部の A と 6 色の 8201 万の組が一致)。覚えた被覆から別の濃さの値を作るなら、この式が使える。
- 確かめ方: `engine/tests/painted` は Windows で、毎回描く側を GDI+ だけで塗り (`win_shots_gdiplus_rects`)、続けて描く側 (内側を CPU で塗る) とバイトまで同じかを見る (大きな角丸・縦の薄れ・画面からはみ出す矩形と、全画面の幕。内側を CPU で塗った回数が 20 以上)。

## engine/kizu/engine/win_window.kizu

-  次の説明

```text
ウィンドウと入力 (Win32)。ウィンドウのメッセージは自分で取り出し (PeekMessageW)、ウィンドウの中に 16:9 の舞台を置く。入力は engine の event
(engine/kizu/engine/input.kizu) にして溜め、host がフレームの前に App へ渡す。ウィンドウの手続きは DefWindowProcW をそのまま
使う (kizu の関数を C から呼ばせない)。入力はウィンドウの手続きへ届く前にキューから読み、閉じたかは IsWindow で見る。
舞台の幅・Events・記号のキーの判定は Mac の host (mac_window.kizu) と同じものを使う。
```

- `Wide`: UTF-8 の文を Windows の UTF-16 (終わりに 0) にする。長すぎる分は切る。
- `win_address_u16`: 配列の番地 (C に読ませる・書かせるため)。
- `win_mut_address_u16`: C が書く配列の番地 (書ける view から取る。読むだけの view の番地に書かせると、書いた値が見えないことがある)。
- ウィンドウの中身の大きさ (ピクセル)。
- 舞台の位置と大きさ (ピクセル、左上から)。
- 画面の拡大率に合わせて、ぼやけずに描く (Windows 10 1703 から)。DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 は -4。
- IDC_ARROW は 32512。
- 最初に見せるまでの地は黒 (BLACK_BRUSH は 4)。
- CS_HREDRAW | CS_VREDRAW。
- 中身は 1280x720 に画面の拡大率を掛けた大きさ (Mac の point と同じ見た目の大きさ)。作業領域の 9 割に収まらなければ 16:9 のまま縮める。WS_OVERLAPPEDWINDOW。
- SPI_GETWORKAREA は 48。
- IME を外す (日本語の入力に切り替わっていてもキーがそのまま届く)。
- SW_SHOW は 5。
- `win_app_icon`: 実行ファイルに埋め込まれた PE アイコンリソース (`MAKEINTRESOURCEW(1)`) を `LoadImageW` (`IMAGE_ICON`, `LR_SHARED | LR_DEFAULTSIZE`) で大 (`SM_CXICON`/`SM_CYICON`)・小 (`SM_CXSMICON`/`SM_CYSMICON`) それぞれ読み、`WNDCLASSEXW` (`icon`・`small_icon`) と `WM_SETICON` (`ICON_BIG`・`ICON_SMALL`) に設定する。リソースが無ければ 0 のまま既定アイコンになる。
- `win_hidden`: ウィンドウの中身の大きさと、舞台の置き場所を測り直す。 ウィンドウがしまわれている (最小化) か。描かずに少し待つ。
- `win_alive`: ウィンドウが開いているか (閉じるボタンや Alt+F4 でウィンドウが壊れたら終わる)。
- `win_pump`: 溜まったメッセージを全部取り出し、入力は engine の event にして events に足す。メッセージは全部ウィンドウの手続きへ回す (Alt+F4 やウィンドウの移動は DefWindowProcW が扱う)。
- PM_REMOVE は 1。
- WM_KEYDOWN
- WM_MOUSEMOVE と WM_LBUTTONDOWN。
- lParam の下の 16 bit が x、次の 16 bit が y (符号つき)。
- 押しっぱなしの繰り返し (lParam の bit 30) は App に渡さない。
- VK_SHIFT は 16、VK_CONTROL は 17、VK_MENU (Alt) は 18、VK_LWIN・VK_RWIN は 91・92。
- `win_key_of`: キーの番号 (engine の key_*)。文字と数字は仮想キーから、記号は Shift も込みで打った文字から (キー配列によらない)。Ctrl を押していると ToUnicode が制御文字を返すので、Ctrl を外した状態で引く。Alt と一緒の時は外さない (AltGr は Ctrl+Alt で、外すと AltGr の記号が引けない)。検査は `engine/tests/keys` (`--windows` で Windows 機も)。
- VK_LEFT・VK_UP・VK_RIGHT・VK_DOWN は engine の番号と同じ 37..40。
- `win_japanese`: プレイヤーの言語が日本語か (表示の言語の主言語が LANG_JAPANESE 0x11)。
- `win_bundled`: エクスプローラーから開かれたか (引数が無く、この exe のためだけに作られたコンソールにつながっている)。ターミナルから 動かす headless と分ける。開かれた時は、出てしまったコンソールのウィンドウを外す。
- `win_now`: 今の時刻 (秒)。

## main.kizu

-  次の説明

```text
kega: ゲームを作る・配信する・確かめるコマンド。リポジトリのルートで動かす (ルートの ./kega がこれを作って呼ぶ)。
ゲームは games/ の下の名前か、kega の外に置いたゲームのフォルダで指す (ルートの ./kega が、/ を含むか . と .. の引数を、ルートへ移る前に絶対の場所にする)。
ゲームごとの違い (Luau に届かせる関数・テストの一覧・配信のポート) は <ゲームのフォルダ>/kega.json に書く。
外のコマンド (kizu・node・python3・rojo・luau) は sh -c で呼ぶ。std::process の spawn は引数が 8 個までで、
出力の向け先と作業 dir を選べないため。
```

- `kizu_version`: kega が使う kizu のバージョン (release のバージョンに固定する。上げる時は README のバージョンと一緒に)。
- `Game`: ゲーム
- `Game`: 1 本のゲームの場所と設定。package は dir の名前の - を _ にしたもの (kizu の package 名に - は使えない)。
- `Game`: given はコマンドに渡された指し方 (名前かフォルダ) で、ツール (tools/*.py) にはこれを渡す。name はフォルダの名前で、build/ の下に作る物の名前になる。
- `is_folder`: 指し方がフォルダか (/ を含む)。
- `name_start`: 指し方の中で、ゲームの名前 (最後の / の後ろ) が始まる位置。
- `append_game_dir`: ゲームのフォルダ: 名前なら games/<名前>、フォルダならそのまま。
- `has_game`: <ゲームのフォルダ>/kega.json があるか。無ければそう言う。
- `Shell`: sh -c で外のコマンドを呼ぶ
- 1 語を足す (' で囲む。中の ' は '\'' にする)。
- 語を 2 つ以上つないで 1 語にする (例: games/ + 名前 + /web)。
- sh の書き方のまま足す (&& や > など)。
- 何を動かすかを出してから動かす。成功 (終了コード 0) なら true。
- `kizu`: kizu の場所 (KIZU が無ければ PATH の kizu)。
- `check`: コマンド
- `build_native_when`: stale なら、headless が無いか、ゲームの src か engine の .kizu がそれより新しい時だけ作る。
- `build_web`: Web 版: wasm を web/dist に `--opt` で作り、Web の host (engine/web) を web/engine に写す。
- `shrink_wasm`: web/dist/app.wasm に binaryen の `wasm-opt -Oz` を掛ける。wasm-opt は `WASM_OPT`、kugi.toml の `binaryen`、PATH の順に探し、無ければ飛ばして `--opt` だけにする。kizu の wasm は target_features を持たないので、kizu が出す feature (bulk memory・sign-ext・mutable globals・nontrapping float-to-int・simd・multivalue) を明示し、それ以外は wasm-opt にも使わせない。export・import の名前は変えない。test と verify も同じ wasm を使うので、native と同じ結果かは `kega test` が比べる。
- `build_luau`: Luau (Roblox 用): kizu ir を build/luau/<ゲーム>.luau に変換する。Roblox の host が呼ぶ関数 (host_root) と kega.json の luau_roots (テストが呼ぶ関数など。<module>::<関数>) から届く関数だけ。
- Roblox の host (engine/roblox/src/Host.luau) がどのゲームでも呼ぶ関数。
- `build_roblox`: Roblox の place (build/<ゲーム>.rbxlx)。Roblox Studio で開いて Play する。
- `build_win`: Windows 版: build/<ゲーム>-win に <ゲーム>.exe を置き、web/audio・web/fonts・web/images・web/texts と build/<ゲーム>-meshes を `tools/pack.py` で隣の `<ゲーム>.pak` にまとめる。web/licenses だけは隣に写す (プレイヤーが読めるように)。`web/icon.ico` (または `web/icon.png` から生成した `.ico`) がある時だけ、`tools/icon.py` が `x86_64-w64-mingw32-windres` で COFF リソース (`LANGUAGE 0, 0`・ID `1`) を作る。Kizu は Windows 向けの最終リンクで lld-link を直接呼ぶので、一時 sysroot に lld-link のラッパーを置き、そこからリソースをリンクする。アイコンの内容を sysroot のパスに含めて Kizu のキャッシュを分ける。埋め込み後は `check-pe` で `RT_GROUP_ICON` #1 を確かめ、`pack.py` を流す。Mac・Linux から作るには llvm-mingw が要る (LLVM_MINGW=<llvm-mingw の dir>。無ければ build/toolchain/llvm-mingw-* か PATH の x86_64-w64-mingw32-ld)。
- `build_mac`: Mac 版: build/<ゲーム>.app を作る。中身は native の binary (.app から起動されるとウィンドウを開く。ゲームの main と desktop binding) と Info.plist、`web/icon.icns` (または `web/icon.png` から `tools/icon.py` で生成した `.icns`) がある時だけの `Contents/Resources/icon.icns` と `CFBundleIconFile` で、ad-hoc の署名をする (kizu が binary の隣に書く build の記録は、署名の邪魔なので消す)。macOS 13 から動く。名前は kega.json の title、バージョンは kizu.toml の version。
- `test`: kega.json の tests を順に回す。どのテストにも <headless> <wasm の dir> <Luau の dir> を渡す。 .mjs は node で、.luau は build/luau で luau -O2 で回す。tests/luau_<名前>.luau は build/luau/<名前>.luau に写しておく (driver など。Luau に変換したゲームと engine/roblox の Text・Pool の隣に置く)。 kega.json の targets (省略できる。has_roblox・targets_known) に roblox が無ければ Luau を作らず、.luau を飛ばし、Luau の dir は `-` にする。知らないターゲットの名前は落とす。
- `verify`: Roblox の host (ゲームの roblox/src と engine/roblox/src) を luau-lsp で検査する。問題が 1 つでもあれば失敗する。 engine/roblox の Studio 無しで確かめられる所 (保存の Save.luau) も luau CLI で回す。 変更の後に流す検査。どれかが落ちても残りも流し、落ちた所をまとめて見せる。
- `new_game`: 新しいゲーム
- `new_game`: games/hello を games/<name> に写して旧 src/game/world.kizu を外し、engine/template の 2 層分離テンプレート (`src/core/state.kizu`・`src/game/`・`tests/core/main.kizu`) を重ねて名前を置き換える (rename)。作った物 (web/dist と web/engine) は写さない。
- `Names`: 置き換える名前: kebab (dir・保存・ファイルの名前)、package (kizu の package。- を _ に)、pascal (Roblox のモジュール)。
- `rename`: hello:: → <package>::、Hello → <Pascal> (Roblox のモジュールの名前。後ろに空白や英字が続く Hello は文言なので残す)、 hello → <kebab> (kizu.toml では <package>)。
- `word_goes_on`: at の文字が空白か英字か (文言の続き)。

## `engine/kizu/engine/water.kizu` (解析水面)

- `Water` / `WaterRipples` / `WaterSample`: 格子流体 PDE や追加レンダーターゲットを使わず、単一パスで物理ベースのリアルな水面を描く解析モデル。`Scene` の固定配列 (`wt[96]`・`wr[128]`・`wo[64]`、計約 1.2 KB) に詰めて送り、使わないゲームの `scene_fingerprint` や wasm stack 予算を変えない。
- 波合成: 非調和な 6 波長 (`9.2, 5.7, 3.55, 2.2, 1.38, 0.86` m × `wave_length`) のトロコイド/Gerstner 波を分散関係 $\omega = \sqrt{g k}$ と浅瀬減衰付きで重ね合わせ、頂点変位と解析接線/法線・波峰 Jacobian を求める。さらにフラグメントで画面ピクセル幅 (`fwidth`/`dfdx`) に応じて減衰する 2 オクターブの微細さざ波法線を合成する。
- O(1) インタラクティブ波紋: `WaterRipples` は固定 16 枠のリングバッファ (`head = (slot + 1) % 16`)。各波紋は伝播波面 $R = v \tau$ まわりの分散ガウス包絡 $\sigma = 0.28 + 0.14 R$ と解析動径勾配を持ち、着水直後の白泡・表面法線リング・水底コースティクス屈折に効く。
- 単一パス光学: 水深場 (`depth` + `bed_slope_x/z` + `shore_width` + `add_water_obstacle`) から Snell 屈折の水底座標と光路長を求め、手続き的砂紋と 2 層色分散 Voronoi コースティクス、Beer-Lambert RGB 吸収 ($\sigma = (0.54, 0.175, 0.072) \times 2.6 / \text{clarity}$)、波峰 SSS、Schlick フレネル ($F_0 = 0.02$) による `sky_color` 鏡面反射、ブルーム破綻を防ぐソフトクランプ付き 2 層 GGX 太陽煌めき、岸辺・障害物・波峰の白泡を Web (Three.js/GLSL)・Mac (Metal)・Windows (Direct3D 11) で同一の式で計算する (Metal/D3D11 は 96×96 格子を `vertex_id` から直接生成し頂点バッファ消費 0、uniform は 896 B)。

## optics.kizu / motes.kizu / resonance.kizu (ミニチュア光学・解析ボリューム光・決定論風場微粒子・音響位相共鳴)

- `optics.kizu`: 特撮ミニチュア光学 (`Optics`・`LightShaft`・`add_contact`・`add_shaft`・`set_shape_coat`・`set_mesh_coat`)。
  - `set_optics`: チルトシフト被写界深度 (画面帯と深度の両方を合成する 16 タップ Vogel スパイラルボケ。2D overlay より前に掛けるので UI は滲まない)、接地コンタクトシャドウ (`contact_strength`・`contact_floor`・最大 32 個の楕円接地 AO `add_contact`)、画面空間の解析薄明光線 (`rays_strength`・`rays_decay`・`rays_density`・`rays_color`、12 タップの放射散乱 + 太陽ハロー)。どれも未指定時は `optics_post_active` が false になり既存の描画パスと画素を変えない。
  - `add_shockwave` / `set_shockwave_style` / `set_shockwave_tint` / `set_shockwave_depth`: スクリーン空間屈折による空間歪み衝撃波 (`max_shockwaves()` = 8 個、`draw_opt` の `kind == 9`・stride 12 で既存の WASM ABI を増やさず転送)。3D 座標と半径・帯幅をカメラ投影して `optics_fragment` (`OpticsPass` / Metal / HLSL 同一の `shockwave_wave`) で評価する。3 オクターブの継ぎ目なし角度乱流 (`roughness`・`phase`) で真円を崩し、非対称な圧縮波峰＋後流さざ波と接線揺らぎ、RGB 3 色収差 (`chroma`)、任意の色付きコースティクス縁 (`glow`)、R/G/B 3 タップの深度ガード (`depth_mask`) により手前物体の滲みを防ぐ。検査は `engine/tests/shockwave/run.py` (`engine/rules/shockwave-test.json`)。
  - `add_shaft`: レイマーチングを使わない円柱ビルボード型の空間光筋 (木漏れ日・薄明光線、最大 24 本)。視線とのかすめ角減衰、放射・軸方向プロファイル、時間位相の縞模様、音響共鳴の呼吸を掛ける。
  - `set_shape_coat`・`set_mesh_coat` および `pbr.kizu` の `clearcoat`・`clearcoat_roughness`・`subsurface`・`subsurface_color` (`pbr_lacquer`・`pbr_wood_miniature`): 二重ローブの塗膜クリアコート鏡面反射と、逆光透過・ラップ拡散・暖色リムによるサブサーフェス温かみを PBR スロット (16 float stride の空き枠 13・14 へパックして既存の `emit_look` 長さを維持) およびインスタンス単位で与える。
- `motes.kizu`: 決定論的カール／サイン合成 3D ベクトル風場パーティクル (`Motes`・`motes_dust`・`motes_fireflies`・`motes_embers`・`motes_petals`・`add_motes`・`mote_one`)。各粒の座標・速度筋・点滅は `puff_unit` と同じ 32-bit 整数ハッシュと閉形式三角関数のみで決まり、native と Wasm/JS でビット単位に一致する。描画は既存の `PuffFrame` (24 グループへ拡張) のビルボード経路を再利用するため追加のドローコールを増やさない。
- `resonance.kizu`: フレーム決定論的な音響・位相共鳴 (`Resonance`・`resonance_clock`・`resonance_auto`・`set_resonance`・`set_shape_resonance`・`set_mesh_resonance`)。ゲーム内時刻・BPM・拍位相・低中高域エネルギー (`bass`/`mid`/`high`)・風ベクトルを GPU uniform へ渡し、草木や布の頂点風揺れ (`sway_offset`)、発光脈動、点光源・光筋の呼吸、風場微粒子の揺らぎを一貫して同期させる。
- 検査: `engine/tests/optics/run.py` (`engine/rules/optics-test.json`) が native と Wasm の指紋・微粒子サンプルのビット一致、再実行決定論、ON/OFF 差分、時間経過アニメーション差分、Mac (Metal) と Web (Chrome・WebKit) の絵の一致を確かめる。


### 距離でピントを合わせる

Mac の Metal、Windows の Direct3D 11、Web の WebGL で使える。2D の文字やボタンを重ねる前に 3D の舞台だけにかかる。Roblox では描画に使わない。

カメラの位置、向き、画角を決めた後、毎フレーム設定する。たとえば注視点に合わせる場合は次のように書く。

```kizu
let view = engine::view_of(frame.scene, 1778.0);
let target = engine::project_target(view, frame.scene);
var lens = engine::film_lens(target.depth);
lens.grain_seed = tick;
engine::set_film_lens(var frame.scene, lens);
```

画面の端を走るキャラクターに合わせるなら `engine::project(view, x, y, z).depth` を渡す。二人の間でピントを送るときは、二つの深度を補間する。奥行きは視線方向の距離で、単位は m。

| FilmLens の項目 | 効き方 |
| --- | --- |
| `focus_depth` | 合焦する深度。0〜1500 m。0 なら距離によるぼけを切る |
| `aperture` | ぼけの強さ。0〜24。舞台の高さが 720 px のとき、深度 z での半径は `min(24, aperture * abs(1 - focus_depth / z))` px |
| `streak` と `streak_threshold` | 明るい部分から左右に伸びる光の強さ（0〜2）と輝度のしきい値（0〜0.999） |
| `chroma` | 画面の隅での赤と青のずれ。高さ 720 px 換算で各 0〜6 px |
| `grain` と `grain_seed` | 粒状感の強さ（0〜1）と整数の種。種は 4096 周期で、固定すると静止し、フレーム番号を渡すと毎コマ変わる |

`film_lens(depth)` は全項目を使うプリセット。`default_film_lens()` から始めると、使いたい効果だけを指定できる。距離によるぼけが有効な間は `set_optics` のチルトシフトを休み、光芒や接地影は残る。

### カメラの移動で流す

`engine::set_camera_blur(var frame.scene, previous, 0.5)` で前回の `View` を渡す。最後の引数は露光する時間の割合（0〜1）。最初のフレームとカット直後は呼ばず、次のために今回の `view_of` の結果を作品側で保存する。`clear_frame` でレンズとブラーはどちらも解除される。

各画素の深度から前の視点へ再投影するので、カメラの移動、回転、画角の変化が反映される。物体が単独で動くときの速度は含まない。深度を書かない半透明の物体は、その奥の面の深度で処理される。

`draw_opt` の kind 10 で 20 個の整数を送り、既存の光学パスで合成する。ぼけとブラーは 24 サンプルを共有し、手前の別の面が背景に混じるのを抑える。横に伸びる光、色収差、粒状感だけなら深度は要求しない。レンズを省略したときのシーン指紋は従来と同じ。

`kugi exec -- python3 engine/tests/optics/run.py --png-dir build/optics` で、4 m と 10 m に置いた縞のピント、光の方向、色ずれ、種による再現、カメラの再投影とリセットを検査できる。Metal・HLSL・GLSL の計算式の比較は `engine/tests/optics/parity.py` にある。


## verify の成功記録

`tools/verify_cache.py` は SHA-256 が一致した PASS と標準出力だけを
`build/.verify-cache` に保存する。`./kega verify <game> --full` または
`KEGA_VERIFY_FULL=1` は読み取りを無効にし、失敗した記録は消す。
実行の前後で入力が変わった結果は保存しない。破損した JSON は未検証として扱う。
`verify --web` はブラウザを含むエンジンルールとゲームのブラウザ検査を毎回実行する。
普段用と `--web` の成功記録はファイルと鍵を分ける。
`runtime()` はツール挙動に影響する環境変数（`PATH`・`KIZU*`・`KEGA_*` のうち制御用以外の変数・`WASM_OPT`・`CHROME` 等）だけを鍵に含め、セッション固有の環境変数の違いでキャッシュが失われないようにする。

エンジン自己ルールは kega 本体と kega の worktree ではゲーム側ルールと並走で実行し、全 PASS を
まとめて記録する。engine・tools・同梱ゲームの fixture・docs・ツールの固定情報・
実行環境を含め、未追跡ファイルも内容で読む。kega-pin・leak-check・
engine-files-tracked は毎回実行する。外部ゲームで submodule の kega に未 commit 変更が無い時は
`kega-pin` が `origin/main` の検証済み版を保証するため、エンジン自己ルールをスキップする
(`--full` または `KEGA_VERIFY_ENGINE=1` で強制実行)。

ゲームの記録はパッケージ名と場所のハッシュで分け、段ごとに入力を絞る。
spec は states.json と machines.json、検査実装と実行環境を入力にする。
ロジック段 (states・replays・balance・trace-mbt・code) は headless とソース・設定を入力にし、
tests・rules・docs やメディア素材 (audio・images・models) の変更では無効化しない。
アセット段 (assets・layout・text) はメディア素材を含め、budgets は headless・web/dist・wat・設定、
test は tests・web/dist・Luau 出力を含める。`generated` ルールも `inputs` を宣言すれば
入力と出力の内容でキャッシュでき、全ヒット時はビルド待ちバリアを通らない。
`targets` に `roblox` が無いゲームでも、通常 `verify` ではキャッシュ付き `build-ir` を並列実行して
`game-no-alloc-ir` に渡す。

`./kega verify --fast <game>` (`verify-fast`・`KEGA_VERIFY_FAST=1`) は反復開発用モードで、
`wasm-opt -Oz` と巨大 WAT 出力・IR 生成・重い全数検査を省き、
`build-native`・`build-web-fast` (`kizu --emit esm --opt` のみ)・高速ルール・`test`・`replays`・`assets` を実行する。
`web-wasm` の manifest は fast と通常を区別し、次の通常 `verify` や `build web` では確実に `wasm-opt -Oz` を掛け直す。
検証の合否キャッシュは決定的な入力の再利用であり、外部サービスや
実機の状態を改めて調べる時は --full を使う。


## メッシュの予算とインスタンス描画

フレームを用意した直後に `set_mesh_budget(var frame.scene, 2048)` を呼び、戻り値が true かを確かめる。予算は 1〜4096。メッシュを足した後と、超過を数えた後は変更できない。`clear_frame` は予算を持ち越し、`reset_frame` と `new_frame` は既定の 512 枠に戻す。`mesh_budget(frame.scene)` で設定値、`mesh_capacity()` で物理上限を読める。`max_meshes()` は既定値を返す。超過した `add_mesh` ごとに `meshes_lost` が 1 増え、後続の材質や形状の指定は直前に受理されたメッシュへ掛からない。

`Scene` は各配置を既存と同じ 18 個の 32-bit 値で持つ。全ターゲットで値としてコピーでき、フレーム中に領域を確保しない。4096 枠の固定領域は従来より 252 KiB 大きく、既定値で使うゲームにもこの費用が掛かる。WAT で測った hello と tilt の最大 shadow stack は変更前後とも 4356 KiB。hello の `app_new` は 2695 から 3451 KiB、tilt の `app_new` は 2244 から 3000 KiB に増える。ゲームごとの verify で `wasm_stack_kb` を測る。配置の登録順と指紋の計算は同じ。Roblox ではメッシュを描かない。

Mac と Windows は同じ `mesh_id` の不透明配置を非隣接でも集め (Mac は hash で。mac_meshes.kizu。Windows は連結リスト)、複数部品のメッシュも含めて最大 64 配置ずつインスタンス描画する。カラーパスでは発光・鏡面反射・フレネル・ミラー反転が一致する配置をまとめ (光らない配置は掛ける色が違っていてもよい。色は行列と一緒に配置ごとに渡す)、頂点・インデックス・モーフのバインドをメッシュ ID ごとに 1 回にし、細部・高度 PBR を持たない不透明サブパートを 1 回のインスタンス描画で出す (影パスと動きなしの深度パスでは特殊効果の無い配置をメッシュ ID ごとにまとめて送る)。Web は並びが離れていても、同じ番号の不透明な部分を `look.js` の `makeCrowds` がまとめて描く (下)。透過、カット面、メルト、モーフ、個別の塗膜や揺れは個別に描き、カスタム表面材質は色の付くカラーパスだけ個別に描き、透過ソートは 8192 項目まで扱う。光の殻は別のパスで引き続き描く。さらに Mac と Windows はメッシュ読込時に頂点から保守的な外接球 (`bound_cx/cy/cz/r`) を計算し、主カメラと 2 つ目のカメラ (`add_view`) のカラー・深度パスでフラスタムカリングを行う (影パスではカメラでなく明かりの範囲で外すので、カメラ外の遮蔽物も影を落とす。Mac はスポットの円錐でも外す)。

Web の `makeCrowds` (crowd は同じ形のまとまり) は、1 つずつ描いた時と画素まで同じ絵にするために、three.js の計算と順番を次のように置き換える。

- 行列: 写しごとの「見る行列 × 置き方」・置き方・法線の行列を、three.js と同じ式と順で CPU の倍精度で計算してから 32 bit に丸め、1024 幅の RGBA32F の画像 1 枚に詰めて 1 コマに 1 回だけ送る。頂点シェーダーは `modelMatrix`・`modelViewMatrix`・`normalMatrix` をその値に置き換えるだけで、面の色のシェーダーは元のまま。画像のどこから読むかは、three.js がどのみち送る `modelMatrix` の 1 列目の 2・3 番目に入れる (4 列目は並べ替えに使う中心)。
- 色: 色・光り方・鏡面反射・フレネルの組ごとに 1 回描き、値は uniform で渡す。写しごとの値を頂点から渡すと、GPU のコンパイラが掛け算の順を変えて画面の色が 1 段変わる画素が出た (Compatibility の Look の野原)。
- 順番: three.js は不透明の物を材質の番号・手前から・物の番号の順に描き、同じ奥行きの面は後の物が勝つ。まとめると順番が変わるので、触れ合う物の間だけ、まとめなかった時の順を守る。
  - 部品は、まとめなかった時に持つはずの番号を `userData.turn` (材質) と `userData.birth` (物) に持ち、`byTurn` (不透明)・`byFar` (透ける物) がこれで並べる。色を替えた写しは自分の材質を持つので、初めて替えた時に番号を取り、色を戻しても持ち続ける。
  - 色を替えた写しは `makeLine` が番号の順に並べ、触れる物が後ろにいない同じ色の組に入れる。いれば新しい組にする。触れるかは外側の箱で見て、箱は奥行きの丸めの分だけ広げる (`slacken`)。箱は xz の升目で引くので、数が増えても近い物としか比べない。
  - 色を替えていない写しは元の材質 1 つを一緒に使うので、手前から並べて 1 回で描く (`sortBare`)。1 つの材質を何部品かで使う模型・鏡の向きの違う写し・まとめない写しが交ざる時は、部品と写しを奥行きの順に並べてから組にする (`untangle`)。
  - 触れるかを測れない物 (骨のある模型・頂点を動かす材質など) は、そこで組を切る壁にする。
- 動きを読む画面効果: 動きの絵は 1 つの材質で全部を描くので、組ごとに本描きと同じ順で描く (`trace`)。切り抜きの葉のある模型は、その間だけ crowd で描かない (葉の動きは前の経路が別に描く)。
- 写しは、塗膜・揺れ・切断・面の材質・鏡面反射の付き方ごとに分けて使い回す (`dressOf`)。付けると材質のシェーダーが変わり、外しても戻らないので、混ぜると前のコマの使い方で絵が変わる。
- 外す: 写しごとの外接球を、主カメラと、影を落とす明かりごとの範囲で見る。配置が 1 つで部品が多い模型は部品ごとにも見る。
- 影: 明かりごとの行列も同じ画像に詰める (16 台まで)。点のライトが影を落とす時は 6 面の描画に合わないので、crowd をやめて前の経路で描く。
- 使わない物: 切る・溶ける・モーフ・揺れ・塗膜・ゲームの材質・前の姿勢のある配置と、骨のある模型は、前の経路で 1 つずつ描く。透ける部分と画像が 8 枚以上の部分は、その部分だけを写し (`loose`) で描き、同じ模型の残りの部分は crowd で描く。光る形 (`MeshBasicMaterial`) は、共鳴を使う間は前の経路で描く: uniform の行列の積を GPU のコンパイラがまとめ、奥行きの丸めが変わる。
- 形 (`add_shape`) も、不透明で塗膜も揺れも無い物は材質・粗さ・形ごとに同じ crowd で描く (`shapeCrowd`。256 種まで。超えたら前の経路)。
- `InstancedMesh` で描く物 (並べた箱など) の影は、専用の深度の材質 (`boxCaster`・`batchCaster`) で描く。three.js の共有の材質だと、インスタンスのある物と無い物が混ざるたびにシェーダーを引き直す。光っていないスポットの影の地図も描き直さない。

まとめない版と画素まで同じかは `engine/tests/draw_order` が見る。0.25 m の格子に面がぴったり重なるように物を置いた乱数の場面 (形・部品の入れ子・鏡の向き・透ける部品・葉・モーフ・動く頂点・共鳴・動きの絵など 20 種) を、配る `look.js` と `crowding` を切った版で描いて比べる。違ってよいのは 1 コマに 8 画素・16/255 まで: 影の地図は順番を守らずに描くので、面がぴったり重なった所の奥行きが 1 目盛り (6e-8) 変わり、影の境の 1 画素が数段変わることがまれにある (順番を誤ると数百から数万画素が変わる)。

`engine/tests/mesh_instances/run.py` は 2048 配置の場面で、同じ形を 2 つの ID に交互に振り分けた描画とショットを比較する。既定枠と最大枠での超過、指紋の native/Wasm 一致、WebGL2 の indexed instanced draw を検査する。`--windows` を渡すと Windows 機の WARP ショットも比較する。Windows の検査専用 exe はスタック予約を 32 MiB にして、予算検査と手続き型メッシュの生成・撮影を同じプロセスで実行する。複数部品の非隣接インスタンス描画・フラスタムカリング時のカメラ外影キャスター保持・2 つ目のカメラのプール再利用・Windows 2D 画像 / 画像多角形 CPU 経路の速度と一致は `engine/tests/render_opt_bench/run.py` で確かめる。

### 描画の速さを測る

`engine/tests/render_mixed` は、読み込んだ模型・頂点を書き換えるメッシュ・モーフ・形・粒・明かりと影・HUD を混ぜた 7 つの場面 (`mixed`・`fleet` 大量の配置・`dynamic` 頂点とモーフ・`hud`・`effects`・`textured` 画像つきの材質・`labels` 拡大縮小する字と折り返す字) を Mac と Web で描く。引数なしで回すと 1 コマの描画の回数・API の呼び出し・転送量が上限以内か、1 コマの道に構造体を丸ごと写す関数が無いか (下) を確かめる (`render-mixed-test` ルール。時間は機械と混み具合で変わるので、検査にはしない)。

`run.py --time --base <commit>` は、その commit の engine でも同じ場面を build し、全部の画像がバイトまで同じかを確かめてから、交互に測って CPU・GPU・コマの時間の p50・p95・max と、描画・呼び出し・転送・メモリの確保を並べる。Mac の CPU は `draw_scene_full` が返るまで、GPU は 1 コマずつ待った時の `GPUEndTime - GPUStartTime`、コマは待たずに流した時の間隔。Web の CPU は 1 コマの JS と wasm、コマは描き終わるのを `readPixels` で待つまで。確保は、Mac は `malloc` の回数、Web は JS のヒープの増えたバイト。`--out <dir>` で JSON に残す。

M4 Max で測った値 (1280×720、p50 ms、前 → 後。前は 5c18f7d):

| 場面 | Mac CPU | Mac GPU | Mac コマ | Web CPU | Web コマ | Web の描画 | Web の確保 KB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mixed | 8.86 → 0.86 | 6.73 → 2.50 | 9.00 → 2.33 | 18.0 → 2.7 | 24.5 → 7.4 | 18372 → 492 | 5915 → 968 |
| fleet | 7.87 → 0.29 | 4.92 → 2.00 | 8.02 → 1.84 | 21.4 → 1.1 | 28.4 → 4.5 | 24503 → 122 | 4165 → 374 |
| dynamic | 1.59 → 0.18 | 2.25 → 0.93 | 2.19 → 0.89 | 2.3 → 0.9 | 5.7 → 3.1 | 425 → 289 | 2335 → 185 |
| hud | 1.56 → 0.39 | 0.51 → 0.50 | 1.53 → 0.49 | 1.4 → 0.7 | 3.3 → 2.2 | 23 → 21 | 257 → 211 |
| effects | 0.21 → 0.21 | 0.76 → 0.75 | 0.73 → 0.73 | 2.9 → 1.0 | 5.2 → 2.9 | 1890 → 231 | 870 → 422 |
| textured | 1.76 → 0.14 | 4.12 → 1.85 | 4.54 → 1.90 | 12.6 → 0.6 | 18.7 → 3.7 | 11543 → 59 | 2433 → 161 |
| labels | 1.90 → 0.16 | 0.51 → 0.50 | 1.88 → 0.49 | 1.5 → 0.8 | 3.5 → 2.3 | 23 → 21 | 812 → 765 |

### 構造体を丸ごと写す書き方

kizu (v0.46.0) は次の書き方で、値を 1 つ読むだけでも構造体を丸ごと写す。借りているように見えるので、時間を測るか機械語を見るまで気付きにくい。

| 書き方 | 写る物 |
| --- | --- |
| `unsafe p.*.field` (読む・書く) | `p` が指す構造体の全部 |
| `with rows[0] \|v\|` | `rows[0]` の全部 (v0.47.2 の `\|var v\|` は元の要素を借りる) |
| `f(rows[0].field)` | その field の全部 (大きな配列や struct の時) |

写さずに読み書きするのは、`view_from_ptr(p, 1)`・`mut_view_from_ptr(p, 1)` で作った列の `rows[0].field[k]` と、`heap_box<T>(address)` の `borrow()`・`borrow_mut()`。

描く道でこれをしていたのは、材質の画像の表 (`ModelMaps` 82 KB。画像を 1 枚引くたび)、拡大・縮小する字 (`Overlay` 602 KB。1 つ描くたびに 3〜4 回。Windows も)、折り返し方を決めた字 (`HostWidths` 253 KB。1 つに 3 回) だった。画像つきの模型を 1 つでも読むと、画像の無い模型も含めて部品を描くたびに材質の表を 6 回写すので、上の表の `mixed` と `fleet` の前の値も大半がこの写し。この直しだけの前後 (812faf9 から) は、Mac の CPU の p50 で `mixed` 1.37 → 0.86 ms、`fleet` 0.70 → 0.36 ms、`textured` 0.53 → 0.19 ms、`labels` 2.56 → 0.22 ms。Windows の `labels` の 2D の塗りは 1.55 → 0.29 ms。

`engine-no-struct-copy` ルールが `engine/kizu/engine` のはじめの 2 つの書き方を落とす。`engine/tests/render_mixed` は、作った実行ファイルの機械語 (arm64) から 64 KB 以上を写す関数を探し、起動の時だけ通る関数 (`run.py` の `OPENING`) のほかにあれば落ちる。

## GPU 正距円筒 360° パノラマ描画

`engine/kizu/engine/panorama.kizu` の `draw_panorama` (`overlay_panorama()` = 10) と `PanoramaSpec` (`panorama_spec(band_image)`) は、横 360° の正距円筒帯テクスチャ (縦画角 `vertical_fov_deg`、既定 90°、1..180°) と任意の天井・床キャップ (`top_cap_image`・`bottom_cap_image`、既定 -1) を、透視カメラ (`yaw`・`pitch`・`roll`・`fov`、単位 rad) から画素ごとに直接サンプリングして描く。

### 投影とキャップ合成の式

- CPU 側 (`panorama_basis`) が `(yaw, pitch, roll, fov, aspect)` から 3 本のカメラ基底ベクトル `fwd`・`right`・`up` を倍精度で計算し、フラグメントシェーダは画素中心 `(nx, ny)` ごとに `d = normalize(fwd + nx * right + ny * up)` のみで 3D 視線を作る。3D 空間の任意の直線はスクリーン上でも厳密な直線になり、網分割 (`set_warp`) のような画面端の折れは生じない。
- 帯の UV は `az = atan2(d.x, d.z)`・`el = asin(clamp(d.y, -1, 1))` から `u = fract(az / 2π + 0.5)`・`v = clamp(0.5 - el / vfov_rad, 0, 1)` とし、水平 `REPEAT`・垂直 `CLAMP_TO_EDGE` の線形補間で 360° のつなぎ目をシームレスに結ぶ。
- 天井キャップ (`d.y > 0`)・床キャップ (`d.y < 0`) は極方向からの平面透視投影 (`cap_fov_deg`、0 なら `clamp(180 - vertical_fov_deg, 10, 170)` で 90° 帯に対し 90° キューブマップ面に一致) で `cap_u = 0.5 + (d.x / |d.y|) * scale`・`cap_v = 0.5 ± (d.z / |d.y|) * scale` (`+` が天井、`-` が床) を引き、境界 `half_band` 付近を `cap_blend_deg` の smoothstep とキャップ alpha で帯へ合成する。最後に `color` × `brightness` を掛け premultiplied alpha で出力する。

### ABI とホストごとの経路

- `Overlay` 構造体の大きさは増やさず、`text[i]` に帯、`a[i]`・`b[i]` に上下キャップの画像番号を入れ、残りの 8 つの実数は共有 `arg_*` テーブルへ `arg_kind_panorama()` = 10 の 4 エントリ (1e-6 固定小数点) で積む。Wasm 境界の `draw_overlay` / `draw_arg` をそのまま使い、`overlay_fingerprint` にも自動で含まれる。
- **Mac**: 通常実行と `shot`/`shots` は `mac_gpu.kizu` (`ov_pano_vertex` / `ov_pano_fragment`) と `mac_overlay_gpu.kizu` が Metal GPU で直接描く。開発ウィンドウ (`studio`) の CoreGraphics 経路は `mac_overlay.kizu` の `draw_panorama_cg` が同一式で描く。
- **Web**: `engine/web/panorama.js` が three.js に依存しない軽量 WebGL2 (WebGL1 フォールバック付き) オフスクリーン canvas に 1 ドローコールで描き、2D overlay canvas へ 1:1 画素コピー (`imageSmoothingEnabled = false`) する。`scene: false` の 2D ゲームでもそのまま GPU 描画でき、WebGL 非対応環境のみ CPU フォールバックへ落ちる。
- **Windows**: `win_gpu.kizu` が `overlay` 先頭に並ぶ通常合成のパノラマを Direct3D 11 (`pano_fragment`、帯テクスチャを SRV キャッシュ) で 3D の直後に直接描き、`win_overlay.kizu` はその分の CPU 塗りと dirty 領域を飛ばす。2D 部品の後に差し込む・加算合成のパノラマは `win_warp.kizu` の `win_panorama_cpu` が同一式で描く。
- **Roblox**: `engine/roblox/src/Overlay.luau` は他の画像系コマンドと同じく無視する。
- 検査は `engine/tests/panorama/run.py` (`panorama-test` ルール。直線保持・360° つなぎ目・±85° キャップ・全天 180° とクリップ・Mac/Web 一致を検証、`--bench` で 8192×2048 帯の速度比較、`--windows` で Windows 実機比較)。
## 映り込みの絵 (`Look` の `reflect_image`)

360° の風景写真を、材質の粗さに応じてぼけた映り込みに使う (#229)。`tools/reflect.py` が写真 (Radiance .hdr) から 1 枚の PNG を作り、ゲームは重ねる絵と同じ `Assets` の `images` に足して番号を `reflect_image` に書く (既定 -1 = 無し)。読む所は `reflect.kizu` (Mac・Windows で共通の、絵を半精度の光の強さへ戻す所)・`mac_reflect.kizu`・`win_reflect.kizu`、shader の `mirror_*` (`mac_gpu.kizu`・`win_gpu.kizu`)、`look.js` の `mirrorPars`・`mirrorChunks`・`makeMirror` で、3 つとも同じ絵を同じ式で読む。Roblox は読まない。

### 絵の決まり

- 幅 W (128・256・512・1024・2048) x 高さ 3W/4 の 8 bit RGB の PNG。アルファも色の情報も付けない (ブラウザは PNG のアルファを色に掛け、色の情報があると値を変える)。
- 正距円筒の区画を 9 つ置く。位置は (x, y, 幅) で、高さは幅の半分。

| 区画 | 中身 | 場所 |
| --- | --- | --- |
| 0 | ぼかさない写真 | (0, 0, W) |
| 1 | 粗さ 1/8 | (0, W/2, W/2) |
| 2・3 | 粗さ 0.18・1/4 | (W/2, W/2, W/4)・(3W/4, W/2, W/4) |
| 4..7 | 粗さ 0.35・1/2・0.71・1 | (W/2 + (k - 4)W/8, 5W/8, W/8) |
| 8 | 面に届く光 (放射照度 / π) | (W/2, 11W/16, W/8) |

- 区画 k の粗さは 2^((k - 7) / 2)。shader は粗さから 7 + 2 log2(粗さ) を出し、隣の 2 つを混ぜる。ぼかしは GGX (法線・視線・反射の向きが同じとみなす、three.js や Unreal と同じ近似)。段を同じ大きさで縦に積むと画素が 6 倍要る。ぼけた区画は小さくてよく、半球を総当たりで積分した値との差は平均 0.5〜0.7%・最大 2.4%。
- どの区画もまわり 1 画素は余白で、左右は反対側の列、上下は極をまたいだ先の行を写す。bilinear が隣の区画を拾わない。
- 明るさは、8 bit の値を sRGB の曲線で線形に戻し、2^(段 - 8) を掛ける。段 (0..15) は 8x8 画素ごとに 1 つで、空いた区画に灰色 (段 x 16) で置く。画素 (x, y) の段は、y / 8 < W/16 なら (5W/8 + x/8, 11W/16 + y/8)、ほかは (3W/4 + x/8, 5W/8 + y/8)。8 bit だけで持つと、太陽の明るさと暗い所の階調が両立しない。16 bit の PNG はブラウザが 8 bit に落とす。
- いちばん明るい所 (太陽) を絵の真ん中へ回し、明るさの上限 (`--cap`、既定 16) を掛けた後、球の平均の明るさを既定の空と同じ 0.55 にそろえる。写真を替えても `exposure` や `sky_reflect` を決め直さなくてよい。上限は、場面の日の光 (`sun_*`) と写真の太陽が二重に照り返すのを抑える。
- 向き: u = fract((`sun_azimuth` + `reflect_turn`) / 360 + 0.5 - atan2(d.x, d.z) / 2π)、v = d の天頂からの角 / π。`reflect_turn` が 0 なら写真の太陽が場面の日の方角に来て、正なら方角が増える向きへ回る。`set_sun` を呼んだフレームは、`sun_azimuth` の代わりにその方角を使う。高さは回せないので、道具が出す太陽の高さに `sun_elevation` を合わせる。

### 面の側の式

- 鏡面反射は three.js の標準の材質と同じ分割和 (`env_brdf`) に、多重散乱・粗さの下限 0.0525・面の曲がりで粗さを足す分・材質の隠れの画像による specular occlusion を入れた形 (`mirror_light`)。写真が無い時の Mac・Windows の映り込みは空の 3 色のための近い式なので使わない。多重散乱の分も写真から読む (Web の chunk は放射照度から読むので、写真がある時だけ差し替える。空の色のままだと粗い金属が灰色に戻る)。
- 塗膜 (glb の clearcoat と `set_mesh_coat`) も同じ絵を読み、材質の隠れ・接地の影・上の覆いを掛ける。glb の塗膜の粗さは、Web は glTF の値、Mac・Windows は 0.1 に決めてある (写真が無い時からの違い)。
- 反射の向きが 1 画素の間に広く変わる面 (遠い物・小さい丸み) は、その広がりの分だけぼけた区画を読む (`mirror_span`)。写真の細かい所がちらつかない。微分は分岐の中で取れないので、面の初めに 1 度だけ取る (`mirror_face`)。
- `sky_light`・`sky_reflect` は今まで通り掛かる。`reflect_ambient` (0..1) は、面に届く空の光を写真の放射照度へその割合で寄せる (0 なら今まで通り)。Web の既定の空は放射照度も環境マップから読むので、`makeMirror` が区画 8 に空の分を混ぜて焼き、`set_sky` で空が変わるとその区画だけ焼き直す。
- `shade_style_physical()`・`shade_style_compatibility()` の面、ゲームのシェーダー (`.material`・`.surface`) を着た面、形 (`add_shape`) も同じ絵を読む。`pbr_material` は、写真がある時は 3 方向の照明の反射を足さない (半球の光は足す)。空の背景と水面 (`add_water`) は今まで通り空の色を使う。

### 使わない時と使えない時

- `reflect_image` が -1 なら shader の文字が前と同じで、1 画素も変わらない。Mac は写真がある時だけ、マクロ `REFLECT` を付けた 2 つ目の library を作る。Windows は焼いた表 `engine/shaders/win_sm50.dxbc` の変種 (1 = `POST`、2 = `REFLECT`、足した 3 = 両方) を引く。Web は写真を読み終えた時だけ three.js の chunk を差し替え、環境マップの差し口で読む (画像を全部持つ材質は、差し口を WebGL 2 の下限の 16 まで使い切る)。
- 番号に絵が無いか、絵の形が違う時は、`look: reflect_image …` と 1 度だけ知らせて写真無しで描く。
- ゲームに `shaders/` があると Windows の build がゲームの分の shader も焼く。`REFLECT` の分は、ゲームの `src` のどこかに `reflect_image` の文字がある時だけ焼く。表は kega の分で 2.6 MB から 3.6 MB に増えた。

### 速さと検査

- M4 Max の 1080p で、GPU の時間は写真無し 1.41 ms・写真 1.54 ms・面に届く光も混ぜて 1.62 ms (球 24 個と地面の引きの絵。画面いっぱいの寄りの絵では 1.65・1.59・1.51 ms)。Mac の初めての起動は shader を 2 通り作るので 1 秒ほど延びる (2 回目からは OS の控えが効いて同じ)。
- 道具の時間と PNG の大きさ (4K の写真から): 幅 512 で 0.9 秒・0.25 MB、1024 で 4 秒・0.9 MB、2048 で 16 秒・3.2 MB。
- `engine/tests/reflect/run.py` (`reflect-test` ルール) は、合成した写真から絵を作り、材質の違う球 24 個を 12 通りの `Look` で撮って、Mac と Web (`--windows` で Windows 機の WARP と GPU も) の球ごとの色を比べる。`--no-web` で Mac だけ、`--png-dir <dir>` で絵を残す。

## ゲームのシェーダー

[使い方とサンプル](shaders.md)。ゲームに `shaders/` があると `tools/kizu` は一時ディレクトリに同じパッケージのモジュール構成を作る。`tools/shaders.py` がエンジンの写しに登録表と MSL・HLSL の本体を埋め込む。Web は同じ登録表を wasm に入れ、ゲームの `web/engine/look.js` に GLSL を入れる。共通の記述からベクトルの型と構築、mix、fract を変換し、元のファイルと行を `#line` で示す。差分ビルドはファイルの追加・削除・中身と変換ツールをハッシュに含める。生成先の編集や実行時のファイル読み込みは不要。

`draw_opt` の kind 11 は順序つきのパス（負の番号がレンズの前、引数 4 個、必要な入力のビット列）、12 はメッシュ番号・材質番号・引数、13 はメッシュ番号・前の位置・行列・スケール、14 は登録失敗の通知。11〜13 は使用した行だけを指紋にも混ぜる。材質や前姿勢を持つメッシュはインスタンスの一括描画から外し、部品ごとの定数で渡す。

Metal と D3D11 は 1 段なら既存の光学パス用の画像、2 段以上ならもう 1 枚の BGRA8 を使い、読み書きを交互に替える。最後だけ表示先に書き、2D の合成を続ける。Web は EffectComposer の前後のバッファを使う。パスごとに全画面描画が 1 回増える。深度が要るときは既存の深度描画を共有する。法線は追加の画像を持たず深度から復元する。移動量を読み、かつ前姿勢があるときだけ、同じ深度描画で RG16F に UV 差も出す（Web は深度描画の色の面を半精度にする）。画像は同じ大きさの間使い回す。無指定のゲームは追加の描画と描画先を持たない。

`behindAt`・`behindDepthAt`・`screenAt` を使う材質 (`tools/shaders.py` の `reads_behind`。登録表の値は 1) のメッシュは `mesh_late` で不透明・影・深度のどの描画からも外し、不透明の後にまとめて描く。Metal は 1 つ目の描画で MSAA の色と深度を残しながら光の強さだけを `behind` へ解決し、2 つ目の描画で続きを描く (MSAA が無ければ blit で写す)。D3D11 は `hdr` へ途中で 1 回解決して読む。Web は `BehindPass` が遮蔽の後で絵を次のバッファへ写し、レイヤー 3 に分けたメッシュだけを重ねる。写した先には不透明の深度が無いので、深度の画像と比べて隠れた画素を捨てる。奥の色は霞を式で除いて渡し、面の色と一緒に面の距離の霞を 1 回だけ掛ける。使わない時は描画先も描画も増えない。奥をそのまま返す材質 (場面 M) が背景と見分けられないことで、位置・深さ・霞・色を 1 度に確かめる。

`python3 engine/tests/shaders/run.py --windows --timing --out build/shader-results` は Metal、Chrome、WebKit、Windows 機の WARP とハードウェア D3D11 で 14 場面を撮る。Windows 機は `KEGA_WIN_HOST`（既定 mywin）で選べる。`--windows` を省くと Windows を、`--no-web` でブラウザを省く。`--timing` は最初の描画が済んだ後の 640×360 の読み戻し・ファイル出力込みの 20 枚平均で、GPU 単体の時間とは異なる。Web は WebGL の描画回数を数える。Scene の指紋、同一環境の再描画、UI の色、物体の移動方向、パス順、解除、レンズとの合成、Metal 基準の RGB 平均絶対誤差を検査する。

## 動的メッシュの頂点・法線更新

既存のメッシュ (コードで作った `MeshData` または読み込んだ `.glb` / `.mesh`) の頂点位置と法線を毎フレーム書き換える機能。旗のなびきや紐・布・ゼリーの変形など、モーフターゲット上限 (8 個) や剛体姿勢では表せない頂点単位の変形に使う。

- `engine/kizu/engine/mesh.kizu`:
  - `mesh_add_vertex(var m, x, y, z, nx, ny, nz, u, v) -> i64`: 任意の 1 頂点を `MeshData` に足す (上限超過時は `m.lost` を増やして -1)。
  - `mesh_add_triangle(var m, a, b, c) -> bool`: 3 頂点番号の三角形を `MeshData` に足す。
  - `mesh_write_normals(var verts6, indices, vertex_count, index_count) -> bool`: 位置 3・法線 3 の 6 要素刻みの配列から、三角形の面積重み付き面法線を積算して頂点法線を正規化する (退化頂点は (0, 1, 0))。
- ホスト側の更新 API (`data` は頂点数 × 6 個の `f32`: 頂点ごとに `px, py, pz, nx, ny, nz`。UV や頂点係数の 2 要素は保持される):
  - **Mac**: `mac_update_mesh_vertices(var mac, id, data)`・`mac_shots_update_mesh_vertices(var shots, id, data)` (`mac_gpu.kizu` の `gpu_update_mesh_vertices`)。初回更新時に 4 枠の共有 `MTLBuffer` リングを遅延確保し (静的メッシュは追加コスト 0)、描画中フレームと競合せずに更新する (写す所は vertex_stream.kizu)。同時に保守的外接球 (`bound_cx/cy/cz/r`) を更新し、フラスタムカリングから外れないようにする。
  - **Windows**: `win_update_mesh_vertices(var win, id, data)`・`win_shots_update_mesh_vertices(var shots, id, data)` (`win_gpu.kizu` の `win_gpu_update_mesh_vertices`)。初回更新時に `GetResource` と一時 staging バッファで初期 UV/係数を含むシャドウ配列を 1 回だけ複製し、以後はシャドウの座標・法線を書き換えて `UpdateSubresource` で反映・外接球を更新する。
  - **Web**: `web_update_mesh_vertices(id, data)` (`emit.kizu` → `host.js` の `update_mesh_vertices` → `look.js` の `updateMeshVertices`)。最初の更新で位置と法線だけの `InterleavedBuffer` (`prepareStream`。`DynamicDrawUsage`) に分け、wasm のメモリを見ている `Float32Array` から 1 回で写す (途中の写しを作らない)。uv と係数は元の buffer に残るので、毎コマ GPU に送るのは 1 頂点 24 byte。外接球 (`boundStream`) も同じ所で測る。
  - **Roblox**: バインディング層のみのため対象外 (`feature_mesh` 無し時と同じ)。
- 検査は `engine/tests/mesh_dynamic/run.py` (`mesh-dynamic-test` ルール。旗の格子メッシュで無変形・波打ち・上方向移動の 3 状態を撮り、陰影変化・外接球更新・Mac/Web/Windows 一致・異常引数の拒否を確かめる)。
