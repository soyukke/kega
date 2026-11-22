// engine/web/photo.js が kizu の photos.kizu と同じ決まりか (撮る物の選び方・失敗・切り抜き・絵の番号)、
// 撮った絵を枠に入れて overlay の番号で返すかを確かめる。
import { readFileSync } from "node:fs";
import { createPhotos, photoAsks, photoCrop, photoSlotOf, MAX_PHOTOS, NOTE_PHOTO, PHOTO_IMAGE_BASE, PHOTO_OK } from "../web/photo.js";

const native = readFileSync(process.argv[2], "utf8").trim().split("\n").map(Number);
const out = [];
const list = [
  [0, 320, 180],
  [9, 320, 180],
  [1, 0, 180],
  [2, 2000, 90],
  null,
  [0, 160, 90],
  [7, 1024, 1024],
].map((n) => (n ? { kind: NOTE_PHOTO, a: n[0], b: n[1], c: n[2] } : { kind: 1001, a: 1, b: 2, c: 0 }));
for (const able of [true, false]) {
  const { asks, failed } = photoAsks(list, able);
  out.push(asks.length);
  for (const ask of asks) out.push(ask.slot, ask.width, ask.height);
  out.push(failed.length);
  for (const [slot, result] of failed) out.push(slot, result);
}
for (const [sw, sh, w, h] of [
  [1280, 720, 320, 180],
  [1280, 720, 200, 200],
  [1000, 1000, 320, 180],
  [640, 480, 100, 300],
]) {
  for (const v of photoCrop(sw, sh, w, h)) out.push(Math.floor(v * 1000 + 0.5));
}
const image = (slot) => (slot >= 0 && slot < MAX_PHOTOS ? PHOTO_IMAGE_BASE + slot : -1);
out.push(image(3), image(8), photoSlotOf(image(5)), photoSlotOf(12));
if (out.length !== native.length || out.some((v, k) => v !== native[k])) {
  console.error("photo: kizu と JS の決まりが違う");
  console.error("kizu", native.join(" "));
  console.error("js  ", out.join(" "));
  process.exit(1);
}

const drawn = [];
const makeCanvas = (width, height) => ({
  width,
  height,
  getContext: () => ({ drawImage: (...args) => drawn.push(args) }),
});
const photos = createPhotos({ makeCanvas });
const source = { width: 1280, height: 800 };
const results = photos.take(source, [
  { kind: NOTE_PHOTO, a: 2, b: 320, c: 180 },
  { kind: NOTE_PHOTO, a: 3, b: 0, c: 0 },
]);
const crop = photoCrop(1280, 800, 320, 180);
const want = JSON.stringify([source, ...crop, 0, 0, 320, 180]);
if (JSON.stringify(results) !== JSON.stringify([[3, 1], [2, PHOTO_OK]]) || JSON.stringify(drawn[0]) !== want) {
  console.error("photo: take の結果か切り抜きが違う", JSON.stringify(results), JSON.stringify(drawn));
  process.exit(1);
}
if (photos.picture(PHOTO_IMAGE_BASE + 2)?.width !== 320 || photos.picture(PHOTO_IMAGE_BASE + 1) !== null || photos.picture(5) !== null) {
  console.error("photo: picture が撮った絵を返さない");
  process.exit(1);
}
if (createPhotos({ makeCanvas, enabled: false }).take(source, [{ kind: NOTE_PHOTO, a: 0, b: 8, c: 8 }])[0][1] !== 1) {
  console.error("photo: 撮れない host (scene: false) が失敗を返さない");
  process.exit(1);
}
console.log("photo: kizu と Web の決まり、Web の撮る・返すが一致");
