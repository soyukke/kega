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

const material = new DataView(new ArrayBuffer(8));
let models = 0;
let materials = 0;
let updated = -1;
const registry = await loadWasm(dist, {
  give_look(host, offset, high, low) {
    if (offset < 128 || offset % 16 !== 1) return;
    const id = Math.floor(offset / 128) - 1;
    const part = Math.floor((offset % 128) / 16);
    material.setUint32(0, high);
    material.setUint32(4, low);
    assert.equal(id, models);
    assert.equal(part, materials % 3);
    assert.equal(material.getFloat64(0), materials++);
  },
  give_mesh_data(host, id) {
    assert.equal(id, models++);
    assert.equal(materials, models * 3);
  },
  update_mesh_vertices(host, id) {
    updated = id;
    return Number(id >= 0 && id < models);
  },
});
for (const count of [1023, 1024, 1025, 2049]) {
  models = 0;
  materials = 0;
  registry.probe_registry(count);
  assert.equal(models, count, "all declared meshes reached the Web host");
  assert.equal(registry.probe_update(count - 1), 1);
  assert.equal(updated, count - 1);
  assert.equal(registry.probe_update(count), 0);
  assert.equal(registry.probe_update(-1), 0);
}
console.log(`mesh registry wasm ok (${models} models, ${materials} material ranges)`);
