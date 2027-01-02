import { test } from "node:test";
import assert from "node:assert/strict";

const LOOP = 4;
const SOUNDS = { bgm_day: {}, bgm_day_top: {}, bgm_day_2: { loop: 2 }, bgm_night: {}, hit: {} };

class Param {
  constructor() {
    this.value = 1;
    this.calls = [];
  }
  setValueAtTime(value, at) {
    this.calls.push([value, at]);
  }
  setTargetAtTime(value, at, glide) {
    this.calls.push([value, at, glide]);
  }
  linearRampToValueAtTime(value, at) {
    this.calls.push([value, at]);
  }
  exponentialRampToValueAtTime(value, at) {
    this.calls.push([value, at]);
  }
  cancelScheduledValues() {}
}

let count = 0;
async function open(state = "running") {
  let context;
  const started = [];
  const node = (extra) => ({ connect: (to) => to, ...extra });
  globalThis.AudioContext = class {
    constructor() {
      context = this;
      this.currentTime = 0;
      this.state = state;
      this.destination = {};
      this.asked = [];
    }
    suspend() {
      return this.turn("suspended");
    }
    resume() {
      return this.turn("running");
    }
    async turn(next) {
      this.asked.push(next);
      await null;
      if (this.state === next) return;
      this.state = next;
      this.onstatechange?.();
    }
    createGain() {
      return node({ gain: new Param() });
    }
    createDynamicsCompressor() {
      return node({ threshold: new Param(), ratio: new Param(), attack: new Param(), release: new Param() });
    }
    createBufferSource() {
      const source = node({ playbackRate: new Param(), stop: (at) => (source.stopped = at) });
      source.connect = (gain) => {
        source.gain = gain.gain;
        return gain;
      };
      source.start = (at, offset = 0) => started.push({ file: source.buffer.file, at, offset, source });
      return source;
    }
    async decodeAudioData(file) {
      return { file, duration: LOOP };
    }
  };
  globalThis.fetch = async (url) => {
    const file = String(url).split("/").at(-1);
    if (file === "manifest.json") return { ok: true, json: async () => ({ bar: 2, sounds: Object.fromEntries(Object.entries(SOUNDS).map(([name, more]) => [name, { file: name, ...more }])) }) };
    return { ok: true, arrayBuffer: async () => file };
  };
  count += 1;
  const sound = await import(`../../web/audio.js?case=${count}`);
  await sound.open("http://x/audio/");
  sound.ensureContext();
  return { sound, started, context, to: (time) => (context.currentTime = time) };
}

function coverable() {
  const listeners = [];
  const page = { hidden: false, addEventListener: (name, call) => name === "visibilitychange" && listeners.push(call) };
  globalThis.document = page;
  return {
    async cover(hidden) {
      page.hidden = hidden;
      for (const call of listeners) call();
      await new Promise(setImmediate);
    },
    uncover: () => delete globalThis.document,
  };
}

const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} != ${want}`);

test("鳴り始めた後に読めた層は、鳴っている土台と同じ位置から加わる", async () => {
  const { sound, started, to } = await open();
  await sound.fetchSounds(["bgm_day"]);
  sound.layerVolumes([1, 0.5, 0.25, 0, 0, 0, 0, 0]);
  sound.music("day", "now");
  assert.deepEqual(started.map((s) => [s.file, s.at, s.offset]), [["bgm_day", 0.02, 0]]);
  to(5);
  await sound.fetchSounds(["hit", "bgm_day_top", "bgm_day_2"]);
  assert.deepEqual(started.map((s) => s.file), ["bgm_day", "bgm_day_top", "bgm_day_2"]);
  const [, top, second] = started;
  near(top.at, 5.1);
  near(top.offset, 5.08 % LOOP);
  near(second.offset, 5.08 % 2);
  assert.equal(top.source.gain.value, 0);
  assert.deepEqual(top.source.gain.calls.at(-1), [0.5, 5.1, 0.25]);
  assert.deepEqual(second.source.gain.calls.at(-1), [0.25, 5.1, 0.25]);
  sound.layerVolumes([1, 1, 0.25, 0, 0, 0, 0, 0]);
  assert.deepEqual(top.source.gain.calls.at(-1), [1, 5.1, 0.25]);
  sound.music("day", "now");
  await sound.fetchSounds(["bgm_night"]);
  assert.equal(started.length, 3);
});

test("加わるのを待つ間に速さが変わった層は、変わった速さで進んだ所から始め直す", async () => {
  const { sound, started, to } = await open();
  await sound.fetchSounds(["bgm_day"]);
  sound.music("day", "now");
  to(1.02);
  await sound.fetchSounds(["bgm_day_top"]);
  to(1.07);
  sound.soundSpeed(0.5);
  const [, waiting, top] = started;
  assert.equal(started.length, 3);
  assert.ok("stopped" in waiting.source);
  near(top.at, waiting.at);
  near(waiting.offset, 1.1);
  near(top.offset, 1.05 + 0.05 * 0.5 + 0.5 * 0.04 * (1 - Math.exp(-0.05 / 0.04)));
  to(1.2);
  sound.soundSpeed(0.6);
  assert.equal(started.length, 3);
  assert.deepEqual(top.source.playbackRate.calls.at(-1), [0.6, 1.2, 0.04]);
});

test("次の小節を待っている曲にも、読めた層が頭から加わる", async () => {
  const { sound, started, to } = await open();
  await sound.fetchSounds(["bgm_day", "bgm_night"]);
  sound.music("night", "now");
  to(1);
  sound.music("day", "bar");
  await sound.fetchSounds(["bgm_day_top"]);
  const [, day, top] = started;
  near(day.at, 2.02);
  near(top.at, day.at);
  assert.equal(top.offset, 0);
});

test("曲が始まる直前に読めた層は、始まる前に速さが変わっても土台とそろう", async () => {
  const { sound, started, to } = await open();
  await sound.fetchSounds(["bgm_day", "bgm_night"]);
  sound.music("night", "now");
  to(1);
  sound.music("day", "bar");
  to(1.97);
  await sound.fetchSounds(["bgm_day_top"]);
  to(1.98);
  sound.soundSpeed(0.5);
  const [, day, , top] = started;
  near(day.at, 2.02);
  near(top.at, 2.07);
  near(top.offset, 0.05 * 0.5);
  assert.deepEqual(day.source.playbackRate.calls.at(-1), [0.5, 1.98]);
});

test("位置は聞こえている曲の物で、繰り返すと 0 に戻り、鳴っていなければ null", async () => {
  const { sound, context, to } = await open("suspended");
  assert.equal(sound.musicPosition(), null);
  sound.music("day", "now");
  to(1);
  assert.equal(sound.musicPosition(), null);
  to(0);
  await sound.fetchSounds(["bgm_day", "bgm_night"]);
  assert.equal(sound.musicPosition(), null);
  context.state = "running";
  assert.equal(sound.musicPosition(), null);
  to(1.0201);
  assert.deepEqual(sound.musicPosition(), { name: "day", ms: 1000 });
  sound.setMuted(true);
  sound.musicGain(0);
  to(5.2701);
  assert.deepEqual(sound.musicPosition(), { name: "day", ms: 1250 });
  sound.music("night", "bar");
  to(6.01);
  assert.deepEqual(sound.musicPosition(), { name: "day", ms: 1990 });
  to(6.0301);
  assert.deepEqual(sound.musicPosition(), { name: "night", ms: 10 });
  sound.music("day", "now", 2);
  to(7.0501);
  assert.equal(sound.musicPosition().name, "day");
  context.state = "suspended";
  assert.equal(sound.musicPosition(), null);
  context.state = "running";
  sound.tapeStop();
  assert.equal(sound.musicPosition(), null);
  sound.music("night", "now");
  to(8);
  sound.music(null, "bar");
  assert.equal(sound.musicPosition().name, "night");
  to(10);
  assert.equal(sound.musicPosition(), null);
});

test("頁が隠れると時計ごと止まり、戻ると続きから鳴る。ブラウザが止めていた音は勝手に鳴らさない", async (t) => {
  const page = coverable();
  t.after(page.uncover);
  const { sound, context, to } = await open();
  await sound.fetchSounds(["bgm_day"]);
  sound.music("day", "now");
  to(1.02);
  await page.cover(true);
  assert.equal(context.state, "suspended");
  assert.deepEqual(sound.musicPosition(), { name: "day", ms: 1000 });
  sound.unlock();
  await new Promise(setImmediate);
  assert.equal(context.state, "suspended");
  await page.cover(false);
  assert.equal(context.state, "running");
  to(1.52);
  assert.deepEqual(sound.musicPosition(), { name: "day", ms: 1500 });
  context.resume = async () => {
    throw new Error("操作が要る");
  };
  await page.cover(true);
  await page.cover(false);
  assert.equal(sound.musicPosition(), null);

  const locked = await open("suspended");
  await page.cover(true);
  await page.cover(false);
  assert.deepEqual(locked.context.asked, []);
});

test("ready を渡すと、ファイルは先に読み、音の機器は ready の後に開く", async () => {
  await open();
  const asked = [];
  let opened = 0;
  const [Device, request] = [globalThis.AudioContext, globalThis.fetch];
  globalThis.AudioContext = class extends Device {
    constructor() {
      super();
      opened += 1;
    }
  };
  globalThis.fetch = (url) => {
    asked.push(String(url).split("/").at(-1));
    return request(url);
  };
  count += 1;
  const sound = await import(`../../web/audio.js?case=${count}`);
  await sound.open("http://x/audio/");
  let ready;
  const read = sound.fetchSounds(["hit"], new Promise((done) => (ready = done)));
  await new Promise(setImmediate);
  assert.deepEqual([asked, opened], [["manifest.json", "hit"], 0]);
  ready();
  assert.deepEqual(await read, []);
  assert.equal(opened, 1);
});

test("AudioContext の無い所と録画では null", async () => {
  delete globalThis.AudioContext;
  count += 1;
  const sound = await import(`../../web/audio.js?case=${count}`);
  assert.equal(sound.musicPosition(), null);
  sound.capture(() => 0);
  assert.equal(sound.musicPosition(), null);
});
