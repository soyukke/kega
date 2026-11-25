// set_burst_streak・set_burst_glow の値が native と wasm で同じ指紋になり、emit が指定したまとまりの直後にだけ draw_burst_streak を
// 同じ値で送るかを確かめる。node wasm.mjs <dist> <native の出力>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "../wasm.mjs";

const [dist, nativeFile] = process.argv.slice(2);
const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
let sent = [];
const wasm = await loadWasm(dist, {
  draw_burst: () => sent.push(null),
  draw_burst_streak: (host, ...values) => {
    assert.equal(sent.at(-1), null, "draw_burst_streak follows its draw_burst");
    sent[sent.length - 1] = values;
  },
});
const app = wasm.probe_new();
let at = 0;
let frames = 0;
let styled = 0;
while (at < native.length) {
  assert.equal(wasm.probe_script(app, frames), native[at], `frame ${frames}: fingerprint`);
  at += 1;
  sent = [];
  wasm.probe_emit(app);
  for (const [b, got] of sent.entries()) {
    if (native[at] === 1) {
      assert.deepEqual(got, native.slice(at + 1, at + 5), `frame ${frames} burst ${b}: draw_burst_streak`);
      at += 5;
      styled += 1;
    } else {
      assert.equal(got, null, `frame ${frames} burst ${b}: no draw_burst_streak`);
      at += 1;
    }
  }
  frames += 1;
}
assert.ok(frames === 6 && styled > 0 && styled < 2 * frames, "script mixes bursts with and without streak and glow");
console.log(`burst_streak wasm ok (${frames} frames, ${styled} styled bursts)`);
