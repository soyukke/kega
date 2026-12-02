// 水面モジュール (water.kizu) が native と wasm で完全同一の波高・法線・指紋を出し、
// emit_frame が draw_water_value・draw_water_ripple・draw_water_obstacle を正しく送るか確かめる。
//   node engine/tests/water_unit_wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/water_unit_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const [nativeHash, nativeFp] = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const waters = [];
const ripples = [];
const obstacles = [];
const wasm = await loadWasm(dist, {
  draw_water_value(_, water, at, value) {
    (waters[water] ??= new Array(24).fill(0))[at] = value;
  },
  draw_water_ripple(_, slot, x, z, birth, strength, speed, wavelength, decay) {
    ripples[slot] = { x, z, birth, strength, speed, wavelength, decay };
  },
  draw_water_obstacle(_, slot, x, z, radius, slope) {
    obstacles[slot] = { x, z, radius, slope };
  },
});

const wasmHash = wasm.probe_hash();
assert.equal(wasmHash, nativeHash, "native and wasm water sample hash must match bit-for-bit");
const wasmFp = wasm.probe_emit();
assert.equal(wasmFp, nativeFp, "native and wasm scene_fingerprint must match");
assert.equal(waters.length, 1, "one water surface emitted");
assert.equal(waters[0][3], 32000, "water width emitted in mm");
assert.equal(waters[0][5], 2500, "water time emitted in ms");
assert.equal(ripples.length, 16, "ripple ring buffer capped at 16 slots");
assert.equal(obstacles.length, 2, "two water obstacles emitted");
assert.deepEqual([obstacles[0].x, obstacles[0].z, obstacles[0].radius], [2000, 4000, 1400], "obstacle 0 coordinates");
console.log(`water-unit wasm ok (hash=${wasmHash}, ripples=${ripples.length}, obstacles=${obstacles.length})`);
