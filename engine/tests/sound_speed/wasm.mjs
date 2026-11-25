// sound_speed の状態が native と wasm で同じ指紋になり、emit が毎フレーム set_sound_speed で今の速さを送るかを確かめる。
//   node engine/tests/sound_speed/wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "../wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const FRAMES = native.length / 2;
assert.ok(Number.isInteger(FRAMES) && FRAMES > 0, "native output shape");

let speeds = [];
const wasm = await loadWasm(dist, { set_sound_speed: (host, speed) => speeds.push(speed) });
const app = wasm.probe_new();
for (let i = 0; i < FRAMES; i += 1) {
  assert.equal(wasm.probe_script(app, i), native[i * 2], `frame ${i}: fingerprint`);
  speeds = [];
  wasm.probe_emit(app);
  assert.deepEqual(speeds, [native[i * 2 + 1]], `frame ${i}: set_sound_speed`);
  speeds = [];
  wasm.probe_emit(app);
  assert.deepEqual(speeds, [native[i * 2 + 1]], `frame ${i}: set_sound_speed again`);
}
console.log(`sound-speed: native and wasm agree on ${FRAMES} frames`);
