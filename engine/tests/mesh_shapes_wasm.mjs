// コードで作った形 (Look の mesh_data) が、native と wasm で同じ頂点・番号になり、emit_look が番号ごとに 1 回 give_mesh_data で渡すかを確かめる。
//   node engine/tests/mesh_shapes_wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/mesh_shapes_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const given = [];
const wasm = await loadWasm(dist, {
  give_mesh_data(host, id, vertices, vertexCount, indices, indexCount, metallic, roughness, twoSided) {
    const points = new Float32Array(host.readBytes(vertices, vertexCount * 32).slice().buffer);
    const order = new Uint32Array(host.readBytes(indices, indexCount * 4).slice().buffer);
    let hash = 1469598103;
    for (const value of points) hash = (hash * 31 + Math.trunc(value * 65536) + 140737488355328) % 4000000007;
    for (const value of order) hash = (hash * 31 + value) % 4000000007;
    given.push({ id, vertexCount, indexCount, hash, metallic, roughness, twoSided });
  },
});
assert.equal(wasm.probe_storage(), 1);
const allocated = wasm.memory.buffer.byteLength;
for (let i = 0; i < 8; i++) assert.equal(wasm.probe_storage(), 1);
assert.equal(wasm.memory.buffer.byteLength, allocated, "released mesh storage is reused");
wasm.probe_emit();

assert.equal(given.length * 3, native.length, "one give_mesh_data for each shape");
given.forEach((made, k) => {
  assert.equal(made.id, k, `shape ${k}: id`);
  assert.deepEqual([made.vertexCount, made.indexCount, made.hash], native.slice(k * 3, k * 3 + 3), `shape ${k}: the same vertices and indices as native`);
});
assert.deepEqual([given[0].metallic, given[0].roughness, given[0].twoSided], [750, 250, 0], "shape 0: its own surface");
assert.deepEqual([given[1].metallic, given[1].roughness, given[1].twoSided], [0, 500, 0], "shape 1: the default surface");
assert.equal(given[5].twoSided, 1, "shape 5: two sided");
console.log(`mesh-shapes wasm ok (${given.length} shapes)`);
