// set_sky の空と霞・set_fog_density の濃さ・set_sun の日の向きが native と wasm で同じ指紋になり、呼んだフレームだけ emit が use_sky・use_fog・use_sun を 1 回送るかを確かめる。
//   node engine/tests/scene_sky_wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/scene_sky_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
let skies = [];
let fogs = [];
let suns = [];
const wasm = await loadWasm(dist, {
  use_sky: (host, ...values) => skies.push(values.map((v, k) => (k === 6 ? v >>> 0 : v))),
  use_fog: (host, density) => fogs.push(density),
  use_sun: (host, ...values) => suns.push(values),
});

const app = wasm.probe_new();
let at = 0;
let frames = 0;
let called = 0;
let fogged = 0;
let sunned = 0;
while (at < native.length) {
  const fingerprint = wasm.probe_script(app, frames);
  assert.equal(fingerprint, native[at], `frame ${frames}: fingerprint`);
  skies = [];
  fogs = [];
  suns = [];
  wasm.probe_emit(app);
  if (native[at + 1] === 1) {
    assert.deepEqual(skies, [native.slice(at + 2, at + 11)], `frame ${frames}: use_sky`);
    at += 11;
    called += 1;
  } else {
    assert.deepEqual(skies, [], `frame ${frames}: no use_sky without set_sky`);
    at += 2;
  }
  if (native[at] === 1) {
    assert.deepEqual(fogs, [native[at + 1]], `frame ${frames}: use_fog`);
    at += 2;
    fogged += 1;
  } else {
    assert.deepEqual(fogs, [], `frame ${frames}: no use_fog without set_fog_density`);
    at += 1;
  }
  if (native[at] === 1) {
    assert.deepEqual(suns, [native.slice(at + 1, at + 4)], `frame ${frames}: use_sun`);
    at += 4;
    sunned += 1;
  } else {
    assert.deepEqual(suns, [], `frame ${frames}: no use_sun without set_sun`);
    at += 1;
  }
  frames += 1;
}
assert.ok(called > 0 && called < frames, "script mixes frames with and without set_sky");
assert.ok(fogged > 0 && fogged < frames, "script mixes frames with and without set_fog_density");
assert.ok(sunned > 0 && sunned < frames, "script mixes frames with and without set_sun");
console.log(`scene-sky wasm ok (${frames} frames)`);
