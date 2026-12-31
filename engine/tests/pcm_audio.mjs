import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EVENT_PCM_STATE,
  FEATURE_PCM_AUDIO,
  MAX_PCM_SLOTS,
  NOTE_PCM,
  createPcmAudio,
} from "../web/pcm-audio.js";

function makeFakeAudio() {
  let time = 0;
  let resumed = 0;
  const createdBuffers = [];
  const createdSources = [];
  const destination = { id: "master" };

  const context = {
    state: "suspended",
    get currentTime() {
      return time;
    },
    set currentTime(v) {
      time = v;
    },
    resume() {
      resumed += 1;
      context.state = "running";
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
        connected: [],
        started: null,
        stopped: false,
        disconnected: false,
        connect(node) {
          src.connected.push(node);
          return node;
        },
        disconnect() {
          src.disconnected = true;
        },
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
      const node = {
        gain: { value: 1 },
        connected: [],
        disconnected: false,
        connect(target) {
          node.connected.push(target);
          return target;
        },
        disconnect() {
          node.disconnected = true;
        },
      };
      return node;
    },
  };

  return {
    context,
    destination,
    createdBuffers,
    createdSources,
    get resumed() {
      return resumed;
    },
    advance(seconds) {
      time += seconds;
    },
    getOutput() {
      return { context, destination };
    },
  };
}

function packInterleavedF32(values) {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  for (let i = 0; i < values.length; i += 1) view.setFloat32(i * 4, values[i], true);
  return new Uint8Array(buf);
}

test("chunked upload validates bounds, clamps samples, and replaces existing buffers safely", () => {
  const fake = makeFakeAudio();
  const pcm = createPcmAudio({ getOutput: fake.getOutput });
  assert.equal(pcm.featureBit(), FEATURE_PCM_AUDIO);
  assert.equal(FEATURE_PCM_AUDIO, 1024);
  assert.equal(EVENT_PCM_STATE, 30);
  assert.deepEqual(pcm.pollStates(), []);

  // Invalid registrations fail cleanly.
  assert.equal(pcm.begin(-1, 44100, 100), 0);
  assert.equal(pcm.begin(MAX_PCM_SLOTS, 44100, 100), 0);
  assert.equal(pcm.begin(0, 4000, 100), 0);
  assert.equal(pcm.begin(0, 200000, 100), 0);
  assert.equal(pcm.begin(0, 44100, 0), 0);
  assert.equal(pcm.end(0), 0);

  // Incomplete chunk upload is rejected on end.
  assert.equal(pcm.begin(0, 44100, 4), 1);
  assert.equal(pcm.chunk(0, packInterleavedF32([0.5, -0.5, 0.25, -0.25])), 1);
  assert.equal(pcm.end(0), 0);

  // Valid multi-chunk upload clamps out-of-range and NaN values.
  assert.equal(pcm.begin(0, 10000, 4), 1);
  assert.equal(pcm.chunk(0, packInterleavedF32([2.5, -3.0, Number.NaN, 0.25])), 1);
  assert.equal(pcm.chunk(0, packInterleavedF32([-0.5, 0.75, 0.0, 1.0])), 1);
  assert.equal(pcm.end(0), 1);

  pcm.play(0, 0, false);
  assert.equal(fake.resumed, 1);
  assert.equal(fake.createdBuffers.length, 1);
  const left = fake.createdBuffers[0].getChannelData(0);
  const right = fake.createdBuffers[0].getChannelData(1);
  assert.deepEqual([...left], [1, 0, -0.5, 0]);
  assert.deepEqual([...right], [-1, 0.25, 0.75, 1]);

  // Replacing an active slot stops and disconnects the old source and resets position to 0.
  const firstSource = fake.createdSources[0];
  pcm.setVolume(0, 0.6);
  const replacement = new Float32Array(16000 * 2); // 1 second at 16 kHz
  assert.equal(pcm.setSlot(0, replacement, 16000), true);
  assert.equal(firstSource.stopped, true);
  assert.equal(firstSource.disconnected, true);
  assert.equal(pcm.isPlaying(0), false);
  assert.equal(pcm.positionMs(0), 0);

  // Volume persists across buffer replacement.
  pcm.play(0, 250, false);
  const secondSource = fake.createdSources[1];
  assert.equal(secondSource.started.offset, 0.25);
  assert.equal(secondSource.connected[0].gain.value, 0.6);
});

test("play, pause, resume, seek, loop, completion, mute, and pollStates behave consistently", () => {
  const fake = makeFakeAudio();
  const pcm = createPcmAudio({ getOutput: fake.getOutput });
  // 1.0 second stereo buffer at 10 kHz.
  assert.equal(pcm.setSlot(1, new Float32Array(10000 * 2), 10000), true);

  // Start at 200ms via notes.
  pcm.applyNotes([
    { kind: NOTE_PCM.volume, a: 1, b: 750, c: 0 },
    { kind: NOTE_PCM.play, a: 1, b: 200, c: 0 },
  ]);
  assert.equal(pcm.isPlaying(1), true);
  assert.equal(pcm.positionMs(1), 200);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 200, playing: 1 }]);

  // Advance 300ms -> 500ms.
  fake.advance(0.3);
  assert.equal(pcm.positionMs(1), 500);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 500, playing: 1 }]);

  // Pause freezes position; next poll reports playing: 0 once, then stays silent while paused.
  pcm.applyNotes([{ kind: NOTE_PCM.pause, a: 1, b: 0, c: 0 }]);
  fake.advance(0.4);
  assert.equal(pcm.isPlaying(1), false);
  assert.equal(pcm.positionMs(1), 500);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 500, playing: 0 }]);
  assert.deepEqual(pcm.pollStates(), []);

  // Seek while paused updates position without starting playback.
  pcm.applyNotes([{ kind: NOTE_PCM.seek, a: 1, b: 750, c: 0 }]);
  assert.equal(pcm.isPlaying(1), false);
  assert.equal(pcm.positionMs(1), 750);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 750, playing: 0 }]);

  // Resume (startMs = -1) starts from 750ms and completes at 1000ms.
  pcm.applyNotes([{ kind: NOTE_PCM.play, a: 1, b: -1, c: 0 }]);
  assert.equal(fake.createdSources.at(-1).started.offset, 0.75);
  fake.advance(0.3);
  assert.equal(pcm.isPlaying(1), false);
  assert.equal(pcm.positionMs(1), 1000);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 1000, playing: 0 }]);
  assert.deepEqual(pcm.pollStates(), []);

  // Resuming after reaching the end restarts from 0ms.
  pcm.play(1, -1, false);
  assert.equal(fake.createdSources.at(-1).started.offset, 0);
  assert.equal(pcm.isPlaying(1), true);

  // Mute zeroes live gainNode, unmute restores slot volume (0.75).
  const activeGain = fake.createdSources.at(-1).connected[0];
  assert.equal(activeGain.gain.value, 0.75);
  pcm.setMuted(true);
  assert.equal(activeGain.gain.value, 0);
  pcm.setMuted(false);
  assert.equal(activeGain.gain.value, 0.75);

  // Looping wraps modulo duration and seek while playing preserves loop.
  pcm.applyNotes([{ kind: NOTE_PCM.play, a: 1, b: 800, c: 1 }]);
  assert.equal(fake.createdSources.at(-1).loop, true);
  fake.advance(0.5);
  assert.equal(pcm.isPlaying(1), true);
  assert.equal(pcm.positionMs(1), 300);
  pcm.applyNotes([{ kind: NOTE_PCM.seek, a: 1, b: 600, c: 0 }]);
  assert.equal(pcm.isPlaying(1), true);
  assert.equal(fake.createdSources.at(-1).loop, true);
  assert.equal(fake.createdSources.at(-1).started.offset, 0.6);

  // Stop resets to 0ms and reports once.
  pcm.applyNotes([{ kind: NOTE_PCM.stop, a: 1, b: 0, c: 0 }]);
  assert.equal(pcm.isPlaying(1), false);
  assert.equal(pcm.positionMs(1), 0);
  assert.deepEqual(pcm.pollStates(), [{ slot: 1, positionMs: 0, playing: 0 }]);
  assert.deepEqual(pcm.pollStates(), []);

  // Clear empties the slot cleanly.
  pcm.clear(1);
  assert.equal(pcm.isPlaying(1), false);
  assert.equal(pcm.positionMs(1), 0);
});

test("preview mode disables feature bit, never touches AudioContext, and emits no events", () => {
  let called = 0;
  const pcm = createPcmAudio({
    preview: true,
    getOutput() {
      called += 1;
      return null;
    },
  });
  assert.equal(pcm.featureBit(), 0);
  assert.equal(pcm.begin(0, 44100, 2), 1);
  assert.equal(pcm.chunk(0, packInterleavedF32([0.1, -0.1, 0.2, -0.2])), 1);
  assert.equal(pcm.end(0), 1);
  pcm.applyNotes([
    { kind: NOTE_PCM.play, a: 0, b: 0, c: 1 },
    { kind: NOTE_PCM.seek, a: 0, b: 50, c: 0 },
  ]);
  assert.equal(called, 0);
  assert.equal(pcm.isPlaying(0), false);
  assert.equal(pcm.positionMs(0), 0);
  assert.deepEqual(pcm.pollStates(), []);
});

test("stream schedules gapless chunks, caps latency, applies gain/mute, and clears cleanly", () => {
  const fake = makeFakeAudio();
  const pcm = createPcmAudio({ getOutput: fake.getOutput });

  assert.equal(pcm.stream(-1, 48000, new Float32Array([0.1, 0.1])), 0);
  assert.equal(pcm.stream(0, 4000, new Float32Array([0.1, 0.1])), 0);
  assert.equal(pcm.stream(0, 48000, new Float32Array([0.1])), 0);

  // While AudioContext is suspended and remains suspended, chunks are not queued.
  fake.context.resume = () => Promise.resolve();
  const chunk = new Float32Array(1600);
  chunk.fill(0.5);
  assert.equal(pcm.stream(0, 48000, chunk), 1);
  assert.equal(fake.createdSources.length, 0);

  // Interrupted AudioContext (iOS) does not queue chunks until running again.
  fake.context.state = "interrupted";
  assert.equal(pcm.stream(0, 48000, chunk), 1);
  assert.equal(fake.createdSources.length, 0);

  // Running context schedules chunks back-to-back with fade-in on restart.
  fake.context.state = "running";
  assert.equal(pcm.stream(0, 48000, chunk), 1);
  assert.equal(fake.createdSources.length, 1);
  const first = fake.createdSources[0];
  assert.equal(first.started.when, 0.025);
  assert.ok(fake.createdBuffers[0].getChannelData(0)[0] < 0.05);
  assert.equal(fake.createdBuffers[0].getChannelData(0)[31], 0.5);

  const dur = 800 / 48000;
  assert.equal(pcm.stream(0, 48000, chunk), 1);
  assert.equal(fake.createdSources.length, 2);
  const second = fake.createdSources[1];
  assert.ok(Math.abs(second.started.when - (0.025 + dur)) < 1e-6);
  assert.equal(fake.createdBuffers[1].getChannelData(0)[0], 0.5);

  // Gain and mute apply to the active stream gain node.
  const streamGain = first.connected[0];
  pcm.setVolume(0, 0.4);
  assert.equal(streamGain.gain.value, 0.4);
  pcm.setMuted(true);
  assert.equal(streamGain.gain.value, 0);
  pcm.setMuted(false);
  assert.equal(streamGain.gain.value, 0.4);

  // Pushing too far ahead drops excess chunks to keep latency bounded.
  for (let i = 0; i < 20; i += 1) assert.equal(pcm.stream(0, 48000, chunk), 1);
  assert.ok(fake.createdSources.length <= 10);

  // Clear stops all scheduled stream sources.
  pcm.clear(0);
  assert.equal(first.stopped, true);
  assert.equal(second.stopped, true);
});
