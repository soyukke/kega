// ハロー怪我の Web 版。ゲームの中身はすべて kizu (dist の wasm) にあり、Web の host は engine/web のもの
// (./kega build hello が engine/ に写す)。ここはゲームの名前 (保存と画像の名前) を渡すだけ。
// 書体 (font)・音 (audio)・共有 (share) を足す時は engine/web/host.js の start の config を見る。

import { start } from "./engine/host.js";

start({
  dist: new URL("./dist/", import.meta.url),
  name: "hello",
  audio: new URL("./audio/", import.meta.url),
  // 音は最初のコマの後に裏で読む (読めるまで鳴らないだけで、遊びは変わらない)。
  first: { sounds: [] },
  // 3D (scene.kizu の add_box など) を使わないので three.js を読まない。3D を足す時はこの行を消す。
  scene: false,
  maxPixelRatio: 2,
});
