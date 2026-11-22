// note_rumble が native と wasm で同じ知らせになり、engine/web/rumble.js が engine/kizu/engine/rumble.kizu と
// 同じ時に同じ強さで鳴らし・止めるか、Web の host が 1 フレームに 1 回だけ送るかを確かめる。
//   node engine/tests/rumble_wasm.mjs <dist> <native の出力>

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWasm } from "./wasm.mjs";
import { FEATURE_RUMBLE, NOTE_RUMBLE, RUMBLE_HALT, RUMBLE_PLAY, createRumble, createRumblePlan, rumbleSupported, rumbleTarget } from "../web/rumble.js";

const [dist, nativeFile] = process.argv.slice(2);
if (!dist || !nativeFile) {
  console.error("usage: node engine/tests/rumble_wasm.mjs <dist> <native output>");
  process.exit(2);
}

const native = readFileSync(nativeFile, "utf8").trim().split("\n").map(Number);
const SLOTS = 4;

let notes = [];
const wasm = await loadWasm(dist, { give_note: (host, kind, a, b, c) => notes.push({ kind, a, b, c }) });
const app = wasm.probe_new();

const connected = (slot) => slot === 0 || slot === 1 || slot === 3;
const LAST = 1;
const plans = [createRumblePlan(true), createRumblePlan(false)];
let at = 0;
let frames = 0;
const next = () => native[at++];
while (at < native.length) {
  const i = frames;
  const now = next();
  const count = next();
  const want = [];
  for (let k = 0; k < count; k += 1) want.push({ kind: next(), a: next(), b: next(), c: next() });
  notes = [];
  wasm.probe_script(app, i);
  wasm.probe_emit(app);
  assert.deepEqual(notes, want, `frame ${i}: notes`);
  notes = [];
  wasm.probe_emit(app);
  assert.deepEqual(notes, [], `frame ${i}: notes are sent once`);
  for (const plan of plans) {
    for (const n of want) if (n.kind === NOTE_RUMBLE) plan.set(rumbleTarget(n.a, connected, LAST), n.b, n.c, now);
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const act = plan.step(slot, now);
      const r = plan.want[slot];
      assert.deepEqual([act, r.weak, r.strong, r.end - now], [next(), next(), next(), next()], `frame ${i} slot ${slot} (topUp ${plan === plans[0]})`);
    }
  }
  frames += 1;
}
assert.ok(frames > 0, "native output shape");

function fakePads() {
  const calls = [];
  const pad = (slot, actuator = true) => ({
    connected: true,
    vibrationActuator: actuator
      ? {
          playEffect: (type, params) => {
            calls.push({ slot, type, ...params });
            return Promise.resolve("complete");
          },
          reset: () => {
            calls.push({ slot, type: "reset" });
            return Promise.resolve("complete");
          },
        }
      : undefined,
  });
  return { calls, list: [pad(0), null, pad(2, false), pad(3)] };
}

{
  const { calls, list } = fakePads();
  let t = 1000;
  const rumble = createRumble({ getGamepads: () => list, supported: true, now: () => t });
  assert.equal(rumble.featureBit(), FEATURE_RUMBLE);
  rumble.used(3);
  rumble.frame([
    { kind: NOTE_RUMBLE, a: 0, b: 1000 * 10000 + 500, c: 300 },
    { kind: NOTE_RUMBLE, a: 0, b: 250 * 10000 + 750, c: 200 },
    { kind: NOTE_RUMBLE, a: -1, b: 1000, c: 100 },
    { kind: NOTE_RUMBLE, a: 1, b: 1000, c: 100 },
    { kind: NOTE_RUMBLE, a: 2, b: 1000, c: 100 },
    { kind: 1001, a: 0, b: 1, c: 0 },
  ]);
  assert.deepEqual(calls, [
    { slot: 0, type: "dual-rumble", startDelay: 0, duration: 200, weakMagnitude: 0.25, strongMagnitude: 0.75 },
    { slot: 3, type: "dual-rumble", startDelay: 0, duration: 100, weakMagnitude: 0, strongMagnitude: 1 },
  ]);
  calls.length = 0;
  t = 1016;
  rumble.frame([]);
  assert.deepEqual(calls, []);
  t = 1100;
  rumble.frame();
  assert.deepEqual(calls, [{ slot: 3, type: "reset" }]);
  calls.length = 0;
  t = 1200;
  rumble.frame([]);
  assert.deepEqual(calls, [{ slot: 0, type: "reset" }]);
}

{
  const { calls, list } = fakePads();
  let t = 0;
  const rumble = createRumble({ getGamepads: () => list, supported: true, now: () => t });
  const keep = () => rumble.frame([{ kind: NOTE_RUMBLE, a: 0, b: 300 * 10000, c: 100 }]);
  for (t = 0; t <= 160; t += 16) keep();
  const plays = calls.filter((c) => c.type === "dual-rumble");
  assert.ok(plays.length >= 2 && plays.length <= 4, `resending every frame tops up a few times, not every frame (${plays.length})`);
  for (let k = 1; k < plays.length; k += 1) assert.equal(plays[k].duration, 100);
  t = 300;
  rumble.frame([]);
  assert.deepEqual(calls.at(-1), { slot: 0, type: "reset" });
}

{
  const { calls, list } = fakePads();
  const preview = createRumble({ preview: true, getGamepads: () => list, supported: true, now: () => 0 });
  assert.equal(preview.featureBit(), 0);
  preview.frame([{ kind: NOTE_RUMBLE, a: 0, b: 1000, c: 100 }]);
  const unsupported = createRumble({ getGamepads: () => list, supported: false, now: () => 0 });
  assert.equal(unsupported.featureBit(), 0);
  unsupported.frame([{ kind: NOTE_RUMBLE, a: 0, b: 1000, c: 100 }]);
  assert.deepEqual(calls, []);
}

assert.equal(rumbleSupported(undefined), false);
assert.equal(rumbleSupported(class {}), false);
class WithActuator {
  get vibrationActuator() {
    return null;
  }
}
assert.equal(rumbleSupported(WithActuator), true);
assert.equal(RUMBLE_PLAY, 1);
assert.equal(RUMBLE_HALT, 2);
console.log(`rumble wasm ok (${frames} frames)`);
