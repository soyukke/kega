// note_max_fps の決まりが engine/kizu/engine/frame_pace.kizu と engine/web/frame-pace.js で同じか、
// Web の host が上限より早いコマを飛ばすかを確かめる。
//   node engine/tests/frame_pace_web.mjs <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FEATURE_MAX_FPS, NOTE_MAX_FPS, PACE_SLACK, createFramePace, createWebPace, maxFpsValue } from "../web/frame-pace.js";

const [nativeFile] = process.argv.slice(2);
if (!nativeFile) {
  console.error("usage: node engine/tests/frame_pace_web.mjs <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
let at = 0;
const next = () => native[at++];

assert.equal(next(), NOTE_MAX_FPS, "note_max_fps");
assert.equal(next(), FEATURE_MAX_FPS, "feature_max_fps");
for (let k = 0; k < 8; k += 1) {
  const ask = next();
  assert.equal(maxFpsValue(ask), next(), `max_fps_value(${ask})`);
}
const count = next();
const helper = [240, 2, 0];
assert.equal(count, helper.length, "max_fps notes");
for (const fps of helper) assert.deepEqual([next(), next(), next(), next()], [NOTE_MAX_FPS, maxFpsValue(fps), 0, 0], `max_fps(${fps})`);

const round = (seconds) => Math.floor(seconds * 1000000 + 0.5);
const pace = createFramePace();
const steps = next();
for (let i = 0; i < steps; i += 1) {
  const fps = next();
  const nowUs = next();
  const now = nowUs / 1000000;
  pace.hear(fps === -1 ? [] : [{ kind: NOTE_MAX_FPS, a: fps, b: 0, c: 0 }]);
  const wait = pace.wait(now);
  if (wait <= PACE_SLACK) pace.frame(now);
  assert.deepEqual([round(wait), pace.pace.fps, round(pace.pace.next)], [next(), next(), next()], `step ${i} (fps ${fps}, now ${nowUs} us)`);
}
assert.equal(at, native.length, "native output shape");

// requestAnimationFrame が 60 Hz・144 Hz で来る時、上限ごとに 1 秒で描くコマの数。
function drawn(refresh, fps, preview = false) {
  const web = createWebPace({ preview });
  if (fps !== null) web.hear([{ kind: NOTE_MAX_FPS, a: fps, b: 0, c: 0 }]);
  let count = 0;
  for (let k = 1; k <= refresh * 10; k += 1) {
    const jitter = ((k * 7919) % 11) / 10 - 0.5;
    if (web.ready((k * 1000) / refresh + jitter)) count += 1;
  }
  return count / 10;
}
for (const [refresh, fps, low, high] of [
  [60, null, 60, 60],
  [60, 0, 60, 60],
  [60, 30, 29.5, 30.5],
  [60, 60, 59.5, 60.5],
  [60, 120, 60, 60],
  [144, 30, 29.5, 30.5],
  [144, 60, 59.5, 60.5],
  [144, 120, 119, 121],
  [144, 144, 143, 144.5],
  [144, 240, 144, 144],
]) {
  const got = drawn(refresh, fps);
  assert.ok(got >= low && got <= high, `${refresh} Hz, max ${fps}: ${got} frames per second`);
}
assert.equal(drawn(60, 30, true), 60, "preview does not pace");
assert.equal(createWebPace({ preview: true }).featureBit(), 0, "preview has no feature bit");
assert.equal(createWebPace({ preview: false }).featureBit(), FEATURE_MAX_FPS, "feature bit");
console.log("frame pace: kizu と Web の決まりが同じ");
