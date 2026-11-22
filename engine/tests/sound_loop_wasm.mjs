// loop_set の状態が native と wasm で同じ指紋になり、emit が毎回同じ set_loop を送る (再送しても同じ状態) かを確かめる。
//   node engine/tests/sound_loop_wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/sound_loop_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const SLOTS = 8;
const FRAMES = native.length / (1 + SLOTS * 3);
assert.ok(Number.isInteger(FRAMES) && FRAMES > 0, "native output shape");

let loops = [];
let played = [];
const wasm = await loadWasm(dist, {
  set_loop: (host, slot, id, gain, pitch) => loops.push([slot, id, gain, pitch]),
  play_sound: (host, id) => played.push(id),
});

function emit(app) {
  loops = [];
  played = [];
  wasm.probe_emit(app);
  return loops;
}

const app = wasm.probe_new();
for (let i = 0; i < FRAMES; i += 1) {
  const at = i * (1 + SLOTS * 3);
  const fingerprint = wasm.probe_script(app, i);
  assert.equal(fingerprint, native[at], `frame ${i}: fingerprint`);
  const sent = emit(app);
  assert.equal(sent.length, SLOTS, `frame ${i}: one set_loop per slot`);
  for (let k = 0; k < SLOTS; k += 1) {
    const want = native.slice(at + 1 + k * 3, at + 4 + k * 3);
    assert.deepEqual(sent[k], [k, ...want], `frame ${i} slot ${k}`);
  }
  assert.deepEqual(played, [], "loop_set plays no one-shot sound");
  assert.deepEqual(emit(app), sent, `frame ${i}: emitting again sends the same loops`);
}
console.log(`sound-loop wasm ok (${FRAMES} frames)`);
