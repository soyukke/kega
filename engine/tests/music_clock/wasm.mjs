import assert from "node:assert/strict";
import { loadWasm } from "../wasm.mjs";

let asked = 0;
const wasm = await loadWasm(process.argv[2], { watch_music_position: () => (asked += 1) });
assert.equal(wasm.probe_checks(), 1);
const app = wasm.probe_new();
wasm.probe_emit(app, 0);
wasm.probe_emit(app, 0);
assert.equal(asked, 0);
wasm.probe_emit(app, 1);
wasm.probe_emit(app, 0);
assert.equal(asked, 2);
console.log("music-clock: native and wasm agree, and only a frame that watches asks the host");
