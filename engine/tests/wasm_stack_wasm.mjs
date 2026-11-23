import assert from "node:assert/strict";
import { loadWasm } from "./wasm.mjs";

const [dist, native] = process.argv.slice(2);
if (!dist || native === undefined) {
  console.error("usage: node engine/tests/wasm_stack_wasm.mjs <dist> <native fingerprint>");
  process.exit(2);
}

let overlays = 0;
let notes = [];
const wasm = await loadWasm(dist, {
  draw_overlay: () => { overlays += 1; },
  give_note: (host, kind, a, b, c) => notes.push({ kind, a, b, c }),
});

const app = wasm.probe_new();
assert.notEqual(app, 0, "probe_new がメモリを取れなかった");
for (let f = 0; f < 5; f += 1) {
  overlays = 0;
  notes = [];
  wasm.probe_step(app);
  wasm.probe_emit(app);
  assert.equal(overlays, 300, "1 フレームの部品の数");
  assert.deepEqual(notes, [{ kind: 1001, a: f, b: 2, c: 3 }]);
}
assert.equal(String(wasm.probe_fingerprint(app)), native, "5 フレーム後の fingerprint が native と違う");
