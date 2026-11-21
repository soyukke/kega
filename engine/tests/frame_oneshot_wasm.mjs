import assert from "node:assert/strict";
import { loadWasm } from "./wasm.mjs";

const [dist] = process.argv.slice(2);
if (!dist) {
  console.error("usage: node engine/tests/frame_oneshot_wasm.mjs <dist>");
  process.exit(2);
}

let played = [];
let music = [];
let notes = [];
let overlays = [];

const wasm = await loadWasm(dist, {
  play_sound: (host, id, gain, pitch) => played.push({ id, gain, pitch }),
  set_music: (host, song, now, layer, rate, cut, level, muted, gain, fadeMs) => music.push({ song, now, layer, rate, cut, level, muted, gain, fadeMs }),
  give_note: (host, kind, a, b, c) => notes.push({ kind, a, b, c }),
  draw_overlay: (host, kind, key) => overlays.push({ kind, key }),
});

function emit(app) {
  played = [];
  music = [];
  notes = [];
  overlays = [];
  wasm.probe_emit(app);
  return { played: [...played], music: [...music], notes: [...notes], overlays: [...overlays] };
}

// 1. Forgot open_frame in app_frame (issue #73 scenario): oneshots fire once and never replay on idle frames.
{
  const app = wasm.probe_new();
  wasm.probe_open_frame(app);
  wasm.probe_play(app, 2);
  wasm.probe_cut(app);
  wasm.probe_note(app, 1002, 1, 2, 3);
  wasm.probe_frame(app, 0, 1, 1, 10);
  const fpBefore = wasm.probe_fingerprint(app);
  const first = emit(app);
  const fpAfter = wasm.probe_fingerprint(app);
  assert.equal(fpBefore, fpAfter, "emit_frame must not alter frame_fingerprint");
  assert.deepEqual(first.played.map((s) => s.id), [2]);
  assert.equal(first.music[0].cut, 1);
  assert.deepEqual(first.notes, [{ kind: 1002, a: 1, b: 2, c: 3 }]);
  assert.deepEqual(first.overlays, [{ kind: 1, key: 10 }]);

  for (let f = 0; f < 5; f += 1) {
    wasm.probe_frame(app, 0, 1, 1, 11 + f);
    const idle = emit(app);
    assert.deepEqual(idle.played, []);
    assert.equal(idle.music[0].cut, 0);
    assert.deepEqual(idle.notes, []);
    assert.deepEqual(idle.overlays, [{ kind: 1, key: 11 + f }]);
  }
}

// 2. Forgot BOTH open_frame and close_frame everywhere, including no-op app_snapshot & early-return frames.
{
  const app = wasm.probe_new();
  wasm.probe_music(app, 3, 1250);
  wasm.probe_play(app, 5);
  wasm.probe_cut(app);
  wasm.probe_note(app, 1010, 4, 0, 0);
  wasm.probe_frame(app, 0, 1, 0, 20);
  const first = emit(app);
  assert.deepEqual(first.played.map((s) => s.id), [5]);
  assert.equal(first.music[0].cut, 1);
  assert.deepEqual(first.notes, [{ kind: 1010, a: 4, b: 0, c: 0 }]);

  // Duplicate emit (simulating no-op app_snapshot): no SFX, no cut, no notes, but overlay and retained music remain.
  wasm.probe_music(app, 3, 1500);
  const snap = emit(app);
  assert.deepEqual(snap.played, []);
  assert.equal(snap.music[0].cut, 0);
  assert.equal(snap.music[0].song, 3);
  assert.equal(snap.music[0].rate, 1500);
  assert.deepEqual(snap.notes, []);
  assert.deepEqual(snap.overlays, [{ kind: 1, key: 20 }]);

  // Early-return frame (no open_frame, no clear_frame, no close_frame): still no replay.
  wasm.probe_frame(app, 0, 0, 0, 0);
  const early = emit(app);
  assert.deepEqual(early.played, []);
  assert.equal(early.music[0].cut, 0);
  assert.deepEqual(early.notes, []);

  // Snapshot redraw (clear_frame + draw without open_frame/close_frame): still no replay, updated overlay shown.
  wasm.probe_frame(app, 0, 1, 0, 21);
  const redrawn = emit(app);
  assert.deepEqual(redrawn.played, []);
  assert.equal(redrawn.music[0].cut, 0);
  assert.deepEqual(redrawn.notes, []);
  assert.deepEqual(redrawn.overlays, [{ kind: 1, key: 21 }]);

  // 30 consecutive frames playing 1 SFX each without open_frame/close_frame: exceeds 24-slot buffer, never overflows or replays.
  for (let k = 0; k < 30; k += 1) {
    wasm.probe_play(app, k % 7);
    wasm.probe_frame(app, 0, 1, 0, 30 + k);
    const out = emit(app);
    assert.deepEqual(out.played.map((s) => s.id), [k % 7]);
    assert.equal(out.music[0].cut, 0);
    assert.deepEqual(out.notes, []);
  }
}

// 3. Multiple events in one frame + sound/note added AFTER clear_frame: all preserved in same frame, cleared next frame.
{
  const app = wasm.probe_new();
  wasm.probe_play(app, 1);
  wasm.probe_note(app, 1, 10, 0, 0);
  wasm.probe_frame(app, 0, 1, 0, 40);
  wasm.probe_play(app, 2);
  wasm.probe_note(app, 2, 20, 0, 0);
  const both = emit(app);
  assert.deepEqual(both.played.map((s) => s.id), [1, 2]);
  assert.deepEqual(both.notes, [
    { kind: 1, a: 10, b: 0, c: 0 },
    { kind: 2, a: 20, b: 0, c: 0 },
  ]);

  // Next frame: only a note is pushed before clear_frame; previous frame's sound is cleared, new note is kept.
  wasm.probe_note(app, 3, 30, 0, 0);
  wasm.probe_frame(app, 0, 1, 0, 41);
  const next = emit(app);
  assert.deepEqual(next.played, []);
  assert.deepEqual(next.notes, [{ kind: 3, a: 30, b: 0, c: 0 }]);
}

console.log("frame-oneshot wasm ok");
