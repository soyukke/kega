import assert from "node:assert/strict";
import { createPcmAudio } from "../web/pcm-audio.js";
import { loadWasm } from "./wasm.mjs";

const [dist] = process.argv.slice(2);
if (!dist) {
  console.error("usage: node engine/tests/pcm_audio_wasm.mjs <dist>");
  process.exit(2);
}

let clock = 0;
const createdBuffers = [];
const createdSources = [];
const context = {
  state: "running",
  get currentTime() {
    return clock;
  },
  resume() {
    return Promise.resolve();
  },
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    const buf = {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      copyToChannel(src, ch) {
        data[ch].set(src);
      },
      getChannelData(ch) {
        return data[ch];
      },
    };
    createdBuffers.push(buf);
    return buf;
  },
  createBufferSource() {
    const src = {
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      onended: null,
      started: null,
      stopped: false,
      connect(node) {
        return node;
      },
      disconnect() {},
      start(when, offset) {
        src.started = { when, offset };
      },
      stop() {
        src.stopped = true;
      },
    };
    createdSources.push(src);
    return src;
  },
  createGain() {
    return {
      gain: { value: 1 },
      connect(target) {
        return target;
      },
      disconnect() {},
    };
  },
};

const pcm = createPcmAudio({ getOutput: () => ({ context, destination: {} }) });
let notes = [];

const wasm = await loadWasm(dist, {
  pcm_begin: (host, slot, sampleRate, totalFrames) => pcm.begin(slot, sampleRate, totalFrames),
  pcm_chunk: (host, slot, pointer, length) => pcm.chunk(slot, host.readBytes(pointer, length)),
  pcm_end: (host, slot) => pcm.end(slot),
  pcm_clear: (host, slot) => pcm.clear(slot),
  give_note: (host, kind, a, b, c) => notes.push({ kind, a, b, c }),
});

function emitAndApply(app) {
  notes = [];
  wasm.probe_emit(app);
  const delivered = [...notes];
  pcm.applyNotes(delivered);
  return delivered;
}

const app = wasm.probe_new();

// Invalid upload rejected by kizu guard.
assert.equal(wasm.probe_upload_pcm(-1, 1000, 10000), 0);
assert.equal(wasm.probe_upload_pcm(0, 1000, 4000), 0);

// Multi-chunk stereo upload (1500 frames = 3000 f32 samples -> 3 chunks in emit.kizu) at 10 kHz = 150ms.
assert.equal(wasm.probe_upload_pcm(0, 1500, 10000), 1);

// Queue volume + play notes, emit once, verify oneshot doesn't replay on second emit.
wasm.probe_volume(app, 0, 800);
wasm.probe_play(app, 0, 50, 0);
const firstNotes = emitAndApply(app);
assert.equal(firstNotes.length, 2);
assert.equal(createdBuffers.length, 1);
assert.equal(createdBuffers[0].length, 1500);
assert.equal(createdBuffers[0].sampleRate, 10000);
// First frame was +2.0 / -2.0 and must be clamped to +1.0 / -1.0.
assert.equal(createdBuffers[0].getChannelData(0)[0], 1);
assert.equal(createdBuffers[0].getChannelData(1)[0], -1);
assert.equal(createdSources[0].started.offset, 0.05);
assert.equal(pcm.isPlaying(0), true);
assert.deepEqual(pcm.pollStates(), [{ slot: 0, positionMs: 50, playing: 1 }]);

// Duplicate emit must NOT re-emit pcm notes or restart playback.
const dupNotes = emitAndApply(app);
assert.equal(dupNotes.length, 0);
assert.equal(createdSources.length, 1);

// Advance 40ms -> 90ms, pause, verify frozen position.
clock += 0.04;
assert.deepEqual(pcm.pollStates(), [{ slot: 0, positionMs: 90, playing: 1 }]);
wasm.probe_pause(app, 0);
emitAndApply(app);
assert.equal(pcm.isPlaying(0), false);
assert.deepEqual(pcm.pollStates(), [{ slot: 0, positionMs: 90, playing: 0 }]);

// Seek to 120ms while paused, then stop -> 0ms, then clear.
wasm.probe_seek(app, 0, 120);
emitAndApply(app);
assert.deepEqual(pcm.pollStates(), [{ slot: 0, positionMs: 120, playing: 0 }]);
wasm.probe_stop(app, 0);
emitAndApply(app);
assert.deepEqual(pcm.pollStates(), [{ slot: 0, positionMs: 0, playing: 0 }]);
wasm.probe_clear_pcm(0);
assert.equal(pcm.isPlaying(0), false);

// web_set_pcm_array uploads an Array<f64> cleanly.
assert.equal(wasm.probe_upload_pcm_array(2, 600, 12000), 1);
wasm.probe_play(app, 2, 0, 0);
emitAndApply(app);
assert.equal(pcm.isPlaying(2), true);
assert.equal(createdBuffers.at(-1).length, 600);
assert.equal(createdBuffers.at(-1).sampleRate, 12000);
wasm.probe_clear_pcm(2);

console.log("pcm-audio wasm ok");
