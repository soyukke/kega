# kega

kizu で書くミニゲーム用エンジン。OSS として共有する見本: kizu で 1 回書いたゲームが Web と Roblox の両方で同じに動くことを、
同梱のゲーム (最小の見本とテンプレートのハロー怪我、3D の見本の倍々ころころ) で見せる。どのゲームも両方のターゲットで同じ見た目まで揃える。

## 開発の運用

- kega は GitHub リポジトリ (`soyukke/kega`) で管理する。`main` がいつも検査の通る最新で、ルートのフォルダ (kega のルート) は `main` を出したまま、未 commit の変更を置かない (ゲームや別の作業がここを参照する)。
- kega を変える時は worktree を切る: `git worktree add ../kega-<話題> -b <話題> main` (kizu は `kugi sync` か、必要なら `ln -s ../kega/build/kizu ../kega-<話題>/build/kizu`・`KIZU=` で指す)。そこで作業して `./kega verify hello` と `./kega verify tilt` (触った所を使う外のゲームがあれば `./kega verify <ゲームのフォルダ>` も) を通し、commit する。ルートのフォルダで `git merge --no-ff <話題>` して、`git worktree remove ../kega-<話題>` と `git branch -d <話題>` で片付ける。1 つの worktree には 1 つの話題だけを入れ、作業を未 commit のまま何日も置かない (別の作業と食い違って、まとめる時に壊れる)。
- kega に入れるゲームは見本の hello と tilt だけ。ほかのゲームは kega の外 (例: `../game/<名前>`) に、そのゲームの git をルートにして置く。kega は submodule で `<ゲーム>/kega` に置き、commit を固定する (kega を編集していても、ゲームは決めたバージョンで build される)。コマンドはゲームのルートで `./kega/kega <コマンド> .`。
- ゲームが使う kega を上げるのは、新しい機能か修正が要る時: `git -C kega fetch origin && git -C kega checkout --detach origin/main` → `docs/changes.md` (ゲームの直しが要る変更) を前のバージョンから読む → `./kega/kega verify .` → `git add kega` して commit する (バージョンはゲームの commit に残る)。上げて落ちたら、ゲームを直すか、kega の側の問題なら issue にして、バージョンは元に戻す (`git submodule update`)。ほかのゲームは自分で上げるまで前のバージョンのままなので、1 つのゲームのための変更でほかのゲームは壊れない。
- 役割を分ける: ゲームを作るセッション (ゲームのフォルダで開く) は kega を直さず、issue を立てる。kega を作るセッション (kega のルートフォルダで開く) が issue を読んで作る。ゲームの事情を engine に混ぜないため (kega の側は issue だけを見て、ほかのゲームでも使える形にする) と、kega のルール (この AGENTS.md) が読まれるのは kega のフォルダで開いた時だけだから。下の手順の 1・3・5 がゲームの側、2・4 が kega の側。
- ゲームを作っていて kega に足りない物・直したい所が出た時の手順 (ゲームの側で回避しない。ゲームの中の `kega/` を直に編集しない):
  1. issue にする: `gh issue create -R soyukke/kega` (形は `.github/ISSUE_TEMPLATE/request.md`。何をしたいか・今どう困るか・ゲームに依存しない形の案・今の API を変えるか)。kega は公開リポジトリなので、issue・PR・kega のコード・docs・commit メッセージのどれにも未公開ゲームの名前やローカルの絶対パスを書かず、中立な例で書く (engine はゲームに依存しない。`leak-check` が見る)。
  2. kega 本体で worktree を切って作る (上の手順)。今の API を変える・消す時は `docs/changes.md` に 1 行書く。`./kega verify hello` と `./kega verify tilt` を通して commit する。
  3. main に入れる前にゲームで試す: ゲームのルートで `git -C kega fetch <kega worktree のパス> <話題> && git -C kega checkout --detach FETCH_HEAD` → `./kega/kega verify .`。この間、rules のステップの `kega-pin` だけは「main に無いバージョン」で落ちる (正しい。ほかが通ればよい)。足りなければ worktree で直して commit し、もう一度 fetch する。このバージョンのままゲームを commit しない。
  4. kega 本体で `git merge --no-ff <話題>` → `git push origin main` → worktree とブランチを片付け、issue を閉じる。
  5. ゲームで main のバージョンに固定し直す: `git -C kega fetch origin && git -C kega checkout --detach origin/main` → `./kega/kega verify .` が全部通る → `git add kega` とゲームの変更を commit する。
- `./kega verify` は、ゲームの中の kega が安全なバージョンかも確かめる (ルール `kega-pin`。`tools/pin_check.py`): 中の kega に未 commit の変更が無いこと、固定した commit が `origin/main` に入っていること。kega 本体と worktree では何もしない。

## 開発

- 作る・配信する・確かめるのは `./kega <コマンド> <ゲーム>` (kizu で書いたコマンド。`engine/cli`。ルートの `./kega` が build/kega に作って呼ぶ)。コマンドは `./kega` で一覧が出る:
  `new <名前>` / `build <ゲーム> [web|native|luau|roblox|mac|win]` / `run <ゲーム> [引数...]` (headless) / `serve` / `test` / `verify <ゲーム>` / `verify --fast <ゲーム>` / `verify --web <ゲーム>` (検査のループを参照) / `lint` (Roblox の host を luau-lsp で。`LUAU_LSP=<luau-lsp の dir>`) / `video <ゲーム> <面> <入力列> <出力.mp4>` / `states <ゲーム> [回数] [間]` / `check`。
  ゲームごとの違い (Luau に届かせる関数・テストの一覧・配信のポート) は `games/<ゲーム>/kega.json`。Roblox の host が呼ぶ関数 (new_app・app_event・app_frame・文言と音の表) は kega が足すので、`luau_roots` にはテストが呼ぶ関数などだけを書く。テストはどれも `<headless> <wasm の dir> <Luau の dir>` を受け取る (`.luau` のテストは build/luau で luau CLI で回す)。出すターゲットは `targets` (`web`・`roblox`・`mac`・`win`。無ければ全部) に書き、`roblox` が無いゲームは `test` と `verify` が Luau を作らず、`.luau` のテストを飛ばし、Luau の dir に `-` を渡す (hello の `app.mjs` が見本。native と wasm はいつも作る)。
- ハロー怪我 (`games/hello`) は最小の見本で、新しいゲームのテンプレート。`./kega new <名前>` がこれを `games/<名前>` に写し、名前 (`hello::`・`Hello`・`hello`) を置き換える (作り方は docs/guide.md)。テンプレートを変えたら `./kega verify hello` と、`./kega new` で作ったゲームが `verify` と lint を通るかを確かめる。
- 倍々ころころ (`games/tilt`) は 3D の見本。ボードを傾けてボールを転がし、倍率の穴に入れるとボールが増え (撃つのを待つボールはまとめて発射)、持っていたボールの最多に応じてボードが広がり穴が増える。ルールは `src/game/world.kizu` (固定の tick、60 tick で 1 秒)、描画は `draw.kizu` (ボードの上の物はボードの傾きで回す)。入力の列は「傾きが変わった tick と傾きの番号 (0..80)」で、共有の記号にそのまま収まる。`./kega run tilt bot 10` は ×10 を狙うボットで (数は狙う倍率の下限) 1 回遊び、入力の列と結果を出す (バランスを見る時に使う)。
- kizu は release のバージョンに固定する (今は v0.27.0。`engine/cli/src/main.kizu` の `kizu_version`)。`kugi sync` で固定版を導入し、`./kega check` で確かめる。PATH に無ければ `KIZU=<kizu の場所> ./kega ...`。`./kega` は渡された kizu を `KEGA_KIZU` に移し、`KIZU` を `tools/kizu` に向ける (呼ぶたびに別の TMPDIR、build は cache ごとに 1 本ずつ。kizu は同時の native build で一時 dir と cache を取り合う、kizu-lang/kizu#2132)。test のスクリプトはこの `KIZU` で kizu を呼ぶ。
- `./kega video <ゲーム> <面> <入力列> <出力.mp4>`: 入力列からプレイ動画を作る。Web 版の録画 (`?record`) をヘッドレスの Chrome で回す (`tools/video.py`。録画の受け取り先は `tools/record.py`)。画像は Web 版と同じで、同じ入力列からはバイトまで同じ mp4 になる。長い入力列は `VIDEO_TIMEOUT=<秒>` で待つ上限 (既定 600 秒) を延ばす。
- Mac: `./kega build <ゲーム> mac` で build/<ゲーム>.app (ad-hoc の署名、macOS 13 から) を作る。host は `engine/kizu/engine/mac_*.kizu` (kizu には相対 import が無いので engine の module の中。binding 層なので Luau には変換しない)。ゲームの側は `src/desktop/desktop.kizu` (文言の表を選んで App を回すだけ。アセット (フォント・効果音・メッシュ・画面に重ねる画像) は `Assets` の表にして `mac_use_assets` で渡す。場所は書かない: host がアセットのルート (.app は `Contents/Resources`、exe は隣の同名の `.pak`、headless は `build/<ゲーム>-assets`) の `fonts`・`audio`・`meshes`・`images` から読み、読めなければ run も shot も失敗する。音は `web/audio` の `<名前>.wav` か `.mp3`、画像は `web/images` の PNG で (言語で変える画像は同じ名前で `web/images/ja`・`web/images/en` に置くと、host はプレイヤーの言語の物を先に使う)、Web は browser の binding の `images` が `emit_images` で同じ表を渡す) と、main の「.app から起動されたら desktop::run」。フォントを同梱するゲームは `web/fonts` に置いて (ライセンスの全文は `web/licenses`。Mac は両方を `.app` に、Windows はフォントを `.pak` に、ライセンスを exe の隣に置く) `GameFont` をゲームの `game::font()` に 1 か所で書く (desktop は `Assets` に入れ、shot は `mac_shot`・`win_shot`、play は `play_use_assets`。Web は browser の binding の `font` が `emit_font` で渡し、host が `fonts/` から読む。`system_font()` なら既定のフォント)。メッシュ (`add_mesh`) を使うゲームは glb を `web/models` に置く: build が `tools/mesh.py` で `build/<ゲーム>-meshes` に焼き (.app には `Contents/Resources/meshes`)、desktop binding が `Assets` の表で読んで `mac_features` を `event_feature` で渡す (光と空の設定はゲームの `game::look()` に 1 か所で書き、desktop は `mac_use_look`・`win_use_look`、Web は browser の binding の `look` が `emit_look` で渡す)。ウィンドウを出さずに確かめるには `./kega run <ゲーム> shot <出力.raw|.png> <入力列> <tick>` (1280x720。言語は `KEGA_LANG=ja|en` で決める。.raw は BGRA で `ffmpeg -f rawvideo -pix_fmt bgra -s 1280x720` で画像にする)。動画のコマを続けて撮るのは `mac_shots_open`・`mac_shots_frame`・`mac_shots_close` (Windows は `win_shots_*`。準備を 1 回にする。.bgra に足すと ffmpeg に直に渡せる。hello の `clip` が見本)、ウィンドウで遊ぶのは `./kega run <ゲーム> window`。
- Windows: `./kega build <ゲーム> win` で `build/<ゲーム>-win/` に `<ゲーム>.exe` と `<ゲーム>.pak` を作る。配布・コピーは両方を同じフォルダに置き、`licenses/` があれば一緒に写す。署名は exe に行う。アセットは `tools/pack.py` が作る同名の pak を先に探し、無ければ exe の隣の個別フォルダから読む (開発用)。Mac から作るには llvm-mingw が要る (`LLVM_MINGW=<llvm-mingw の dir>`、無ければ build/toolchain/llvm-mingw-*)。exe をエクスプローラーで開くとウィンドウで遊ぶ (引数つきでコマンドから動かせば headless)。host は `engine/kizu/engine/win_*.kizu` (Win32 のウィンドウ・Direct3D 11 の 3D・GDI+ の 2D。Windows 10 から入っている DLL だけを呼ぶ。形・行列・文言の埋め方・PNG は mac_* と同じ物を使う)。ゲームの側は Mac と同じ `desktop.kizu` (OS ごとに分ける。アセットは `win_use_assets` で渡す。XAudio2 で鳴らすのは audio の `<名前>.wav` だけで、効果音の .mp3 は pak にも入れない) と、main の「エクスプローラーから開かれたら desktop::run」。`<ゲーム>.exe shot <出力.raw|.png> <入力列> <tick>` は WARP (CPU) で描くので、画面の無い ssh からも使える。
- 繰り返しの効果音: `loop_set(&var frame.sound, slot, id, gain, pitch)` (slot は 0..7、id は効果音の表の番号、gain・pitch は 1 が元のまま) で鳴らし続ける。毎フレーム描く所で呼び、呼ばれなかった slot と gain 0 は止まる (`loop_stop` でも)。host が大きさと高さを滑らかに寄せ、`effects_volume` とミュートに従い、録画・still・画像の作成の間は鳴らさない (Web・Mac・Windows・Roblox。tilt の転がる音が見本)。
- 全部の音の再生速度: `sound_speed(&var frame.sound, 速さ)` (0.25..2、既定 1。テープを遅く回すように高さも一緒に下がる) で、効果音・`loop_set` の音・BGM の全部の速さに掛ける (各音の pitch・BGM の rate とは掛け算)。今の状態として持つので変えるまで続き、毎フレーム呼んでよい。鳴っている音にもすぐ効き、host が `loop_set` と同じ速さで寄せるので、毎フレーム変えても切れない (スローやヒットストップに)。1 の時は音の指紋も今と同じ。動的 PCM には掛けない (Web・Mac・Windows・Roblox。検査は `engine/tests/sound_speed`、Windows 機は同じ所の `windows.py`。hello の T キーと右上のボタンで 0.45 と 1 を切り替えるのが見本)。
- コントローラーの振動: `rumble(&var frame.notes, pad, weak, strong, ms)` (pad は番号か `rumble_last_pad()` (-1)、弱い・強いモーターは 0..1、長さは 5000 ms まで) を出し、`rumble_stop` で止める (知らせ `note_rumble`。b は弱い × 10000 + 強い (0..1000))。同じフレームは最後の値で 1 回だけ送り、長さが切れたら host が止める。出せる host は `event_feature` に `feature_rumble` (2048) を入れる (Windows の XInput・Mac の GameController・Web の `vibrationActuator`・Roblox の HapticService。hello の壁にぶつかった時が見本)。
- 3D の画面の小さな絵: `photo(&var frame.notes, slot, width, height)` (知らせ `note_photo`。slot は 0..7、大きさは 1..1024 画素) で、そのフレームの 3D の画面 (重ねる 2D の前) を真ん中から width:height に切り抜いて縮め、枠に取っておく (起動の間だけ。撮り直すと上書き)。描くのは overlay の `image(o, key, x, y, w, h, photo_image(slot), color, alpha)` で、次のフレームから出る (撮っていない枠は描かない。headless の shot・layout は全部の枠を代わりの単色で描く)。撮れたかは `event_photo` (a 枠、b 0 撮れた・1 撮れなかった) で返り、撮れる host は `event_feature` に `feature_photo` (4096) を入れる (Mac・Windows・3D を描く Web。Roblox は失敗を返す。tilt のボードが広がるたびに撮って左下に並べるのが見本)。
- 2 つ目のカメラ: `add_view(&var frame.scene, slot, &eye, &target, fov, width, height)` (slot は 0..3、位置と見る先は m、fov は縦の画角 rad、大きさは 1..1024 画素) で、同じ場をそのフレームのうちに別のカメラで描き、overlay の `image(o, key, x, y, w, h, view_image(slot), color, alpha)` か `image_polygon` (角を切る) で描く (`set_turn` で傾く。overlay の順番どおりに前後の部品と重なる)。描くのは頼んだフレームだけで、頼まない枠は何も描かない。呼ばないフレームは今の絵と速さのまま。舞台の形で描いてから真ん中を width:height に切り抜いて縮める (fov は切り抜いた絵の縦の画角)。Mac・Windows・Web (3D を描くゲーム) と headless の shot で描き、描ける host は `event_feature` に `feature_view` (16384) を入れる (Roblox は描かない。検査は `engine/tests/view`。tilt のボードが広がった時の右上の寄りが見本)。
- 最大フレームレート: `max_fps(&var frame.notes, fps)` (知らせ `note_max_fps`。a は 1 秒に描く数の上限、0 = 制限なし。0 以下は 0、ほかは 10..1000 に寄せる) で、1 コマの最短の間隔を 1/fps 秒にする。host は替えるまで最後の値を守り、垂直同期はそのまま (更新頻度より速くはならない)。Mac・Windows は次のコマまで眠り、Web は requestAnimationFrame を間引く (`?record`・`?at`・`?verify` では何もしない)。守れる host は `event_feature` に `feature_max_fps` (8192) を入れる (Roblox と headless は何もしない。hello の設定が見本)。
- 場面の空と霞: `set_sky(&var frame.scene, &zenith, &horizon, fog_color, fog_near, fog_far)` (天頂・地平線は `Look` の `sky_zenith`・`sky_horizon` と同じ 0..1 の 3 つの数、霞は 0xRRGGBB と m) で、そのフレームの空と霞を替える。呼ばないフレームは `Look` に戻る (`set_env` と同じ)。ゆっくり移すのはゲームが毎フレーム補間して渡す (`blend3`・`blend_color`)。指数の霞の濃さは `set_fog_density(&var frame.scene, 濃さ)` (1/m。0 ならそのフレームは直線の霞。呼ばないフレームは `Look` の `fog_density`) で同じように替える。Web・Mac・Windows で同じに見え、Roblox は読まない (tilt のボードが広がるほど夕暮れになるのが見本。Web の映り込みの作り直し方は docs/code-notes.md)。
- ほかのエンジンの画面に合わせる 3D の設定: `Look` の `fog_density` (指数の霞。0 なら今の直線)・`fog_sky` (空に霞を掛ける割合)・`sky_ambient`・`sky_ambient_color`・`sky_reflect` (空から面に届く光と映り込みを別々に)・`glow_mode` (`glow_soft_light()` など。にじみを Godot の glow のように表示の色に重ねる。`glow_intensity`・`glow_bloom`・`glow_threshold`・`glow_scale` と、ぼかしの段 (1/2..1/128 の 7 段) ごとの重み `glow_levels` (既定 `{ 0, 0, 1, 0, 1, 0, 0 }`。広い段を上げると細い光から広くにじむ)・重みの和で割る `glow_normalize`・作り方 `glow_style` (既定 `glow_style_classic()`。`glow_style_godot()` なら Godot 4 と同じ作り方で、細い明るい線からも同じ届き方と色でにじむ)) と、直前に足したメッシュの鏡面反射の強さ `set_mesh_specular(&var frame.scene, 0..1)`・斜めから見た時の映り込みの強さ (フレネル) `set_mesh_fresnel(&var frame.scene, 0..1)` (呼ぶと specular は正面の反射だけに掛かる。呼ばなければ specular と同じ値で今と同じ絵)。直前に足した形 (`add_shape`) にも、粗さ `set_shape_roughness`・鏡面反射 `set_shape_specular`・フレネル `set_shape_fresnel` で同じように指定できる (`material_plain`・`material_metal`・`material_glass` の形だけ。呼ばなければ材質のままで今と同じ絵)。空から面に届く光とざらついた面の映り込みを、決め打ちの灰青色ではなくその時の空の色 (`sky_zenith`・`sky_horizon`・`sky_ground`、`set_sky` の色) から作るのは `Look` の `sky_source` を `sky_source_colors()` にする (既定は `sky_source_fixed()`)。Godot の ACES の白 (`tonemap_white`) は `Look` の `tonemap_white` (Godot と同じく ACES(1.8 × 白) で割る。0 なら割らない今の絵)、Godot 4 の Compatibility の描画 (`gl_compatibility`) と同じ仕上げ (10 bit の sRGB の値で作るにじみ・近い式の sRGB) は `post_style` を `post_style_compatibility()` にする (既定は `post_style_standard()`)。形とメッシュの面を Godot 4.6 の Compatibility の StandardMaterial3D と同じ式で照らす (Burley の拡散・Godot の GGX・環境光で弱まる映り込み・露出とトーンマップを掛けた空の映り込み・色の 3 次の式) のは `shade_style` を `shade_style_compatibility()` にし、日の鏡面反射の強さ (Godot の `light_specular`。DirectionalLight3D の既定は 1) は `sun_specular` (既定は `shade_style_standard()` と 1)。影を落とす DirectionalLight3D (Compatibility は日を別の pass で描き sRGB の値で足すので明るい) は `shade_style_compatibility_shadow()`、Godot の ProceduralSkyMaterial (Compatibility の式) は `Look` の `sky_style` を `sky_style_procedural()` にして地面の地平線の色と移り方を `sky_ground_horizon`・`sky_ground_curve` に書く。`post_style_compatibility()` の時の `saturation`・`contrast` は Godot の adjustment と同じ式。どれも既定の値なら今と同じ絵で、Web・Mac・Windows で同じ式 (Roblox は読まない。docs/code-notes.md)。Godot 4.6 の Forward+ と Compatibility で撮った絵 (Compatibility は光の当たる板と、ProceduralSky・にじみ・adjustment・霞・影を落とす日の野原の場面も) との撮り比べが `engine/tests/godot_look` (Godot の側を撮り直すのは同じ所の `shoot_godot.py`)。
- コードで作る形: 部品の形を kizu のコードで作り、メッシュとして `add_mesh` で描く (`engine/kizu/engine/mesh.kizu`。glb も DCC ツールも要らない)。ゲームは `game::mesh_data(番号, &var MeshData)` に番号ごとの形を書き、`game::look()` で `look.mesh_data = mesh_data; look.mesh_data_count = 数;` と 1 か所に登録する (番号は `Assets` の `meshes` と同じ 0..255 の表。glb の名前がある番号は glb が先)。形を足す関数は 4 つで、どれも今の `MeshData` に足す: 回転体 `mesh_lathe(m, &断面, 分割, 折り目)` (断面は (半径, 高さ) の折れ線で、下から上へ外側を右に見て並べる。半径 0 の点は極)・押し出し `mesh_extrude(m, &輪郭, 厚み, 面取り, 面取りの段, 折り目)` (輪郭は凹んでいてよい。厚みは +y へ。段が 1 なら平らな面取り、2 以上なら丸める)・先細りの角丸箱 `mesh_taper_box(m, &TaperBox)` (`taper_box(幅, 奥行き, 高さ)` で作り、`top_w`・`top_d`・`radius` (縦の辺の丸み)・`edge` (上下の縁の丸み)・`steps`・`shift_x`・`shift_z` (上面をずらす) を書き換える)・管 `mesh_tube(m, &経路, &断面, 折り目)` (経路の点の列に沿って断面を運ぶ。曲がり角は留め継ぎ)。輪郭と断面は `MeshOutline` (`new_outline`・`outline_point`・`outline_arc`・`outline_circle`・`outline_rect`。256 点まで)、経路は `MeshPath` (`new_path`・`path_point`)。折り目 (rad) より浅い角は滑らかな法線でつなぎ、深い角は辺を立てる。組み上げるのは `mesh_mark` で印を付けてから `mesh_move` (印から後ろを動かす・回す・拡大する) と `mesh_copy` (印の間の写しを足す)。材質は形ごとに 1 つ (`m.metallic`・`m.roughness`・`m.two_sided`。色は `add_mesh` の tint、照り返しは `set_mesh_specular`・`set_mesh_fresnel`)。地の色は `m.color` (0xRRGGBB。既定は白 0xFFFFFF): 光らせない時 (`add_mesh` の glow が 0) は tint に掛かり、光らせる時は tint が光る色だけになるので、`m.color` を暗くすると白い地が光る色を薄めない。面の中で色と粗さを変えるのは頂点ごとの係数で、形を足した後に `m.v[頂点 * 8 + 6]` (色) と `m.v[頂点 * 8 + 7]` (粗さ) を書く: 1 を足した値 (0 より下は 0) を、色 (地の色と光る色) と `m.roughness` (掛けた後に 0..1) に掛ける。0 が元のままで (形を足す関数はどれも 0 を書く)、-1 で黒・-0.3 で 3 割暗く・1 で 2 倍。頂点より細かい凹凸と粗さのむらは画素ごとの細部で付ける (画像は持たず、shader が物体の座標から雑音を計算する): `m.detail_scale` (1 m あたりの模様の数。0 なら付けない、既定)・`m.detail_bump` (法線を傾ける強さ)・`m.detail_rough` (粗さに足す幅。粒と筋は ± この値の中で揺らし、傷は傷の所だけ足す)・`m.detail_kind` (`detail_grain()` 粒 (ゆず肌)・`detail_streak()` 一方向の筋 (ヘアライン)・`detail_scratch()` まばらなまっすぐの傷)・`m.detail_axis` (筋が伸びる物体の軸。0 x・1 y・2 z、既定 1)。物体の座標なので、動かしても回しても模様は面に付いて回る。1 つの模様が 5 画素より小さくなる距離から薄れ、2 画素で消える (ちらつかせない) ので、見せたい距離で 1 つの模様が 4〜5 画素になる scale を選ぶ。目安は、1 画素が 0.5 mm になる寄りで、艶のある塗装が粒・scale 400・bump 0.04・rough 0.05 (`m.roughness` 0.12)、ヘアラインの金属が筋・scale 500・bump 0.15・rough 0.1 (`m.metallic` 1・`m.roughness` 0.3)、傷は scale 150・bump 0.5・rough 0.3。1 つの形は頂点 32768・三角 65536 までで、超えた部品は足さずに `m.lost` を数える。焼く段は無い: Mac・Windows は Look を受け取った時 (`mac_use_look`・`win_use_look`・shot)、Web は `emit_look` が、同じ関数を呼んで頂点をそのまま GPU に渡す (どの host も同じ頂点。形を変えてから headless の shot までは kizu の build と shot だけ)。Roblox は描かないので、`feature_mesh` が無い時の代わりの形 (`add_shape`) をゲームが出す (Luau では `mesh_data` は関数の名前の文字列になり、形を作る関数は変換しない)。検査は `engine/tests/mesh_shapes` (閉じた面・体積・native と wasm で同じ頂点) と `engine/tests/mesh_look` (Mac と Web の撮り比べ。3 枚目が細部)。片面の形と glb の部分 (doubleSided でない) は裏の面を描かず、両面の物は裏の面だけ法線を裏返して照らす (Web・Mac・Windows で同じ。検査は `engine/tests/far_hill`)。tilt のボードの四隅の置物が見本 (`games/tilt/src/game/models.kizu`)。
- 粒のまとまりの動き: `add_burst` の直後に `set_burst_motion(&var frame.scene, gravity, drag)` (上向きの加速 m/s²・空気の抵抗 1/秒)・`set_burst_floor(&var frame.scene, floor, bounce)` (床の高さ m・跳ね返りの割合、0 なら止まる)・`set_burst_blend(&var frame.scene, blend_add())` (足し算で重ねる) を呼ぶと、直前のまとまりに掛かる (呼ばなければ今の動き)。まとまりは 256 個・粒は全部で 4096 個までで、超えた数は `scene.bursts_lost` に出る (Web・Mac・Windows。Roblox は粒を描かない。検査は `engine/tests/burst_motion`)。
- 粒の筋と明るさ: `add_burst` の直後に `set_burst_streak(&var frame.scene, k, min_len, width)` (k 秒・min_len m・width m) を呼ぶと、直前のまとまりの粒を球ではなく今の速さの向きに伸ばした細い筋で描く (火花。長さ max(min_len, |v| × k)、向きは v (重力・抵抗・床を効かせた後の速度)、粒の今の位置が真ん中、太さ width、濃さは残りの寿命の割合。width 0 なら今の玉)。`set_burst_glow(&var frame.scene, glow)` (0..15) は直前のまとまりの線形の色を 1 + glow 倍にし、1 を越えた分は白へ寄ってにじむ (`set_burst_blend(blend_add())` と組む)。呼ばなければ今の絵と指紋のまま (Web・Mac・Windows と headless の shot で同じ形。Roblox は粒を描かない。検査は `engine/tests/burst_streak`、`--windows` で Windows 機も。tilt の穴に入ったボールの火花が見本)。
- メッシュの光の殻: `add_mesh` の直後に `set_mesh_aura(&var frame.scene, color, strength, width, mode, blend, time)` (色は 0xRRGGBB、強さ 0..4、幅 0..10 m、模様 `aura_plain()`・`aura_sparkle()`・`aura_flame()`・`aura_flash()`・`aura_rainbow()`、重ね方 `blend_normal()`・`blend_add()`、秒はゲームが tick から渡す) で、直前のメッシュをもう 1 度、法線の向きへ幅 (カメラから 15 m で 1 倍。0.1..1.5 倍に寄せ、秒と高さで ±2 割ふくらむ) だけ膨らませ、視線の奥へ 0.4 m ずらした殻の裏の面だけ、光を受けずに重ねる (濃さは |法線・視線|^1.6 × 強さ。輪郭の外へ薄れる光の縁になる。暗い殻は普通の重ね方で)。1 つのメッシュに 2 つまで (内と外で設定を変えて重ねる)、全部で `max_auras()` (256) までで、超えた数は `scene.auras_lost`。模様はメッシュの座標に `add_mesh` の scale を掛けた m と秒だけで決まる (cm で作って scale 0.01 で置いても m の模様) (Web・Mac・Windows と headless の shot で同じ式。Roblox は描かない。検査は `engine/tests/mesh_aura`)。
- メッシュの変形 (モーフターゲット): glb にモーフターゲット (シェイプキー。最大 `max_mesh_morphs()` = 8 個、`POSITION` と任意で `NORMAL` の差分) を入れておくと、`tools/mesh.py` が `.mesh` (KMSH v2。ターゲット無しの glb は今までどおり v1) に焼き、`add_mesh` の直後に `set_mesh_morph(&var frame.scene, target, weight)` (`target` は 0..7、`weight` は重み) を呼んで直前のメッシュを頂点単位で滑らかに変形させる (影と光の殻も変形後に合わせる)。1 フレームに全部で `max_morphs()` (512) 個までで、超えた数は `scene.morphs_lost` (Web・Mac・Windows と headless の shot で同じ式。Roblox は読まない)。
- 形の足し算: `add_shape` の直後に `set_shape_blend(&var frame.scene, blend_add())` (既定 `blend_normal()`) を呼ぶと、直前の形を光を受けず・奥行きを書かず・両面で描き、色 × alpha を下に見える色に足す (粒の `puff_add` と同じ重ね方で、形はそのままなので、地面やメッシュに沈んだ玉は曲線で切れる。重なると明るくなり、影は落とさない)。Web・Mac・Windows と headless の shot で同じ絵 (Roblox は普通に描く。検査は `engine/tests/shape_blend`、Compatibility の Look の上は `engine/tests/shape_add_look`)。
- 解析水面: `engine/kizu/engine/water.kizu` の `Water` (`water_lagoon()`・`water_ocean()`・`water_river()`・`water_pond()`) を `add_water(&var frame.scene, w)` で置き (最大 `max_waters()` = 4 面)、`WaterRipples` (最大 `max_water_ripples()` = 16 枠の O(1) リングバッファ、`add_water_ripple`・`add_water_ripple_ex`) を `set_water_ripples(&var frame.scene, ripples)` で、岩・島・杭などの岸辺・障害物を `add_water_obstacle(&var frame.scene, x, z, radius, slope)` (最大 `max_water_obstacles()` = 16 個) で渡す。6 層トロコイド/Gerstner 解析波 + 2 オクターブ微細さざ波・Schlick フレネル空/雲鏡面反射・Beer-Lambert 水深吸収と波峰 SSS・Snell 水底屈折と 2 層色分散 Voronoi コースティクス・ソフトクランプ GGX 太陽煌めき・岸辺/障害物/波峰/着水の白泡を単一パス (追加レンダーターゲット 0) で Web・Mac・Windows に同一式で描く。`water_sample`・`water_height`・`water_normal`・`water_depth_at`・`water_depth_with_obstacles` で CPU/ロジック側 (native・wasm・Luau) からも GPU と同一の波高・法線を決定的に評価できる (Roblox は描かない。検査は `engine/tests/water_unit.py` と `engine/tests/water_look`)。
- プロシージャル流体爆発＆渦輪黒煙 VFX: `add_puffs` の直後に `set_puff_volumetric(&var frame.scene, strength, soft_depth)`・`set_puff_fireball(&var frame.scene, heat, cool, core_power, core_radius)`・`set_puff_vortex(&var frame.scene, vortex)` で、ワールド空間連続 3D Inverted-Worley + 2 段カール移流 Domain Warping による脱球体・沸騰流体ライティング、内部火球 Beer-Lambert 透過逆光・黒体放射 (3500K→1800K→900K→煤) 遷移・ソフトパーティクル深度差フェード・解析的非圧縮「浮力渦輪＋3D Curl Noise」流体軌道と渦度回転・シア変形を有効化できる (呼ばない既存の `add_puffs` は 100% 後方互換)。`engine/kizu/engine/explosion.kizu` の `Explosion` (`explosion_default()`・`explosion_small()`・`explosion_large()`) と `add_explosion(&var frame.scene, exp, x, y, z, age, seed)` で流体黒煙・地面スカート・白熱火炎コア・衝撃波リング・瞬間閃光ライト・火花ストリークを 1 発で組め、`add_smoke_plume` で連続渦巻き上昇黒煙柱も出せる。テクスチャ 0 枚・ボクセル/レイマーチング不要で Web・Mac・Windows 同一式 (Roblox は描かない。検査は `engine/tests/explosion_vfx`)。
- 空間歪み衝撃波 (屈折・色収差・深度マスク): `add_shockwave(&var frame.scene, x, y, z, radius, width, strength)` (最大 `max_shockwaves()` = 8 個。位置・半径・帯の太さは m、`strength` は -1..1 で正は外向きの爆発衝撃波、負は内向きの吸い込み歪み) で、3D 描画後のポスト処理 (`optics` パス、2D overlay の前) に空間屈折波を重ねる。直後に `set_shockwave_style(&var frame.scene, chroma, roughness, phase)` (RGB 色収差 0..2・角度方向の 3 オクターブ乱流揺らぎ 0..1・時間/シード位相。既定 0.35 / 0.25 / 0)、`set_shockwave_tint(&var frame.scene, color, glow)` (波峰の鋭いコースティクス光彩 0..2。既定 0 = 純粋な空間歪みのみ)、`set_shockwave_depth(&var frame.scene, mask)` (波より手前の物体を歪めない深度マスク 0..1。既定 1) を付けられる。呼ばないフレームはポスト処理の追加負荷なし。Web・Mac・Windows 同一式 (Roblox は描かない。検査は `engine/tests/shockwave`)。
- 3D の縁をならす MSAA の倍率: `Look` の `msaa` (1 = なし・2・4・8。既定は 4)。間の数はその下の倍率に (3 → 2、16 → 8)、GPU が描けない倍率はさらに半分ずつ下げる (Apple の GPU は 8 が無く 4、Web は描画先の形式が持つ倍率。Chrome の SwiftShader (動画) は 4 だけ)。Mac・Windows・Web と headless の shot が同じ倍率で描く (Roblox は読まない)。4K の全画面では 2 にすると描画先の VRAM がほぼ半分になる。
- 絵を網で歪める: `set_warp(o, i, cols, rows, offsets)` (cols・rows は 1..16、`offsets` は f64 の列で頂点 (c, r) の dx・dy が `offsets[(r * (cols + 1) + c) * 2]` とその次。単位は overlay の単位) で、絵 (`set_part` で切った所) を cols × rows に等分した格子の頂点をずらして描く (升は 2 つの三角形、uv は等分のまま。継ぎ目は出ない)。歪めた絵を `set_flip` が反転し `set_turn` が回す。ずらす量は共有の `arg_*` の表に積むので Overlay は大きくならず、全部 0 なら何も積まずに今の絵と同じ。Mac・Windows・Web と headless の shot で同じ絵 (Roblox は絵を描かない。Windows は CPU で塗る。検査は `engine/tests/image_warp`、置き場と重さは docs/code-notes.md)。
- 正距円筒 360° パノラマ背景: `draw_panorama(o, key, x, y, w, h, spec, color, alpha)` (`overlay_panorama()` = 10。`spec` は `panorama_spec(band_image)` で作る `PanoramaSpec`: `band_image`・任意の天井/床キャップ `top_cap_image` / `bottom_cap_image` (-1 で無し)・カメラ `yaw` / `pitch` / `roll` / `fov` (rad)・帯の縦画角 `vertical_fov_deg` (既定 90°、1..180° で全天 180° も対応)・キャップの画角 `cap_fov_deg` (0 は `180 - vertical_fov_deg` 自動)・継ぎ目フェザー幅 `cap_blend_deg`・明度 `brightness`) で、中心 (x, y)・大きさ (w, h) の矩形内に GPU フラグメントシェーダで透視投影の正距円筒パノラマを直接描く (水平 360° シームレスラップ・直線保持・エッジ折れなし、`set_clip`・`set_blend`・`alpha`・tint 対応)。引数は共有の `arg_*` に 4 枠 (`arg_kind_panorama()` = 10、1e-6 精度) 積むので Overlay は大きくならず、Web は独立した軽量 WebGL シェーダ (`engine/web/panorama.js`。`scene: false` でも three.js 不要)、Mac は Metal (`ov_pano_fragment`、studio は CoreGraphics)、Windows は先頭の背景パノラマを Direct3D 11 (`pano_fragment`)・途中差し込みは CPU で描く (Roblox は描かない。検査と計測は `engine/tests/panorama`、設計詳細は docs/code-notes.md)。
- 字を縦と横で別々に伸び縮みさせる: `set_text_scale(o, i, sx, sy)` (既定 1, 1。0..30、どちらかが 0 なら描かない) で、字を揃えの点を中心に、回転の後で横 sx・縦 sy 倍に描く (入る幅で縮める・折り返しは倍率の前に決める。縁取りと影も伸びる)。`measure_text` は sx を掛けた幅。Web・Mac・Windows と headless の shot で同じ絵 (Roblox は読まない。hello のクリアの見出しが見本)。
- 毎コマ大きさが変わる字を絵の拡大・縮小で: `set_text_picture(o, i, base)` (base は 1..256、0 で戻す) で、字を決めた大きさ base で一度塗った絵 (縁取り・影・文の中の値も込み) にして、毎コマ今の大きさ (`text` の size) へ拡大・縮小して写す (3D の場所に付けた札の字が、カメラが寄って毎コマ大きくなる時)。縁取り (`set_stroke`)・影 (`set_shadow`)・入る幅 (`set_width`・`set_wrap`) は base の時の値で書き、絵ごと伸び縮みする。色・文が同じなら位置・大きさ・回転・濃さ・`set_text_scale` を毎コマ変えても塗り直さない。濃さは絵の全体に掛ける (縁取りの下に字が透けない)。縮める時は 2x2 の平均で縮めた段から、拡大は base の絵から bilinear で写すので、base より大きいとぼけ、小さいと字の縁が少しにじむ。Web・Mac・Windows で同じ作り (Roblox は絵にせず、同じ大きさと縁取りの太さで描く。検査は `engine/tests/text_picture`、Windows の速さは `engine/tests/overlay_motion` の `--scene picture`)。
- 文を真ん中で 2 行に: `set_break_middle(o, i)` で、埋めた後の文を真ん中 (字数。幅の広い字は 2) にいちばん近い区切り (空白・「、」・「，」) で 2 行にする (空白は消し、読点は 1 行目に残す。端の区切りしか無い・区切りが無い・改行がある文は 1 行のまま。埋めた値の中では分けない。`set_wrap` と重ねてよい)。`measure_text` は分けた後の長い方の行の幅。Mac・Windows・Web と headless で同じ所で分ける (Roblox は分けない。検査は `engine/tests/middle_break`)。
- 行の送り: `set_wrap` で折り返す文と改行のある文の、1 行目の頭から 2 行目の頭までの距離を `set_line_step(o, i, 送り)` (舞台の単位。`text` の size と同じ) で決める (0 以下で戻す)。指定が無い文は今と同じ size × 1.1。縦の真ん中は今と同じく行の塊の真ん中。値は今の size との比で持つので、後で `set_size` で大きさを替える・入る幅で縮める・`set_text_picture` で拡大・縮小すると送りも同じ割合で変わる。`measure_text` の幅は変わらない。Mac・Windows・Web と headless の shot・layout で同じ (Roblox は読まない。検査は `engine/tests/line_step`、`--windows` で Windows 機も)。
- 折り返し方・行の切り詰め・行の数: `set_wrap_mode(o, i, 分け方)` で `set_wrap` の字の分け方を選ぶ (`wrap_standard()` 0 は今と同じ、`wrap_spaces()` 1 は ASCII の空白でだけ分け、空白の無い長い語 (続いた日本語) は箱を越えて 1 行に並べる、`wrap_spaces_split()` 2 は空白で分け、1 語だけで箱に入らない時だけその語を書記素で分ける)。`set_line_trim(o, i)` は各行のうち箱の幅 (`set_wrap`・`set_width` の幅) に字全体が入る所までだけを描く (字の途中で切らず、入らない字から後は描かない。小さくしない)。`measure_lines(&w, o, i)` は、その字を今の分け方・幅・大きさで並べた時の行の数 (`TextWidths` が届く前は 0)。分け方 1・2 と切り詰める字は、host が書体の ASCII の送り幅 (ほかの字は見積もり) の整数で行を決めるので、Mac・Windows・Web で同じ行になり `measure_lines` と合う (分け方 0 のままの字は今と同じく host が書体で測って折るので、`measure_lines` は見積もり)。`set_line_step`・`set_clip`・`set_break_middle`・`set_text_picture` と一緒に使える (Roblox は今の折り返しで描き、`measure_lines` は見積もり。検査は `engine/tests/wrap_mode`、`--windows` で Windows 機も。決め方は docs/code-notes.md)。
- 文の中のルビ: overlay の文言に `{ruby:<親>:<読み>}` (例 `{ruby:冒険:ぼうけん}`。親・読みとも空でなく、中に `{`・`}`・改行を含まず 256 バイト以内) を書くと、1 つの分割不可の塊 (幅 `max(親の幅, 読みの幅 × 0.30)`) として扱い、親の上に 0.30 倍の大きさ・同じ色と書体・比例縮小した縁取り (`0.38` 倍) で読みを中央揃えで描く。揃え・`set_width`・`set_wrap`・`set_wrap_mode`・`set_line_trim`・`set_break_middle`・`set_text_picture` に追従し、Mac・Windows・Web で同じ位置に描く (Roblox は親文字だけに落とす。ルビ無しの文は変わらない。検査は `engine/tests/inline_ruby` と `engine/tests/text_width.py`。決め方は docs/code-notes.md)。
- 今の日時: host が `event_now` (34。a UNIX 時刻の秒、b 地域の時差の分) を遊ぶ間だけ秒が変わるたびに送る (Mac・Windows・Web・Roblox。headless と Web の `?record`・`?at`・`?verify` では送らない)。ゲームは `WallClock` (`wall_clock_event`) に持ち、`civil_time` で年月日と時分にして画面に出すだけに使う (遊びの計算と入力の列に入れない。hello のタイトルの右下が見本)。
- 字を先に作る: 出す前の字を `prepare_text(o, i)` で渡すと (描かない)、Windows の host が手の空いた時 (1 コマ 0.5 ms まで) にその形と 1 字の被覆を作っておき、出すコマの引っかかりを無くす (位置・大きさ・縁取りなどを出す時と同じにする。ほかの host は描かない部品として飛ばす。`engine/tests/overlay_motion` の `--scene prepare` が見本)。
- overlay の加算: `set_blend(o, i, blend_add())` (既定 `blend_normal()`) で、部品の色 × alpha を下に見える色 (先に描いた 2D と 3D の画面) に足す。後の普通の部品はその光も覆う。Mac・Windows は 2D の絵の色だけを足して alpha を変えず、Web は光だけの canvas を `plus-lighter` で重ねる (Roblox は普通に描く。検査は `engine/tests/blend`)。
- App はその場で作る: ゲームの `init_app(&var App, avatar)` が全部の field を書き (Frame は `reset_frame`)、`new_app` は 0 の App に `init_app` を呼ぶだけ。browser の `app_new` は `heap_zeroed` の領域に `init_app` で作る (kizu の wasm は値を返す時に大きな一時領域を重ねて取り、大きな App では shadow stack の 8MB を超える。#120)。`verify` の予算 `wasm_stack_kb` が `--opt` の wasm の export ごとの最も深い stack を見て (`tools/wasm_stack.py`)、`engine/tests/wasm_stack` が 2MB の配列を持つ App を wasm で回す。
- Web で後から読む模型と音: `web/main.js` の `start` に `first: { meshes: [名前], sounds: [名前] }` (音は manifest の名前か曲の名前) を書くと、その種類は書いた物だけを読んでから始め、残りは最初のコマの後に裏で読む (書かない種類は今まで通り全部を先に)。読み終わる前の物は描かない・鳴らさない (効果音は捨て、ループと曲は読めた時から)。ロジックには届かないので結果は変わらず、`?record`・`?at`・`?verify` は全部を読んでから始める。`verify --web` の `web_first_load_mb` は裏の分を数えず、全部読み終わるかと、最初のコマより前に取りに行かないかを見る (tilt の転がる音が見本。docs/code-notes.md)。
- コマごとの時間: 環境変数 `KEGA_FRAME_TIMES=<ファイル>` で起動すると、Windows の host がコマごとの時間を所ごと (待つ・入力・ゲーム・2D の塗りと部品の種類ごとの時間と数・GPU へ写す・3D の命令・表示を待つ) に 1 行ずつ書き、`python3 tools/frame_times.py <ファイル>` が重いコマの内訳をまとめる (付けなければ今と同じ。形と、Mac・Web に無い理由は docs/code-notes.md。Windows 機では `engine/tests/overlay_motion/run.py --times <ファイル>`)。
- 舞台を描く画素: host が `event_stage_pixels` (36。a 幅・b 高さ。高さ 1000 の単位が b 画素) を始めた時と変わった時に送る (Mac は point × backingScale、Windows は DPI の拡大を掛けた画素、Web は重ねる 2D の canvas、`?record`・`?verify` は録画の大きさ。Roblox は ViewportSize)。headless の binding は使うゲームだけが shot の大きさ (`stage_pixels_width()`・`stage_pixels_height()`) を送る。`./kega play` の `pixels <幅> <高さ>` で記録に足す (検査は `engine/tests/stage_pixels`。窓でなく舞台にした理由は docs/code-notes.md)。
- 全画面: ゲームが知らせ `note_fullscreen` で替え、host は今の形を `event_fullscreen` で返す (Mac・Windows・Web。hello の F キーが見本)。
- メニュー: タイトル・設定・確認は engine の `menu.kizu` (`Menu` に項目 (ボタン・選ぶ・数・オンオフ) を足し、`menu_event`・`menu_frame` で入力を、`menu_draw`・`modal` で描く。キー・ゲームパッド・マウスのどれでも動く)。hello の `screens.kizu` が見本 (タイトル・設定・Esc の一時停止・終了の確認)。効果音全体の大きさは `effects_volume`、終了は `note_quit`、ウィンドウの大きさは `note_window_size` (どちらも Mac・Windows だけ。できる host は `event_feature` に `feature_quit`・`feature_window_size` を入れて送り、今の大きさは `event_window_size` で返す)。
- 言語: 番号は engine が決める (`languages.kizu`。ja 1・en 2・zh-CN 3 … vi 16)。ゲームが知らせ `note_language` で替え、host は今の言語を `event_language` で返す (hello の L キーと設定の画面が見本)。文言は wasm に焼く表 (`GameTexts` の key・ja・en。`game::texts()` に 1 か所で書く) と、言語ごとのファイル `web/texts/<言語コード>.txt` (「key=文」の行) で、host はファイルがある言語と焼いた日本語・英語から選ぶ (無い文言は英語に落ちる)。大きな表は ja・en を空にして key だけ焼き、全部ファイルに置けば wasm に入らない。言語ごとの書体は `GameTexts` の `font` (言語の番号 → `GameFont`。`same_font` ならゲームの書体)。Mac・Windows は `mac_use_texts`・`win_use_texts`、shot・layout・play は `system_words` (`KEGA_LANG` か OS の言語) で作る `Words` を `*_words` の関数に渡し、Web は browser の binding の `texts` が `emit_texts`、`language_fonts` が `emit_language_fonts` で渡す。Roblox は build がファイルをゲームのモジュールの `text_files` に入れる。
- 書体を 2 つ以上と字の幅: `Assets` の `fonts(番号, 言語)`・`font_count` に番号 1 から書体 (見出し用など。言語ごとに替えてよい) を書き、字ごとに `set_font(o, i, 番号)` で選ぶ (0 は今までの書体。Web は browser の `font` で `emit_more_fonts` も呼ぶ)。字の幅は、App に `TextWidths` を持って `app_event` で `measure_event` に渡し、`text_width`・`measure_text`・`fit_size` で測る (headless の shot などは `measure_widths`)。host が書体のファイルの送り幅・合字・字詰めから同じ整数を作るので Mac・Windows・Web・headless で同じ幅になる (同梱しない書体と Roblox は見積もり。hello に配線、使い方と制限は docs/code-notes.md)。
- ゲームパッド: どの host も毎フレーム読み、変わった所を `event_pad_down`・`event_pad_up`・`event_pad_axis`・`event_pad_connect` で渡す (番号は Web の Gamepad API の standard mapping。`input.kizu`)。Mac は GameController、Windows は XInput (Steam Input が他のパッドを XInput に変えて渡す)、Web は Gamepad API、Roblox は UserInputService。Mac と Windows の差分は `pads.kizu` が作り、Web と Roblox は同じ規則を host に書く。
- AI に遊ばせて確かめるのは `./kega play <ゲーム> <記録> [動き...]` (`engine/kizu/engine/mac_play.kizu`。ゲームの側は desktop の `play`)。ウィンドウの host と同じ入力を記録に足して、呼ぶたびに最初から流し直し、`shot <出力.png>` で画面、`text` で画面の文字を出す。呼ばない間は時間が進まないので、考えている間は止まっている。動きは `new`・`type <キー>` (`<CR>` `<Esc>` など)・`gap <フレーム>`・`wait <フレーム|秒s>`・`button <番号>`・`pad <番号>` (ゲームパッドのボタン)・`pixels <幅> <高さ>` (舞台を描く画素)。kizu のコードが headless より新しい時だけ作り直す。
- 開発ウィンドウ (`./kega run <ゲーム> window`。`engine/kizu/engine/studio.kizu`): Godot のように舞台を真ん中に置き、左に状態の図、右に inspector、下に timeline を並べる (1 つのウィンドウなので、キーはいつもゲームに届き、ツールはマウスで触る。.app では開かない)。host は `open_mac_studio`・`mac_begin_studio`・`mac_draw_studio` (舞台は `studio_layout` が置き、パネルのボタンを押すと event_button の a を `viewer_button_base()` + 番号、b c を押した位置にする)。ゲームの desktop binding はパネルのボタンを `studio_click` に回し、止める・進める・戻す・tick へ動く・値を変える・始める・残すを App にさせる (入力の列を開始点から流し直す。戻しても先の入力は残し、遊び続けるとその tick で流れ、打つと捨てる)。
  - 状態の図: headless の `states` と同じステートマシン (`engine/kizu/engine/states.kizu`。行を出さない `new_quiet_states`) を毎フレーム見て、今のシーンに関わるステートマシンだけを、状態を楕円に並べ通った矢印で描く (今いる状態は光らせ、入った状態ははっきり、まだの状態は薄く)。状態を押すと、今の回で初めて入った tick へ動く。ボードを流し直した時は `states_adopt` (戻りを数えない)、その先が別の流れになった時は `states_forget`。
  - timeline: 止める・1 tick / 1 秒進める・戻すのボタンと、押す・引くとその tick へ動くスライダー。スライダーには状態が移り変わったマーカーをステートマシンの色で付ける。
  - inspector: run のページは今の状態の行 (`viewer_add`。文言の表を通さずそのまま描く) と調整する値、start point のページは開始点の editor (`engine/kizu/engine/editor.kizu`)。ゲームは項目 (`editor_number`・`editor_choice`・`editor_set`、遊びながら変える値は `editor_param`。run のページの [-] [+] の行にもなる) を並べ、毎フレーム今の開始点を項目の値に入れる。editor は値から開始点の文字 (「名前=値」を ; で区切る) を作り、読むのはゲームの CLI と同じ読み手なので、ウィンドウで作った開始点は headless にそのまま渡せる。項目を押すと止めたままその開始点のボードを見せ、start で始める。save は今の回 (開始点:入力列 tick) を 1 行で書き足す (`viewer_keep`)。開始点を渡さずに開くと start point のページで始まる。
- 状態の移り変わりを俯瞰するのは `./kega states <ゲーム> [回数] [間]` (`tools/states.py`)。ゲームの headless の `states` がボットで何回か遊び、見たいステートマシン (画面の段階・シーンなど) の移り変わりを `engine/kizu/engine/states.kizu` で行に出す (ゲームが書くのは、ステートマシンと状態の名前・入れ子 (`states_parent`)・毎回の今の状態の番号だけ。ボードを作り直す所 (新しい回・リプレイの始め) は `states_restart` で、戻りを数えない)。ページはいちばん上に俯瞰の図 (子のステートマシンを親の状態の箱の中に入れ子で描く)、その下にステートマシンごとの図 (矢印にきっかけと回数。一度も入らなかった状態は点線、● は回の始め) と、状態ごとに初めて入った時の画面 (headless の `shot`)、いちばん下にその画面の四隅 (HUD の置き場) を 1.5 倍で、build/<ゲーム>-states/index.html に並べる。hello (テンプレート) は種で決まる乱数で打つボットで、`./kega new` で作ったゲームにも最初から入る。
- Roblox: `./kega build <ゲーム> roblox` で place (build/<ゲーム>.rbxlx) を作り、Studio で開いて Play する。`./kega lint <ゲーム>` で host を検査する (問題があれば失敗する。Studio 無しで確かめられる保存のテスト `engine/roblox/tests` も回す)。保存は `engine/roblox/src/Save.luau` が DataStore に残す (ゲームの server が `Save.serve(<名前>)` を呼ぶ。DataStore を Studio で試すには place を公開して API の利用を許す)。Web の録画が決定的かは、配信して `?verify#<面>:<入力列>` を開くと、同じ流れを 2 回描いたピクセルを比べて title に出す。
- host はゲームに依存しない: Web は `engine/web` (`./kega build <ゲーム>` が `games/<ゲーム>/web/engine` に写す)、Roblox は `engine/roblox/src` (place の ReplicatedStorage.Engine)。ゲームの側に残すのは、その host にしか無いこと (例: `web/main.js` のフォントや SNS への共有、`roblox/src` のアバターと server) と、そのゲームだけの見た目の部品 (モデル・マテリアル・合成する音。Web は `start` の `models`・`materials`・`level`、Roblox は `Host.run` の `options.models`・`options.materials`。Roblox だけ言い方を変える文言は `options.texts`) だけ。engine の 3D は箱・ボール・円柱・輪・ライト・カメラと汎用のマテリアル (無地・金属・ガラス・発光) に留め、特定のゲームの物 (乗り物・街のマテリアルなど) は入れない。
- `games/<名前>/` が 1 ゲーム = 1 kizu package。ゲームに依存しない kizu のコード (入力・1 フレームの出力の形・カメラの投影・文章) は `engine/kizu/engine/` にあり、各ゲームの kizu.toml の `[modules] paths` に足して `<ゲーム>::engine` として使う。
- ゲームは kega の外にも置ける: ゲームの git をルートにして、バージョンを決めた kega を中に置く (git submodule。例: `<ゲーム>/kega`)。kega を編集していても、ゲームは決めたバージョンで build される。コマンドにはゲームのフォルダを渡す (`./kega/kega verify .`。`/` を含むか `.`・`..` ならフォルダで、ほかは `games/` の下の名前。ゲームの名前は `kizu.toml` のパッケージ名で、フォルダの名前は問わない)。ツール (`tools/verify.py`・`tla.py`・`states.py`) も `<ゲーム>` にフォルダを受ける (`tools/games.py`)。ゲームの側は kega の場所を相対で指す (kizu.toml の `paths` の `kega/engine/kizu`、テストの import、Roblox の project)。作った物は中に置いた kega の `build/` にできる。kega を上げるのは submodule を進める 1 commit。`new` が作るのは `games/` の下だけ。
- ゲーム作りのノウハウ (遊びの設計・演出・共有・音・見た目・手順) は非公開で、別の git (`../game-knowhow`) にあり、`docs/knowhow/` に symlink で置く (git には入れない)。一番上はゲーム全般、`kega/` は kega 固有。手元にあれば、新しいゲームを作る前に読み、作って分かったことはそこへ書き足して game-knowhow で commit する。公開するもの (README・ADR・コード・commit メッセージ) にはその中身を書かない。
- 検査のループ: 反復開発中は `./kega verify --fast <ゲーム>` (`./kega verify-fast <ゲーム>` または `KEGA_VERIFY_FAST=1` でも同じ) で `wasm-opt -Oz` や重い全数検査を省き、ビルド・高速ルール・`test`・`replays`・`assets` を素早く回せる。コミット前には `./kega verify <ゲーム>` を流す。固定したバージョン・ルール・test (Node/Wasm と native の比較を含む)・予算・アセット (headless の `assets`。git に入れない素材は `verify.json` の `assets_make` に作るコマンドを書く)・字の縦の位置 (headless の `card`。`tools/text_card.py`)・字と画像の重なりとはみ出し (headless の `layout`。`tools/layout.py`)・状態・固定リプレイ・TLA+・MBT・バランスなど、実ブラウザを使わない検査を回す。どれかが落ちても残りも流す。外部ゲームで submodule の `kega` に未 commit 変更が無い時は、`kega-pin` とゲーム向けルールを実行し、`kega` 本体の自己テストはスキップする (`--full` または `KEGA_VERIFY_ENGINE=1` で強制実行)。
- Web のリリース前は `./kega verify --web <ゲーム>` (`./kega verify-web <ゲーム>` または `KEGA_VERIFY_WEB=1 ./kega verify <ゲーム>` でも同じ) を流す。普段の検査に加え、Chrome と `kugi.toml` / `kugi.lock` で固定した Playwright WebKit で指の操作を 10 秒試す (`tools/touch_run.py`)。Chrome で初回読み込みの予算 (`web_first_load_mb`) と `engine/card.html` の字の位置も測り、ブラウザを使うルールも回す。Safari も試す時は `KEGA_WEBKIT=1` を足す (窓が出る。初回に `sudo safaridriver --enable` が要る)。
- ミスを見つけたら直すだけで終わらせず、検査できるものはルールか予算にする。ルールは `engine/rules/<id>.json` (どのゲームにも) か `games/<ゲーム>/rules/<id>.json` (そのゲームだけ) に 1 ファイルで足す (`kind` は `pattern`・`fmt`・`generated`・`command`・`ir-reach`・`comments`。`command` はゲームのフォルダで流し、kega のルートで流す物は `root` を `kega` にする。実ブラウザ専用の `command` は `browser` を `required` にし、`--no-web` で実ブラウザを使わない部分を実行できるものは `optional` にする。`pattern` には落ちる例 `bad` と通る例 `good` を書く。形は `tools/verify.py` の先頭)。予算と、ルールごとの除外は `games/<ゲーム>/verify.json`。
- でたらめな入力: ゲームの headless に `checks` があれば `./kega test` から流す。落ちる・固まる・不変条件が破れるなどを見つけたら `python3 tools/shrink.py <headless> [回数]` で入力の列を縮めて直し、見つかった手順ではなく、その種類を防ぐ不変条件を足す。
- コードから読むステートマシン: 状態を enum、遷移を純粋な関数で書くと、headless の `machines` が `std::machine` で表を出し、`games/<ゲーム>/machines.json` に残す (`python3 tools/tla.py code <ゲーム> <headless> update`。差分を見て commit する)。`verify` の `code` の段が今のコードと比べ、`broken` の行 (行き止まり・入れない状態・ゲームが書いた性質) で落ちる。読んだステートマシンは `states.json` に `moves` などを書かず、`parent`・`reset`・`unreached` だけを書く。enum の名前は小文字の状態名になる。遷移の結果が `ignored` の組と、`again` でない自分への組は移り変わりに数えない。hello の `body` が見本。
- 状態の遷移: `games/<ゲーム>/states.json` にステートマシンごとの始まり・移れる状態・終わりと、ボットが入らない理由を書く。`verify` は headless の `states` の結果と比べて、想定外の遷移、書いていない状態、理由なく入らない状態を落とす (形は `tools/verify.py` の先頭)。
- 固定リプレイ: `games/<ゲーム>/replays/<名前>.json` に headless の引数 (`args`) と出力 (`expect`) を残し、`verify` が流し直して比べる。足すのは `python3 tools/verify.py record <ゲーム> <headless> <名前> <なぜ> <引数...>`。意図して動きを変えた時は `update-replays` で更新し、差分を見て commit する。
- バランス: `games/<ゲーム>/balance.json` にボットの回と、割合か平均の目標の幅を書くと、`verify` が比べる (形は `tools/verify.py` の先頭。無ければ飛ばす)。
- 仕様: `tools/tla.py` が `states.json` から TLA+ の仕様 (`build/<ゲーム>-spec/`) を作り、`verify` で行き止まり・`ends` へ行けるか・全部の状態へ入れるかを確かめる。仕様の意味は `tla.py` の `Model` に 1 つだけ書き、TLA+ はそこから書き出す。全数は、ステートマシンを全部掛け合わせると爆発するので、子のいないステートマシンごとに先祖との組で調べる (`build/<ゲーム>-spec/<ステートマシン>/`)。Python で全部の状態を探し、TLC (`PATH` の `tlc` か nixpkgs の `tlaplus`) が取れればその TLA+ も TLC で調べ、状態と遷移が Python と同じかを比べる (書き出しのずれで落ちる)。TLC が取れなければ Python の分だけで、そう出す。
- トレース検証: 同じ `verify` で、ボットの回と固定リプレイの実際の状態の列を仕様で 1 歩ずつ確かめる。列は engine の `states_watch` が出す `set`・`step` の行 (数えない子の変化も含む)。ゲームの headless には、固定リプレイと同じ引数を受ける `trace <引数...>` (同じ流れを `states_watch` に通し、最後にハッシュを出す) を用意する。
- MBT: ボットと固定リプレイが通らない遷移は `games/<ゲーム>/mbt.json` で確かめる。`walks` は仕様から種ごとに作ったステートマシンの遷移の列を入力に写して流し、状態の列を比べる。`scenarios` はその遷移を起こす開始点と入力。`skip` は理由つきで流さない遷移。どこにも通らない遷移があると `verify` が落ちる (形は `tools/tla.py` の先頭)。
- コメントは `SAFETY:` と `WHY:` だけ (1 行で。生成コードは先頭の行の `GENERATED:` で生成元を示す)。ほかは `verify` が落とす (`comments-*` のルール。上限の `limits` は `engine/rules/comments-engine.json` とゲームの `verify.json` にあり、今はどれも 0 行。コメントが残るゲームを足す時は今の行数を上限にして `python3 tools/verify.py ratchet <ゲーム>` で下げていく)。何をしているかの説明はコードに書かず `docs/code-notes.md` (engine) と `games/<ゲーム>/docs/code-notes.md` に書く。
- 配線: 検査は作業の区切り (commit・merge の前、バージョンを上げた後) にローカルで `./kega verify hello` と `./kega verify tilt` を必ず通して結果を報告する。GitHub Actions の CI は置かず、ローカルの `verify` を唯一の必須ゲートにする。作業を終える時に自動で流す hook は置かない (作りかけでも数分の検査が走り、commit してから終えると素通りした)。
- 漏れの検査: `verify` は `tools/leak_check.py` で、kega の git のファイルと全部の commit メッセージに非公開の語が無いかを確かめる (語の一覧は手元に `docs/knowhow/kega/leak-words.txt` または `../game-knowhow/kega/leak-words.txt` がある時だけ使い、無い環境では自動で飛ばす)。
- 整備の残りは `docs/tasks.md` で管理する。始める前に読み、進めたら同じ commit で更新する。

## 最優先の価値: 再現性

同じ状態と同じ入力列からは、どのターゲットでも同じ結果が出る。これを壊す変更はしない。
再現性は次のために使う。

- プロモ動画: プレイの入力ログを再生して、X 用のクリップを何度でも撮り直せる。
- バグ再現: 入力ログ 1 つで正確に再現し、壊れた tick を二分探索で絞り込める。
- 動きの比較: パラメータやシードを変えた候補を同じ入力で並べて再生し、人間が見て採用するものを選ぶ。
- バランス調整と AI 活用: headless で大量に回し、勝率やクリア時間の分布で判断する。
  AI の出力は毎回ぶれても、評価する環境が決定的なので結果は比較できる。

## ターゲット

| ターゲット | 方式 | 優先度 |
| --- | --- | --- |
| Web | `kizu build --target wasm32-browser --emit esm --opt` (binaryen の `wasm-opt -Oz` があれば掛ける。kugi で版を固定) + JS host | 最初 |
| Roblox | `kizu ir` → Luau 変換 (このリポジトリの外部ツール) + Luau host | Web と同じに揃える |
| Mac | `kizu build --target native` + kizu で書いた host (AppKit・Metal・CoreText を直接呼ぶ。外部のライブラリ無し) | 試作 (Web と同じ見た目。効果音と BGM が鳴る (BGM は `mac_use_music`)。保存は `mac_use_save`) |
| Windows | `kizu build --target native --triple x86_64-w64-windows-gnu` (llvm-mingw で link) + kizu で書いた host (Win32・Direct3D 11・GDI+ を直接呼ぶ。外部のライブラリ無し) | 試作 (Mac と同じ見た目。効果音は wav だけ、BGM (`win_use_music`) は wav と mp3 が鳴る。保存は `win_use_save`) |

## アーキテクチャ

- ゲームロジックは kizu で 1 回だけ書く。描画・入力・音はターゲットごとの薄い host が持つ。
- 境界はデータだけ: host が入力状態を渡し、ロジックは描画コマンド列を返す。固定 tick で進める。
- 描画 API は「スプライト / 実体を並べる」retained 型にする。ピクセル単位の描画 API は
  Roblox に写せないので作らない (Roblox は GUI Frame / Part で描く。`EditableImage` は
  ID 認証必須・1024×1024 上限)。
- Vec2・Rect・AABB・tween・入力状態などはエンジン側のライブラリに置く。kizu std には入れない。

## エンジンの形: 状態 struct + 決定的な update

ECS やシーンツリーではなく、ゲーム状態を 1 つの struct に持ち、固定 tick の update で進める。
形は WASM-4 / PICO-8 に近い。

```kizu
fn update(world: &var World, input: &Input) -> void { ... }   // 固定 tick
fn draw(world: &World, out: &var DrawList) -> void { ... }    // 描画コマンドを出すだけ
```

- `World` はその場で書き換えてよい。`&var` は排他借用なので、外から見れば
  (古い状態, 入力) → 新しい状態 の関数と同じ。
- update は決定的にする: I/O・現在時刻・グローバル乱数を使わない。乱数は `World` 内の
  `std::rand::Rng`、時間は tick 数で数える。描画・音・保存は host への出力として返す。
- 実体の持ち方 (固定長配列・arena / handle など) はゲームごとに決める。エンジンが提供するのは
  型とループの規約だけ。共通化はゲームを 2〜3 本作って重複が見えてから。

## 再現性のために最初から用意するもの

- headless 実行: host 無しでロジックだけを `kizu run` (native) で回せる。AI からも CLI で使える。
- 状態 snapshot: `World` を `std::json` で書き出せて、clone できる。状態の比較・探索・AI による読み取りに使う。
- 入力ログ: 「tick と入力」の列。リプレイ・差分テスト・動画・バグ報告はすべてこれを共通形式として使う。

## ロジックが使ってよい範囲

Luau へ変換できるよう、ゲームロジックは次を守る。

- raw pointer・`extern` (とそれらを使うための `unsafe`)・allocator・
  `std::fs` / `net` / `process` / `thread` / `coro` を使わない。Luau には線形メモリが無い。
- host との境界 (`extern "browser"` の呼び出しなど) はターゲットごとの binding 層に閉じる。
  binding 層は `unsafe` を使ってよいが、Luau 変換の対象にしない (Roblox では Luau で手書きする)。
- 整数は値が 2^53 未満に収まる範囲で使う (Luau の数値は f64 のみ)。wrap 前提の i64 演算はしない。
- 乱数は `std::rand`、数学関数は `std::math` を使う。どちらも kizu 実装でターゲット間の結果が bit 単位で一致する。

## Luau 変換

- `tools/luau/kizu2luau.py` が `kizu ir` の text 出力 (型付き SSA) を Luau のモジュールにする。補助関数は `tools/luau/runtime.luau`。
  `./kega build <ゲーム> luau` で `build/luau/<ゲーム>.luau` を作り (届かせる関数は kega.json の `luau_roots`)、`./kega test` の `luau.mjs` で native と結果・描画コマンドが一致するか確かめる (Roblox の host が描画コマンドを Part に割り当てる `Pool.luau` と、画面に重ねる物が 1 フレームに変わる数もここで出す)。
- 制御フローは IR の基本ブロックから if / while true / break / continue / return に戻す。kizu の if・while・for・match・論理演算から
  来る形 (分岐は直後支配点で合流、ループの本当の出口は 1 つ、ほかの出口は return で終わる) だけを扱い、それ以外は変換が止まる。
- struct → table、[N]T → 1 始まりの table、enum → number、[]u8 → 文字列、ほかの slice (配列の as_slice) はその配列の table (一部は `kz_slice` で写す)。値として渡すので、書き換えられる場所へ入れる時だけ複製する。
- u64 は (上位 32 bit, 下位 32 bit) の 2 つの数に分けて正確に計算する (std::math と std::rand が bit 単位で一致するため)。
  i64 は数のまま (2^53 未満の約束)。割り算と余りは 0 方向へ切る。
- Luau の local は 1 関数 200 個まで: 一度しか使わない計算は使う所に埋め込み、残りは生きている範囲が重ならなければ同じ変数を使い回す。
  変換した関数は 1 つの table に入れる。
- `kizu ir` は native の `main` から届く関数しか出さない。Roblox で使う関数 (描画など) は headless のサブコマンドから呼んで届くようにしている
  (`hello app`)。不便がはっきりしたら、ルートを選べる `kizu ir` を本体へ提案する。

## 検証

- 差分テスト: 同じ入力列を wasm 版と Luau 版 (`luau` CLI) に流し、tick ごとの状態ハッシュを比べる。

## 進め方

1. 境界 ABI (入力状態 / 描画コマンド) を Roblox に写せることを確かめながら決める。
   入力ログの形式も同時に決める。
2. headless 実行と Web host (JS + Canvas) を作り、ミニゲームを 1 本 Web で動かして公開する。
   入力ログの記録と再生をこの時点で入れる。
3. `kizu ir` → Luau 変換ツールを作り、そのゲームで差分テストを通す。
4. Roblox host (Luau) を作って Roblox に出す。

## ADR

`docs/adr/<topic>.md` に、現在有効な決定だけを残す。

- 追加・変更・削除する前に必ずユーザーに確認する。
- 次のいずれかを満たすときだけ ADR にする。
  - 戻すコストが大きい: 変えると既存のゲームや複数ターゲットの書き直しが要る (ABI・入力ログ形式・決定性のルールなど)。
  - コードを読んでも理由が分からない: 外部の制約 (Roblox の制限など) や、試してみて分かった事実が根拠になっている。
  - 放っておくと同じ案が再提案される: 一見良さそうな別案を選ばなかった。
- 次は ADR にしない: コードや AGENTS.md を読めば分かること、1 本のゲームの中で閉じる判断、すぐ変えられる判断。
- 書くのは「決定」と「理由」だけ。再提案を防ぐ必要があるときだけ「選ばなかった案」を 1 行足す。
- 決定が変わったら、同じファイルを最新の内容に書き換える。不要になったら削除する。
  「旧決定を廃止して〜」のような経緯は書かない。経緯は commit 履歴に残る。
- ファイル名は番号ではなく topic にする (例: `determinism.md`)。1 topic 1 ファイル。

## kizu 本体 (tiny-safe) との関係

- 必要な機能はまず kega で作り、形が固まってから本体へ還流する。
  例: `kizu ir` の機械可読出力 (JSON) は、変換ツールで text パースの不便さが分かってから提案する。
- text 出力に変換に必要な情報が無い場合だけ、その分を先に小さく本体へ入れる。
- kizu のバグは kega で回避せず、見つけたらすぐ kizu 本体で直す。
- kega が使う kizu は release のバージョンに固定する。本体の修正や機能が要る時だけ上げる: 本体で直して release を出し、
  kega の `kizu_version` (`engine/cli`) と README のバージョンを 1 commit で上げて、全テストを通す。release を待つ間は `KIZU=` で手元の build を使ってよいが、
  バージョンを上げる前に commit しない。
- Luau 専用の機能は kizu std に入れない。
- 本体の issue / PR / commit には kega のゲーム内容を書かず、中立な例に置き換える。
