import assert from "node:assert/strict";
globalThis.location = { search: "?record=clip&mute=1" };
const mix = await import("../web/audio.js");

globalThis.fetch = async () => ({ ok: true, json: async () => ({
  sounds: { a: { file: "tone22k.wav" }, b: { file: "tone48k.wav" }, bgm_test: { file: "tone48k.wav" }, bgm_test_2: { file: "tone22k.wav" } }
}) });
await mix.open("http://localhost/");
let now = 0;
const log = mix.capture(() => now);
mix.music("test");
mix.layerVolumes([1, 0, 0.5, 0, 0, 0, 0, 0]);
mix.musicGain(0.75);
mix.musicGain(0.75);
mix.loop(2, null, 0, 1);
mix.loop(1, "a", 0.5, 1);
now = 0.16;
mix.loop(1, "a", 0.5, 1);
now = 0.45;
mix.layerVolumes([1, 0, 0, 0, 0, 0, 0, 0]);
mix.soundSpeed(1.5);
mix.loop(1, "a", 0.65, 1);
now = 0.85;
mix.loop(1, "b", 0.5, 1);
mix.loop(2, "a", 0.2, 1);
now = 0.88;
mix.loop(2, "a", 0, 1);
now = 0.97;
mix.loop(1, null, 0, 1);
mix.loop(1, null, 0, 1);
mix.musicGain(0.18);
assert.deepEqual(log.map(take => take.type), ["music", "musicGain", "loop", "loop", "loop", "musicGain"]);
assert.equal(log[2].curve.length, 2);
assert.deepEqual(log[2].curve[1], { at: 0.45, gain: 0.65, pitch: 1.5 });
assert.deepEqual(log.slice(2, 5).map(take => take.stop), [0.85, 0.97, 0.88]);
assert.deepEqual(log[0].files, [
  { file: "tone48k.wav", gain: 1 },
  { file: "tone22k.wav", gain: 0.4, curve: [{ at: 0.45, value: 0 }] },
]);
assert.equal(mix.voice(), null);
assert.equal(mix.ensureContext(), null);
process.stdout.write(JSON.stringify(log));
