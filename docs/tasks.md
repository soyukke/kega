# 整備のタスク

kega で「AI が変更 → 検査 → 見つけたミスをルールにする」を回せるようにするための一覧。ゲームだけの対応は各ゲームの git で管理する。

書き方:

- 始めたら `[~]`、終わったら `[x]`。終わったセクションがすべて `[x]` になったら、そのセクションを消す (経緯は commit に残る)。
- 増えたら番号を続けて足す。番号は使い回さない。
- 順番はセクションの上から。セクションの中は前後してよい。

## 決めること

- [ ] D2 kega の下の別の git のゲームも `verify` の対象にするか (K2・K5 のルールで落ちるかは未調査)
- [x] D3 kega と、kega の下の別の git のゲームを GitHub の private に置いた
- [x] D5 全数のモデル検査: `tools/tla.py` が TLA+ を書き出して TLC で回す (`PATH` の `tlc` か nixpkgs の `tlaplus`)。Quint はやめた (Node と npx が要り、起動が遅い)

## 積み残し

- [ ] K14 Windows の実機で確かめる: 同梱のフォント、ウィンドウ、効果音 (今は build まで)
- [ ] K15 Windows: 起動時に一瞬出るコンソール、大きさを変える時に固まる
- [ ] K16 開発ウィンドウを hello・tilt にも入れる、Windows にも入れる
- [~] K17 ゲームを kega の外に置けるようにする (コマンドとツールがフォルダを受け、中に置いた kega のバージョンで build する)。残り: 外のゲームで Roblox の `lint` を確かめる、`new` で外に作る
- [x] K18 Web の標準テキスト欄から確定した本文と送信操作を別々に受け取る (#64)
- [x] K19 Web の非同期 POST の結果を入力として受け取り、記録した tick で再生できるようにする (#65)
- [x] K20 Overlay で 1 フレームに 4096 項目を扱う (#51)
- [x] K21 Overlay の項目ごとに舞台座標の切り取り枠を指定する (#52)
- [x] K22 秒数指定で BGM をクロスフェードする (#53)
- [x] K23 ホイールの単位と量を入力に含める (#54)
- [x] K24 Web のドラッグを舞台の外で離して終了できるようにする (#55)
- [x] K25 凹形を含む 3〜8 頂点の画像を UV 付きで重ねる (#56)
- [x] K26 Mac・Windows の窓、枠なし窓、枠なし全画面、排他全画面と元の解像度の復元を検査する (#57)
- [x] K27 Web・Mac・Windows で外部 URL を既定ブラウザで開く (#70)
- [x] K28 Web の config.onNote と feature_on_note でゲーム固有の note を DOM オーバーレイへ連携する (#71)
- [x] K29 Mac・Windows の配布バイナリとウィンドウにアプリアイコンを組み込む (#72)
- [x] K30 Frame のワンショット出力（効果音・cut・notes）が open_frame / close_frame 呼び忘れで再送されない仕組みにする (#73)
- [x] K31 Overlay に任意の動的文字列（生 UTF-8）を描く `raw_text` を追加する (#76)
- [x] K32 動的 PCM バッファの登録・再生・一時停止・停止・シーク・現在位置通知を追加する (#75)
- [x] K33 効果音の表の音を繰り返し鳴らし続け、大きさと高さを毎フレーム変える `loop_set` を Web・Mac・Windows・Roblox に足す (#81。Windows は build まで、実機の耳では K14 で)
- [x] K34 コントローラーの振動 `note_rumble` (`rumble`・`rumble_stop`・`feature_rumble`) を Windows (XInput)・Mac (GameController)・Web (vibrationActuator)・Roblox (HapticService) に足す (#85。実機の振動は K35 で)
- [ ] K35 振動を実機で確かめる: Windows の XInput のパッド、Mac の GameController (左右の握り)、Web (Chrome・Safari)、Roblox。Windows の Raw Input のパッド (DualSense など) は振動しない
- [x] K36 Overlay に画像不要の単色塗り＋枠線の任意 2D 多角形 `polygon` (`PolygonPoint`・`polygon_point`・`max_polygon_points`・`set_stroke_alpha`) を Web・Mac・Windows に足す (#87。Roblox は GUI 制約上無視)
- [x] K37 3D の画面を小さな絵として撮り、overlay の image で描く `note_photo` (`photo`・`photo_image`・`event_photo`・`feature_photo`) を Mac (Metal)・Windows (Direct3D 11)・Web に足す (#88。Roblox は失敗を返す)
- [x] K38 最大フレームレートをゲームから選ぶ `note_max_fps` (`max_fps`・`feature_max_fps`) を Mac・Windows・Web に足す (#92。Roblox は無し)
- [x] K39 ほかのエンジンの画面に合わせる 3D の設定: 指数の霞 `fog_density`・空の霞 `fog_sky`・空の光と映り込みを分ける `sky_ambient`・`sky_ambient_color`・`sky_reflect`・表示の色に重ねるにじみ `glow_mode` (`glow_*`)・メッシュの鏡面反射 `set_mesh_specular` を Web・Mac・Windows に足す (#95。Roblox は無し)
- [x] K40 overlay で書体を 2 つ以上使い分け、字の幅を測る (#97)
- [ ] K41 Roblox で `set_font` の番号ごとの書体を選ぶ (今は 1 つの書体で描き、幅は見積もり)
- [x] K42 指数の霞の濃さをフレームごとに替える `set_fog_density` を Web・Mac・Windows に足す (#102。Roblox は無し)
- [x] K43 3D の MSAA の倍率を `Look` の `msaa` で選ぶ (1・2・4・8。既定 4) を Mac・Windows・Web と headless の shot に足す (#99。Roblox は無し)
- [x] K44 空から面に届く光とぼけた映り込みを、その時の空の色から作る `Look` の `sky_source` (`sky_source_colors()`。既定は今の決め打ちの色) を Mac・Windows・Web に足す (#105。Roblox は無し)
- [x] K45 メッシュごとに斜めから見た時の映り込みの強さ (フレネル) を渡す `set_mesh_fresnel` を Mac・Windows・Web に足す (#109。Roblox は無し)
- [x] K46 大きな App を持つゲームの `--opt` の wasm が `app_new` で shadow stack を超えないようにする: App をその場で作る `init_app`・`reset_frame`・`heap_zeroed`、export ごとの stack の予算 `wasm_stack_kb` と、2MB の配列を持つ App を回す検査 `engine/tests/wasm_stack` (#120。値で作る時の一時領域は kizu の側)
- [x] K46 今の日時を host から渡す `event_now` (34。`WallClock`・`civil_time`) を Mac・Windows・Web・Roblox に足す (#111。headless と録画・still・verify では送らない)
- [x] K47 overlay の部品を加算で描く `set_blend` (`blend_add`・`blend_normal`) を Mac・Windows・Web と headless の shot に足す (#112。Roblox は普通に描く。スクリーン合成は無し)
- [x] K48 にじみ (`glow_mode` 1..3) のぼかしの段ごとの重み `Look` の `glow_levels` (1/2..1/128 の 7 段) と正規化 `glow_normalize` を Mac・Windows・Web に足す (#113。Roblox は無し)
- [x] K49 overlay の字を縦と横で別々に伸び縮みさせる `set_text_scale` を Mac・Windows・Web と headless の shot に足す (#114。Roblox は無し)
- [x] K50 にじみ (`glow_mode` 1..3) を Godot 4 と同じ作り方にする `Look` の `glow_style` (`glow_style_godot()`) を Mac・Windows・Web に足す (#121。Roblox は無し。既定は今の絵)
- [x] K51 形 (`add_shape`) の粗さ・鏡面反射・フレネルを足した後から指定する `set_shape_roughness`・`set_shape_specular`・`set_shape_fresnel` を Mac・Windows・Web に足す (#129。Roblox は無し。指定しなければ今の絵)
- [x] K52 同じ 3D の場を 2 つ目のカメラで描き、overlay の枠 (傾き・角切り) に同じフレームで出す `add_view` (`view_image`・`feature_view`) を Mac・Windows・Web と headless の shot に足す (#127。Roblox は描かない)
- [x] K53 文の中の絵 `{icon:名前}` が Mac・Windows・Web で同じ位置に描かれるか (高さ・縦横比・行のまん中・揃え・幅に入れる縮小・折り返し) を撮って確かめる `engine/tests/inline_icon` (#137)
- [x] K54 Godot の ACES の白 `Look` の `tonemap_white` と、Godot 4 の Compatibility の描画と同じ仕上げ `post_style_compatibility()` を Mac・Windows・Web に足し、Godot 4.6 の Forward+ と Compatibility で撮った絵との撮り比べ (`engine/tests/godot_look`) を検査に入れる (#130。Roblox は無し。既定は今の絵)
- [x] K55 形とメッシュの面を Godot 4.6 の Compatibility の StandardMaterial3D と同じ式で照らす `Look` の `shade_style` (`shade_style_compatibility()`) と日の鏡面反射 `sun_specular` を Mac・Windows・Web に足し、光の当たる板の撮り比べを `engine/tests/godot_look` に入れる (#140。Roblox は無し。既定は今の絵)
- [x] K56 Web で最初の画面に要らない模型と音を、最初のコマの後に裏で読む `start` の `first` を足し、`web_first_load_mb` が裏の分を数えず全部読み終わるかを確かめる (#142)
- [x] K57 同時に走る kizu の native build が一時 dir と build cache を取り合い、成功で返ったのに出力が無い・NotFound で落ちる (#145、kizu-lang/kizu#2132)。`./kega` が KIZU を `tools/kizu` (呼ぶたびに別の TMPDIR、build は cache ごとに 1 本ずつ) に向け、`engine/tests/kizu_parallel.py` が同時の build を確かめる
- [ ] K58 kizu が #2132 を直した release に上げたら `tools/kizu` の lock と TMPDIR を外す (`kizu-parallel-test` は残す)
- [x] K59 粒のまとまり (`add_burst`) に重力・抵抗・床と跳ね返り・重ね方を直前のまとまりに掛ける `set_burst_motion`・`set_burst_floor`・`set_burst_blend` を Mac・Windows・Web に足し、上限を 256 まとまり・粒 4096 個に上げて超えた数を `bursts_lost` に出す (#144。Roblox は描かない。指定しなければ今の動き)
- [x] K60 overlay の字を、埋めた後の文の真ん中にいちばん近い空白・読点で 2 行に分ける `set_break_middle` を Mac・Windows・Web と headless に足す (#146。measure_text も分けた後の幅)
- [ ] K61 Roblox で `set_break_middle` の字を分ける (今は 1 行で描き、Widths.luau は区切りを送らないので測る幅も 1 行)
- [x] K62 文の中の絵の大きさを字の高さに対する倍率で指定する `{icon:名前:倍率}` を Mac・Windows・Web と `measure_text` の幅に足し、`engine/tests/inline_icon` で倍率つきの絵の位置と大きさ・揃え・幅に入れる縮小を撮って確かめる (#152)
- [x] K63 部品の形 (回転体 `mesh_lathe`・押し出し `mesh_extrude`・先細りの角丸箱 `mesh_taper_box`・管 `mesh_tube`) を kizu のコードで作り、`Look` の `mesh_data` に登録して `add_mesh` で描く (`engine/kizu/engine/mesh.kizu`) を Mac・Windows・Web と headless の shot に足す (#143。Roblox は描かない。焼く段は無い。Windows は `python3 engine/tests/mesh_look/run.py --windows` で実機の絵が Mac と同じ)
- [x] K64 Godot 4.6 の Compatibility の場面全体 (ProceduralSky・にじみ・adjustment・霞・影を落とす日・すれすれの粗い地面) を合わせる: `Look` の `shade_style_compatibility_shadow` (日を別の pass で sRGB の値で足す)・`sky_style_procedural` (`sky_ground_horizon`・`sky_ground_curve`)・Compatibility の adjustment を Mac・Windows・Web に足し、野原の場面を `engine/tests/godot_look` に入れる (#153。にじみのある場面は許す差 2)
- [ ] K65 Compatibility の粗い面の映り込みを Godot の radiance cubemap と同じ作り方にし、野原の場面の許す差を 1 に戻す (#156)
- [x] K66 コードで作る形 (`Look` の `mesh_data`) の地の色 `MeshData` の `color` (光らせる形の地を暗くできる。#158) と、頂点ごとの色・粗さの係数 (`m.v` の頂点ごとの 7・8 番目。0 が元のまま。#159) を Mac・Windows・Web に足し、`engine/tests/mesh_look` の 2 枚目で撮って確かめる (Roblox は描かない)
- [x] K67 コードで作る形の画素ごとの細部 (`MeshData` の `detail_scale`・`detail_bump`・`detail_rough`・`detail_kind`・`detail_axis`。物体の座標の雑音で法線と粗さを揺らす粒・筋・傷。画像は持たない。#161) を Mac・Windows・Web に足し、`engine/tests/mesh_look` の 3 枚目で撮って確かめる (Roblox は描かない)
- [x] K68 Windows の重ねる 2D の字が毎コマ動く・値が変わる場面でも垂直同期の上限を保つ: 字の塗った被覆を文言と 1 字ごとに覚えて写す (`win_text_cache.kizu`。#164。`engine/tests/overlay_motion` で Windows 機の fps と CPU を測る)
- [x] K69 Windows の重ねる 2D を全体で描き直すフレームでも垂直同期の上限を保つ: 前から変わらない先頭の部品を塗った絵を覚え、その上だけを塗る (`WinCanvas.under`。#166。`engine/tests/overlay_motion` の `--scene cover` で測る)
- [x] K70 字の幅のイベントが `Events` (10240 個) に入らないゲーム (文言 2800 個・書体 3 つなど) でも、全部の幅・区切り・埋める印の形を届ける: Mac・Windows の host は heap の `MeasureQueue` に積んでフレームごとに `Events` の空きの分を渡し、全部が届くまで `text_measured` を false にする (#189。`engine/tests/text_width.py` の crowded)
- [x] K70 Windows の host がコマごとの時間を所ごと (2D の塗りは部品の種類ごとの時間と数・塗り方、GPU へ写す所、3D の命令、表示を待つ所) にファイルへ出す口 `KEGA_FRAME_TIMES` と、重いコマの内訳をまとめる `tools/frame_times.py` を足す (#22。Mac と Web は OS の道具で見えるので足さない。`engine/tests/frame_times`)
- [x] K71 Windows の重ねる 2D で、変わる部品の上にある変わらない部品も、部品ごとに覚えた絵を CPU で重ねる (`win_layers.kizu`)。字が初めて出るコマの重さは、出す前の字を `prepare_text` で渡すと Windows の host が先に作る (#169。`engine/tests/overlay_motion` の `--scene layers`・`--scene prepare` で測る)
- [x] K72 Windows の重ねる 2D で、回っていない大きな矩形 (角丸・縦の薄れを含む) の内側を CPU で塗り、縁だけを GDI+ で塗る (`win_rects.kizu`)。覚えた矩形の絵は内側を 1 つの値で重ね、字の被覆は層を開いて 2 つの色ずつ重ねる (#171。`engine/tests/overlay_motion` の `--scene changing` で測る)
- [x] K73 毎コマ大きさが変わる字 (3D の場所に付けた札の字) を、決めた大きさで一度塗った絵の拡大・縮小で描く `set_text_picture` を Web・Mac・Windows に同じ作りで足す (`text_picture.kizu`・`win_pictures.kizu`。#173。撮り比べは `engine/tests/text_picture`、Windows の速さは `engine/tests/overlay_motion` の `--scene grow`・`--scene picture`)
- [x] K74 鳴っている音を全部まとめて遅く低くする `sound_speed` (効果音・`loop_set` の音・BGM の再生速度。0.25..2) を Web・Mac・Windows・Roblox に足す。Mac の BGM は高さを下げられるよう AVAudioPlayer から AVAudioEngine に移し、Windows の BGM が小節で曲を替えられなかった (再生位置を読む所が packed(1) の構造体を読み違えていた) のも直す (#175。`engine/tests/sound_speed`、Windows 機は同じ所の `windows.py`。hello の T キーが見本)
- [x] K75 字の幅の表で測れる文言を 2048 個から 4096 個にし、超えた数を host が知らせて `verify` の layout の段で落とす (`measured_texts_lost`。#177。`engine/tests/text_width.py` が 2048 番より後ろの幅を Mac・Web で、`--windows` で Windows 機でも比べる)
- [x] K76 メッシュを膨らませた光の殻を重ねる `set_mesh_aura` (模様 5 つ・足し算か普通の重ね方・1 つのメッシュに 2 つまで) を Web・Mac・Windows に同じ式で足す (#180。撮り比べは `engine/tests/mesh_aura`、`--windows` で Windows 機も)
- [x] K77 `set_mesh_aura` の模様と膨らみの揺れを、メッシュの座標に `add_mesh` の scale を掛けた m で決める (cm で作って scale 0.01 で置いたメッシュの模様が 100 倍細かくならない。Web・Mac・Windows で同じ。#182。`engine/tests/mesh_aura` の centi)
- [x] K78 形 (`add_shape`) を光を受けず・奥行きを書かず・両面で、色 × alpha を足して描く `set_shape_blend` (`blend_normal()`・`blend_add()`) を Web・Mac・Windows に足す (#184。Roblox は無し。撮り比べは `engine/tests/shape_blend`、`--windows` で Windows 機も)
- [x] K79 折り返す文 (`set_wrap`) と改行のある文の行の送りを文ごとに決める `set_line_step` を Web・Mac・Windows と headless に足す (#186。指定が無ければ今と同じ大きさ × 1.1。Roblox は無し。撮り比べは `engine/tests/line_step`、`--windows` で Windows 機も)
- [x] K80 overlay の絵を格子の頂点ごとにずらして描く (網で歪める) `set_warp` を Mac・Windows・Web と headless の shot に足す (#188。Roblox は無し。Windows は CPU で三角形を塗る `win_warp.kizu`。検査は `engine/tests/image_warp`、`--windows` で Windows 機も)
- [x] K81 折り返し方を選ぶ `set_wrap_mode` (空白でだけ・長い語だけ字で)、行を箱の幅で切る `set_line_trim`、行の数を測る `measure_lines` を Mac・Windows・Web と headless に足す (#194。分け方 1・2 と切り詰める字は、書体の ASCII の送り幅と見積もりの整数で行を決め、host と `measure_lines` が同じ数になる。Roblox は見積もり。検査は `engine/tests/wrap_mode`、`--windows` で Windows 機も)
- [x] K82 粒のまとまり (`add_burst`) を今の速さの向きに伸ばした筋で描く `set_burst_streak` と、色を 1 を越えて明るくする `set_burst_glow` を Mac・Windows・Web に足す (#196。Roblox は描かない。指定しなければ今の絵。検査は `engine/tests/burst_streak`、`--windows` で Windows 機も。tilt の穴の火花が見本)
- [x] K83 Mac・Windows で、片面の模型の裏の面を描かず、両面の模型は面の向きで法線を裏返す (Web と同じ。法線を視線で裏返していたので、遠くの粗い丘の輪郭に暗い線が出た。#197。検査は `engine/tests/far_hill`、`--windows` で Windows 機も)
- [x] K84 Compatibility でにじみか adjustment がある Look の足し算の形を、Web も Mac・Windows と同じく Godot の 10 bit の sRGB の値で足し、日を別に持つ Compatibility で透ける物の下の地面が Mac・Windows で暗くなるのを直す (#200。撮り比べは `engine/tests/shape_add_look`、`--windows` で Windows 機も)
- [x] K85 コードで作るメッシュに PBR 材質スロットと物体座標の溝マップ・曲率 AO・スタジオ反射・HDR 発光を足す (Metal・WebGL・D3D11。撮り比べは `engine/tests/mesh_look`)
- [x] K86 CLI・オフスクリーン描画・動画生成・verify パイプラインを高速化する: 入力内容ハッシュによる差分ビルド (`engine/cli/src/manifest.kizu`・`engine/tests/build_cache.py`)、複数静止画を 1 プロセスで撮る `shots`・libz による PNG 書き出しと非同期読み戻し・`PuffMeta` によるフレームごとの stack 初期化削減 (`engine/tests/batch_shots.py`)、Web 録画の生 RGBA チャンクストリーミング→ffmpeg パイプ直結・C 拡張による効果音ミキシング・macOS Metal バックエンド (`VIDEO_GL=auto|metal|swiftshader`)、および `verify` の全ステップ並列化・`states` / `ir` / `wat` 共有・ルール並列度と LPT 順スケジュール・`luau -O2` 並列テスト
- [x] K87 単一パス・決定的・超軽量な物理ベース解析水面 (`engine/kizu/engine/water.kizu`、`add_water`・`set_water_ripples`・`add_water_obstacle`・`water_sample`) を Web (Three.js/WebGL2)・Mac (Metal)・Windows (Direct3D 11) に同一式で足す: 6 層 Gerstner 波 + 16 枠 O(1) 波紋リングバッファ・Schlick フレネル・Beer-Lambert 水深吸収・Snell 屈折と色分散 Voronoi コースティクス・ソフトクランプ GGX 太陽煌めき・岸辺/障害物白泡 (検査は `engine/tests/water_unit.py` と `engine/tests/water_look`)
- [x] K88 特撮ミニチュア光学 (`optics.kizu`: チルトシフト DoF・解析コンタクトシャドウ AO・塗膜クリアコート＆サブサーフェス温かみ)、解析ボリューム光＆決定論ベクトル風場微粒子 (`add_shaft`・`motes.kizu`)、音響・位相共鳴シェーダ揺らぎ (`resonance.kizu`) を Metal・WebGL・D3D11 に同じ式で足し、`engine/tests/optics` でビット一致・決定論・Mac/Web 一致を確かめる (Roblox は無し。未指定時は既存の絵・ABI と同じ)
- [x] K89 Web の自動操作・検証・静止画・録画と macOS の PCM 検査で実オーディオ出力を開かない。録画は BGM・効果音の時刻を記録して後で合成する (検査は `engine/tests/stage_pixels/web.cjs` と `engine/tests/pcm_audio.py`)。

- [x] K90 ゲーム編集後の verify を短縮する。状態出力とリプレイを共有し、空いた検査枠を使う。整形の全対象検査とファイル単位の成功キャッシュ、依存を宣言した command の成功キャッシュ、headless の LLVM 選択を追加する。
- [x] K91 GPU 正距円筒 360° パノラマ背景描画 (`engine/kizu/engine/panorama.kizu` の `draw_panorama`・`PanoramaSpec`・`overlay_panorama()`) を Mac (Metal + studio)・Web (WebGL2/WebGL1 独立シェーダ `engine/web/panorama.js`)・Windows (Direct3D 11 + CPU フォールバック) に同一式で足す (Roblox は無視。検査と 8192×2048 速度計測は `engine/tests/panorama`)。
- [x] K92 既存の光学パスに距離で合わせるピント、横に伸びる光、色収差、粒状感と前の視点を使うカメラブラーを追加する。Metal・Direct3D 11・Web の計算式を揃え、再現性と描画結果を検査する。
- [x] K93 ゲームの共通シェーダーをメッシュと光学処理の前後に登録し、深度・法線・物体の移動量を使えるようにする。Metal・D3D11・Chrome・WebKit の検査と見本は `engine/tests/shaders`、使い方は `docs/shaders.md`。
- [x] K94 鳴っている BGM の番号と曲の中の位置を host から渡す `event_music` (38。`watch_music`・`MusicClock`) を Web・Mac・Windows・Roblox に足す。Web で土台より後に読めた BGM の層が鳴らないままだったのと、Mac で BGM が 93 ms 遅れて鳴ること・音の機器が替わった後に BGM とループが鳴らないままだったことも直す (`engine/tests/music_clock`、Windows 機は同じ所の `windows.py`)。
- [x] K95 Mac の .app の main thread の stack を Windows と同じ `stack_mb` (16 MB から) にし、8 MB を超える App が Finder から開いた時に落ちないようにする。コンパイルに失敗した `build <ゲーム> mac` が成功で終わるのと、模型を焼けなかった `build` が同じ名前の環境変数のフォルダを消し得るのも直す (`tools/mac_stack.py`、検査は `engine/tests/mac_stack.py`・`engine/tests/build_failure.py`)。
- [x] K96 描画を測って速くする: 合成場面で base と交互に測る `engine/tests/render_mixed` を足し、上位の重さを直す。Mac はメッシュの計算を 1 コマに 1 回にして定数をリングの buffer から渡し、要る計算だけの fragment と影の専用 pipeline を選び、2D の塗った絵と行の形を覚え、pipeline を並列に作る。Mac と Windows は材質の画像の表・拡大縮小する字・折り返す字を写さずに読む。Web は不透明のメッシュと形をまとめて描き (`makeCrowds`)、動く頂点を途中の写し無しで送り、binding は App を写さずに借りる (`heap_box`)。画像は前とバイトまで同じ (値は docs/code-notes.md の「描画の速さを測る」。Web の描く順は `engine/tests/draw_order`、丸ごとの写しは `engine-no-struct-copy` ルールと `render_mixed` が見る)。
- [ ] K97 Web の模型の材質の番号を、画像を読み終わった順ではなく glb の中の順に決める (今は、画像の数が違う材質の面が同じ平面に重なる模型で、前に見える面が起動ごとに入れ替わる)
- [ ] K98 `shade_style_compatibility_shadow()` と `shadow_near` を一緒に使うと Web の shader がコンパイルできないのを直す
- [ ] K99 kizu 本体: `unsafe p.*.field`・`with rows[0] |v|`・大きな field の引数渡しが構造体を丸ごと写すのを、使う所だけ読むようにする (今は kega の側で書き方とルールで避けている。docs/code-notes.md の「構造体を丸ごと写す書き方」)
- [ ] K100 `./kega video` の mp4 を、Mac でも同じ入力列からバイトまで同じにする (ハードウェアのエンコーダ `h264_videotoolbox` は同じコマからも毎回違うファイルを作る。コマの画素は同じ)
- [ ] K101 Web で `set_mesh_clip_plane` で切ったメッシュに、共鳴 (`set_resonance`) を後から使い始めると切断が消えるのを直す (始めから共鳴を使っていれば切れる)
- [x] K102 入力フォーカスの変化を Mac・Windows・Web で通知する。
- [x] K103 Web で素材バッファの部分読み取りと模型の一括読み込みに対応する。
- [x] K104 模型 1024 枠、近接フェード、物理照明と広域影、頂点色と基本色 UV、照明前の材質シェーダーを追加する。
- [x] K105 Web 録画でループ効果音・曲と層の音量変更を保持し、無音の末尾まで映像を残す。音声ログの保存先を指定できるようにする。
- [x] K106 一時的に使う大きな構造体を heap_zeroed_owned で確保し、使用後に解放する。解放忘れ・借用中の解放を検出し、Web で同じ領域を再利用できることを確かめる。
- [x] K107 2D の描画項目、引数、差分更新の記録、Metal の描画バッファを必要に応じて拡張し、複数ページの表示と再利用を検査する。
- [x] K108 Windows で同じ半透明の全画面画像を繰り返し描くとき、拡大後の画素を再利用する。
- [x] K109 Web の起動で要る物を一度に取りに行き、進み具合を `onProgress` で渡す。
- [x] K110 場所ごとの保存を検査つきの `save.dat` に替え、壊れた時は控えから戻す。世界ごとの履歴つき保存 (`archive_save` など) を Mac・Windows・Web に足す。
- [x] K111 コードで作る形に、読み込んだ glb の材質を画像ごと着せる `MeshData` の `wear` を Mac・Windows・Web に足す (#227。検査は `engine/tests/mesh_wear`、`--windows` で Windows 機も。Roblox は描かない)
- [x] K112 360° の風景写真を、粗さに応じてぼけた映り込みに使う `Look` の `reflect_image`・`reflect_turn`・`reflect_ambient` と、写真を絵にする `tools/reflect.py` を Mac・Windows・Web に足す (#229。検査は `engine/tests/reflect`、`--windows` で Windows 機も。Roblox は読まない)
- [x] K113 Web で、指が主の端末では最初のコマより前に `event_pointer_kind` (指) を送る (#230。検査は `engine/tests/pointer_kind.mjs` と `engine/tests/stage_pixels/web.py`)
- [x] K114 Web の共有・保存の画像を、縦長の舞台では 675×1200 の枠に収める (#231。検査は `engine/tests/image_size.mjs` と `engine/tests/stage_pixels/web.py`)
- [x] K115 シェーダーが 1 画素だけ NaN・負・大きすぎる値を出しても、にじみで周りへ広がらないように、入口で直す (#232。Mac・Windows・Web。検査は `engine/tests/glow_broken`、`--windows` で Windows 機も。普段の絵は変わらない)
- [x] K116 `Look` の `shadow_far` が小さくても影が出て、縞にならないように、影の地図を撮る位置と奥行きを合わせて決める (#233。Mac・Windows・Web。検査は `engine/tests/short_shadow`、`--windows` で Windows 機も。既定の 260 の絵は変わらない)
- [x] K117 Web の共有・保存の画像を、画面の形に関係なく `start` の `image` で決めた大きさで作る (#234。渡さなければ前と同じ。検査は `engine/tests/fixed_image` と `engine/tests/image_size.mjs`)
- [x] K118 Web の読み込みの進み具合 (`onProgress`) で、模型を届いたバイト数で進める (#235。大きさが分からない時は今までどおり個数。検査は `engine/tests/first_assets.mjs` と `engine/tests/web_boot`)
- [x] K119 Web で後から読む模型が描けるようになったことを `event_mesh_state` でゲームに知らせる (#236。全部を読んでから始める時と Mac・Windows には送らない。検査は `engine/tests/web_boot/later.cjs`)
- [x] K120 Web で後から読む模型を、`meshBundles` に書いた順に 2 本ずつ取りに行く (#237。始める前に読む分は今までどおり一度に取りに行く。検査は `engine/tests/first_assets.mjs` と `engine/tests/web_boot/later.cjs`)
- [x] K121 フレームごとに日の高さと方角を替える `set_sun` を Mac・Windows・Web に足す (#238。光・影・空・霞・映り込みが一緒に回り、沈むと滑らかに消える。呼ばない絵は変わらない。検査は `engine/tests/sun_path`、`--windows` で Windows 機も。Roblox は読まない)
- [x] K122 Web で `shade_style_compatibility_shadow()` と `shadow_near`・`canopy` を一緒に使うとシェーダーが作れず形が描かれないのと、光を受けない材質の霞が `set_env`・`set_sky` に従わないのを直す (検査は `engine/tests/look_mix`、`--windows` で Windows 機も)
