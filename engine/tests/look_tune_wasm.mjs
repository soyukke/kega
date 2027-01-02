// Look の 48..82 番 (霞の濃さ・空の霞・空の光・映り込み・にじみの重ね方・MSAA の倍率・空の色から作る空の光の重み・にじみの段の重み・にじみの作り方・トーンマップの白・仕上げの作り方・面の光の式・日の鏡面反射・空の作り方・地面の地平線の色と移り方・近くの影の範囲・木の下の暗さと範囲) が emit_look から native と同じ値で届き、
// set_mesh_specular・set_mesh_fresnel の値が draw_mesh の最後の 2 つの引数と指紋で native と同じになるかを確かめる。
//   node engine/tests/look_tune_wasm.mjs <dist> <native の出力>

import { assetReader } from "../web/asset-buffers.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/look_tune_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const values = [];
let specular = [];
const wasm = await loadWasm(dist, {
  read_web_asset: assetReader([null, new Uint8Array([1, 2, 3, 4])]),
  give_look(host, at, high, low) {
    const bits = new DataView(new ArrayBuffer(8));
    bits.setUint32(0, high >>> 0);
    bits.setUint32(4, low >>> 0);
    values[at] = bits.getFloat64(0);
  },
  draw_mesh: (host, ...args) => specular.push(args[16], args[17]),
});

wasm.probe_look();
assert.equal(values.length, 93);
assert.equal(wasm.probe_asset(), 515);
assert.deepEqual(values.slice(83), [0.125, 0.5, 3200, 0, 0, 3, -215, 1.625, 24.5, 2.5]);
assert.equal(values[70], 1, "glow style godot");
assert.equal(values[71], 0.5, "tonemap white");
assert.equal(values[72], 1, "post style compatibility");
assert.equal(values[73], 2, "shade style compatibility with the sun's own pass");
assert.equal(values[74], 0.5, "sun specular");
assert.equal(values[75], 1, "sky style procedural");
assert.deepEqual(values.slice(76, 80), [0.625, 0.5, 0.375, 0.25], "procedural sky's ground horizon and curve");
assert.deepEqual(values.slice(80, 83), [12.5, 0.75, 40.5], "near shadow and canopy");
assert.ok(values[59] > 0, "sky_source colors sends weights");
assert.deepEqual(values.slice(63, 70), [0, 0.125, 0, 0, 0.5, 0, 0.375], "glow levels are normalized");
for (let k = 0; k < 35; k += 1) assert.equal(Math.trunc(values[48 + k] * 1000000), native[k], `look value ${48 + k}`);

wasm.probe_physical();
assert.equal(values[73], 3);
assert.deepEqual(values.slice(86, 88), [190, 2048]);
const app = wasm.probe_new();
let at = 35;
for (let frame = 0; frame < 6; frame += 1) {
  assert.equal(wasm.probe_script(app, frame), native[at], `frame ${frame}: fingerprint`);
  specular = [];
  wasm.probe_emit(app);
  assert.deepEqual(specular, native.slice(at + 1, at + 5), `frame ${frame}: draw_mesh specular and fresnel`);
  at += 5;
}
assert.equal(at, native.length, "native output fully read");
console.log("look-tune wasm ok");
