import { test } from "node:test";
import assert from "node:assert/strict";
import { assetReader } from "../web/asset-buffers.js";

test("partial asset reads honor the requested offsets, capacity and destination", () => {
  const bytes = new Uint8Array([99, 3, 4, 5, 6, 7, 98]);
  const read = assetReader([bytes.subarray(1, 6), null, new Uint8Array([85])]);
  bytes.fill(0);
  const target = new Uint8Array(12).fill(55);
  const memory = {
    writeBytes(p, slice) {
      target.set(slice, p);
      return slice.length;
    }
  };
  assert.equal(read(memory, 0, 0, 2, 3), 3);
  assert.equal(read(memory, 0, 3, 5, 5), 2);
  assert.equal(read(memory, 2, 0, 9, 1), 1);
  assert.deepEqual([...target], [55,55,3,4,5,6,7,55,55,85,55,55]);
  assert.equal(read(memory, 0, 0, 0, 3), 3);
  assert.deepEqual([...target.slice(0,3)], [3,4,5]);
});

test("invalid and exhausted ranges never touch guest memory", () => {
  const read = assetReader([new Uint8Array(4), null, new Uint8Array(0)]);
  for (const [id, offset, capacity] of [[1,0,1],[2,0,5],[3,0,7],[-1,0,8],[0,-1,3],[0,4,1],[0,5,3],[0,2,0]]) {
    assert.equal(read(null, id, offset, 0, capacity), 0);
  }
  assert.equal(assetReader()(null, 0, 0, 0, 16), 0);
  assert.throws(() => assetReader("abc"), TypeError);
  assert.throws(() => assetReader([["no"]]), TypeError);
});
