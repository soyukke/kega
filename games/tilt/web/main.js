// 倍々ころころの Web 版。ゲームの中身はすべて kizu (dist の wasm) にあり、Web の host は engine/web のもの
// (./kega build tilt が engine/ に写す)。ここはゲームの名前 (保存と画像の名前) と音の dir を渡すだけ。
// 書体 (font)・音 (audio)・共有 (share) を足す時は engine/web/host.js の start の config を見る。

import { start } from "./engine/host.js";

start({
  dist: new URL("./dist/", import.meta.url),
  audio: new URL("./audio/", import.meta.url),
  name: "tilt",
  // 転がる音は遊び始めてから鳴るので、最初の画面の前には読まない (最初のコマの後に裏で読む)。
  first: { sounds: [] },
});
