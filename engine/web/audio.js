// 音。ゲームに依存しない。BGM・ジングル・効果音はゲームの audio/manifest.json にある mp3 を名前で鳴らす。
// 何をいつ鳴らすかはロジックが決める。その場で合成する連続音はゲームが voice() の context と bus に足す (host の config.level)。
//
// - BGM の曲 name は bgm_<name> (層 0) と、あれば重ねる層 bgm_<name>_top (層 1)・bgm_<name>_2 … _7。全曲同じ拍で作り、切り替えは
//   次の小節の頭まで待ち、古い曲を半拍で消す (拍がずれない)。層ごとの大きさ (layerVolumes。ロジックの music_layer) で混ぜる。
// - ブラウザは最初の操作より前に音を出せないので、unlock を操作のたびに呼ぶ。

const MASTER = 0.9;
const BGM_GAIN = 0.55;
const SE_GAIN = 0.8;

let context = null;
let buffers = new Map();
let manifest = null;
let master = null;
let bgmBus = null;
let seBus = null;
let muted = false;
let bgmGain = 1;
let base = null;

// 鳴っている曲: { name, sources: [{ source, gain, layer, since }], envelope, startedAt, fullAt, length, position, at, from, goal, turnedAt, glide }
let current = null;
let outgoing = null;
let turnAt = 0;
// ロジックが最後に求めた曲 (null は止める)。読み込みが間に合わなかった曲は、読めた時にこれを鳴らす。
let wanted = null;
let wantedFade = -1;
// 録画中は鳴らさずに記録する: { clock: () => 動画の秒, events: [] }。
let recorder = null;

// 録画を始める。以後の music / play / tapeStop は鳴らさずに events へ積む (動画に後で重ねる)。
export function capture(clock) {
  recorder = { clock, events: [], song: null, track: null, loops: new Map() };
  if (bgmGain !== 1) recorder.events.push({ type: "musicGain", at: clock(), value: bgmGain });
  return recorder.events;
}

// 動画に重ねる時の、曲名 → ファイルと音量。
export function songFiles(name) {
  return layerFiles(name).map(({ file, layer }) => ({ file: manifest.sounds[file].file, gain: layer === 0 ? volumes[0] : volumes[layer] * 0.8 }));
}
let rate = 1;
// 全部の音の再生速度 (ロジックの sound_speed)。効果音・ループ・BGM の速さに掛ける (高さも一緒に変わる)。
let speedScale = 1;
// 鳴っている効果音: { source, pitch } (pitch は鳴らし始めの速さ。速さを変えた時に掛け直す)。
const effects = new Set();
// 替えた後に消えていく前の曲の音 (速さを変えた時に掛け直す)。
const leaving = new Set();
// 速さを寄せる時定数 (秒)。ループの LOOP_GLIDE と同じ。
const SPEED_GLIDE = 0.04;
const RATE_GLIDE = 0.08;
// 後から読めた層を加えるまでの余裕 (秒)。音の機器の 1 回分より短いと、始まりが遅れた分だけ土台とずれたままになる。
const JOIN_LEAD = 0.1;

const params = new URLSearchParams(globalThis.location?.search);

function isRecording() {
  return recorder !== null || params.has("record");
}

function isForcedMute() {
  if (params.has("at") || params.has("verify")) return true;
  if (!globalThis.__kegaMute && !params.has("mute")) return false;
  // WHY: the sound-speed test explicitly substitutes an offline renderer for AudioContext.
  return !(typeof OfflineAudioContext === "function" && globalThis.AudioContext?.prototype instanceof OfflineAudioContext);
}

function enablePlaybackSession() {
  try {
    const session = globalThis.navigator?.audioSession;
    if (session && session.type !== "playback") session.type = "playback";
  } catch {}
}

// WHY: 頁が隠れるとコマが止まり、ゲームは音を止められない。時計ごと止めると、曲に合わせた絵とずれずに続きから鳴る。
let resting = false;
const isHidden = () => globalThis.document?.hidden === true;
function followPage() {
  if (isHidden()) {
    if (context.state !== "running") return;
    resting = true;
    context.suspend().catch(() => {});
  } else if (resting) {
    context.resume().catch(() => {}).then(() => (resting = isHidden()));
  }
}

function initContext() {
  if (context || isRecording() || isForcedMute() || typeof AudioContext !== "function") return;
  enablePlaybackSession();
  context = new AudioContext();
  context.onstatechange = followPage;
  globalThis.document?.addEventListener("visibilitychange", followPage);
  master = context.createGain();
  master.gain.value = muted ? 0 : MASTER;
  // 重なっても割れないように、最後に軽く潰す。
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  master.connect(limiter).connect(context.destination);
  bgmBus = context.createGain();
  bgmBus.gain.value = BGM_GAIN * bgmGain;
  bgmBus.connect(master);
  seBus = context.createGain();
  seBus.gain.value = SE_GAIN;
  seBus.connect(master);
}

// 静的アセットを読まない場合でも動的 PCM 再生で共有する AudioContext と出力先を返す。
export function ensureContext() {
  if (isRecording() || isForcedMute()) return null;
  initContext();
  return context ? { context, destination: master } : null;
}

// dir はゲームの音の dir の URL (manifest.json と mp3 がある)。全部の音を読む。
export async function load(dir) {
  await open(dir);
  await fetchSounds(Object.keys(manifest.sounds));
}

async function readOnce(url, use) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return use(response);
}

// manifest.json だけを読み、音の名前 (manifest の sounds の名前) の列を返す。音は fetchSounds で読む。
export async function open(dir, read = readOnce) {
  base = dir;
  manifest = await read(new URL("manifest.json", base).href, (response) => response.json());
  return Object.keys(manifest.sounds);
}

// 名前 (manifest の sounds の名前、または曲の名前) → 読むファイルの名前 (曲は層のファイル全部)。
export function soundFiles(name) {
  if (!manifest) return [];
  return manifest.sounds[name] ? [name] : layers(name);
}

// 音の URL (manifest の名前から)。
export function soundUrl(name) {
  return new URL(manifest.sounds[name].file, base).href;
}

// 名前の音を読む。読めなかった音の「名前: 理由」の列を返す (1 つ読めなくても、ほかの音は鳴らす)。
// 読み終わる前に鳴らそうとした音は鳴らさない (効果音は捨て、ループと曲は読めた時から鳴る)。
// WHY: 音の機器を開くと 0.2 秒ほど頁が止まることがあるので、ready (Promise) があれば、ファイルだけ先に読み、開くのはその後にする。
export async function fetchSounds(names, ready, read = readOnce) {
  if (names.length === 0 || isRecording()) return [];
  const opened = Promise.resolve(ready).then(() => {
    const output = ensureContext()?.context;
    return { output, decoder: output ?? (typeof OfflineAudioContext === "function" ? new OfflineAudioContext(1, 1, 44100) : null) };
  });
  // 一度に取りに行くのは 4 本まで (小さなサーバーは同時の接続を受けきれない)。
  const failed = [];
  const queue = names.slice();
  async function worker() {
    for (let name = queue.shift(); name; name = queue.shift()) {
      try {
        const bytes = await read(soundUrl(name), (response) => response.arrayBuffer());
        const { output, decoder } = await opened;
        const buffer = await decoder?.decodeAudioData(bytes);
        if (output) buffers.set(name, buffer);
      } catch (error) {
        failed.push(`${name}: ${error.message}`);
      }
      if (wanted && current?.name !== wanted && layers(wanted).every((file) => buffers.has(file))) music(wanted, "now", wantedFade);
      joinLayers();
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (failed.length > 0) console.error("audio failed to load", failed);
  // 層が読めなかった曲は、読めた層だけで鳴らす。
  if (wanted && current?.name !== wanted) music(wanted, "now", wantedFade);
  return failed;
}

export function unlock() {
  if (isRecording() || isForcedMute()) return;
  enablePlaybackSession();
  initContext();
  if (!context) return;
  if (context.state !== "running") {
    context.resume?.()?.catch?.(() => {});
    try {
      const buffer = context.createBuffer(1, 1, 22050);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(0);
    } catch {}
  }
}

// 全部の音を消す / 戻す (消すかどうかはロジックが決めて覚える)。
export function setMuted(value) {
  if (muted === value) return;
  muted = value;
  if (master) master.gain.setTargetAtTime((muted || isForcedMute()) ? 0 : MASTER, context.currentTime, 0.02);
}

// BGM だけの大きさ (1 が元の大きさ。ロジックの music_volume)。
export function musicGain(value) {
  if (bgmGain === value) return;
  bgmGain = value;
  if (recorder) recorder.events.push({ type: "musicGain", at: recorder.clock(), value });
  if (bgmBus) bgmBus.gain.setTargetAtTime(BGM_GAIN * bgmGain, context.currentTime, 0.02);
}

// --- BGM ---------------------------------------------------------------------

// 曲名 → 同時に流すファイル ({ file, layer }。層 0 の土台と、あれば重ねる層 1..7)。
function layerFiles(name) {
  if (!manifest) return [];
  const names = [`bgm_${name}`, manifest.sounds[`bgm_${name}_top`] ? `bgm_${name}_top` : `bgm_${name}_1`];
  for (let k = 2; k < 8; k += 1) names.push(`bgm_${name}_${k}`);
  return names.flatMap((file, layer) => (manifest.sounds[file] ? [{ file, layer }] : []));
}
function layers(name) {
  return layerFiles(name).map((entry) => entry.file);
}
let volumes = [1, 0, 0, 0, 0, 0, 0, 0];

// WHY: the pace glides with setTargetAtTime, so the position is the integral of that curve and not pace * seconds.
function paceAt(song, time) {
  return song.goal + (song.from - song.goal) * Math.exp((song.turnedAt - time) / song.glide);
}
function positionAt(song, time) {
  const glided = Math.exp((song.turnedAt - song.at) / song.glide) - Math.exp((song.turnedAt - time) / song.glide);
  return song.position + (time - song.at) * song.goal + (song.from - song.goal) * song.glide * glided;
}

function nextBar(now) {
  if (!current) return now;
  if (!(manifest?.bar > 0) || !(current.goal > 0)) return now + 0.02;
  const position = positionAt(current, now);
  return now + (Math.ceil((position + 0.02 * current.goal) / manifest.bar) * manifest.bar - position) / current.goal;
}

function turnPace(song, now, glide) {
  if (!song) return;
  const goal = rate * speedScale;
  if (now < song.startedAt) Object.assign(song, { from: goal, goal, turnedAt: now });
  else Object.assign(song, { position: positionAt(song, now), at: now, from: paceAt(song, now), goal, turnedAt: now, glide });
}

function turnCurrent(now, glide) {
  if (!current) return;
  turnPace(current, now, glide);
  for (const entry of current.sources) {
    // WHY: Chrome starts a glide over when it was set before the source started, so a waiting source takes the pace at once.
    if (now < entry.since) joinLayer(current, entry, entry.since);
    else if (now < current.startedAt) entry.source.playbackRate.setValueAtTime(current.goal, now);
    else entry.source.playbackRate.setTargetAtTime(current.goal, now, glide);
  }
}

function songAt(time) {
  return time < turnAt ? outgoing : current;
}

export function musicPosition() {
  if (!context || (context.state !== "running" && !resting)) return null;
  const now = context.currentTime;
  const song = songAt(now);
  if (!song) return null;
  return { name: song.name, ms: Math.floor((positionAt(song, now) % song.length) * 1000) };
}

function loopLength(file) {
  return manifest.sounds[file].loop ?? buffers.get(file).duration;
}

function startLayer(song, entry, time, volume) {
  const source = context.createBufferSource();
  source.buffer = buffers.get(entry.file);
  source.loop = true;
  source.loopStart = 0;
  source.loopEnd = loopLength(entry.file);
  source.playbackRate.value = paceAt(song, time);
  if (song.from !== song.goal) source.playbackRate.setTargetAtTime(song.goal, time, song.glide);
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(gain).connect(song.envelope);
  source.start(time, positionAt(song, time) % source.loopEnd);
  Object.assign(entry, { source, gain, since: 0 });
}

function joinLayer(song, entry, time) {
  entry.source?.stop();
  startLayer(song, entry, time, 0);
  entry.since = time;
  entry.gain.gain.setTargetAtTime(volumes[entry.layer], time, 0.25);
}

function joinLayers() {
  if (!current) return;
  const time = Math.max(context.currentTime + JOIN_LEAD, current.startedAt);
  for (const entry of layerFiles(current.name)) {
    if (!buffers.has(entry.file) || current.sources.some(({ layer }) => layer === entry.layer)) continue;
    current.sources.push(entry);
    joinLayer(current, entry, time);
  }
}

// 曲を変える。at: "now" すぐ、"bar" 次の小節の頭、または秒 (context の時刻)。
export function music(name, at = "bar", seconds = -1) {
  if (recorder) {
    if (recorder.song === name) return;
    recorder.song = name;
    recorder.track = { type: "music", at: recorder.clock(), files: name ? songFiles(name) : [], fade: seconds };
    recorder.events.push(recorder.track);
    return;
  }
  if (isRecording() || isForcedMute()) return;
  wanted = name;
  wantedFade = seconds;
  if (!context || !manifest) return;
  if (current && current.name === name) return;
  if (name && !buffers.has(`bgm_${name}`)) return;
  const now = context.currentTime;
  const start = at === "now" || !current ? now + 0.02 : at === "bar" ? nextBar(now) : at;
  const barSec = manifest.bar > 0 ? manifest.bar : 1;
  const fade = seconds >= 0 ? seconds : (barSec / 8) / Math.max(0.01, rate * speedScale);
  outgoing = songAt(now);
  turnAt = start;
  if (current) {
    const envelope = current.envelope.gain;
    if (start <= current.startedAt) {
      envelope.cancelScheduledValues(0);
      envelope.setValueAtTime(0, now);
      for (const { source } of current.sources) {
        try { source.stop(now); } catch {}
        leaving.add(source);
        source.onended = () => leaving.delete(source);
      }
    } else {
      if (start >= current.fullAt || current.fullAt <= current.startedAt) {
        envelope.cancelScheduledValues(start);
        envelope.setValueAtTime(1, start);
      } else {
        const fraction = Math.max(0, Math.min(1, (start - current.startedAt) / (current.fullAt - current.startedAt)));
        envelope.cancelScheduledValues(start);
        envelope.linearRampToValueAtTime(fraction, start);
      }
      envelope.linearRampToValueAtTime(0, start + fade);
      for (const { source } of current.sources) {
        try { source.stop(start + fade); } catch {}
        leaving.add(source);
        source.onended = () => leaving.delete(source);
      }
    }
  }
  current = null;
  // まだ読めていない曲は鳴らさずに待つ (読めた時に load が鳴らす)。
  if (!name) return;
  const files = layerFiles(name).filter(({ file }) => buffers.has(file));
  const envelope = context.createGain();
  const fullAt = start + Math.max(0, seconds);
  envelope.gain.setValueAtTime(seconds > 0 ? 0 : 1, start);
  if (seconds > 0) envelope.gain.linearRampToValueAtTime(1, fullAt);
  envelope.connect(bgmBus);
  const pace = rate * speedScale;
  current = { name, sources: files, envelope, startedAt: start, fullAt, length: loopLength(`bgm_${name}`), position: 0, at: start, from: pace, goal: pace, turnedAt: now, glide: SPEED_GLIDE };
  for (const entry of files) startLayer(current, entry, start, volumes[entry.layer]);
}

// 層ごとの大きさ (0..1 の 8 つ。層 0 が土台)。
export function layerVolumes(values) {
  if (values.every((v, k) => v === volumes[k])) return;
  volumes = values.map((v) => Math.max(0, Math.min(1, v)));
  if (recorder?.song) {
    const { track } = recorder;
    const at = recorder.clock();
    songFiles(recorder.song).forEach(({ gain }, index) => {
      const file = track.files[index];
      if (at === track.at) {
        file.gain = gain;
        return;
      }
      if (file.curve?.at(-1)?.at === at) file.curve.pop();
      if ((file.curve?.at(-1)?.value ?? file.gain) !== gain) (file.curve ??= []).push({ at, value: gain });
    });
  }
  if (recorder || !current) return;
  for (const { gain, layer, since } of current.sources) gain.gain.setTargetAtTime(volumes[layer], Math.max(context.currentTime, since), 0.25);
}

// 重ねる層 1 の大きさ (0..1。layerVolumes の層 1 と同じ)。
export function intensity(value) {
  layerVolumes(volumes.map((v, k) => (k === 1 ? value : v)));
}

// スローの間は BGM も遅くする (テープを遅くしたように音程も下がる)。
export function speed(value) {
  if (recorder || !context || value === rate) return;
  rate = value;
  turnCurrent(context.currentTime, RATE_GLIDE);
}

// 全部の音の再生速度 (1 が元のまま)。鳴っている効果音・ループ・BGM にもすぐ掛け、SPEED_GLIDE で寄せる (毎フレーム変えても切れない)。
export function soundSpeed(value) {
  if (value === speedScale) return;
  if (recorder || !context) {
    speedScale = value;
    return;
  }
  const now = context.currentTime;
  speedScale = value;
  turnPace(outgoing, now, SPEED_GLIDE);
  turnCurrent(now, SPEED_GLIDE);
  for (const { source, pitch } of effects) source.playbackRate.setTargetAtTime(pitch * speedScale, now, SPEED_GLIDE);
  for (const playing of loops.values()) playing.source.playbackRate.setTargetAtTime(playing.pitch * speedScale, now, SPEED_GLIDE);
  for (const source of leaving) source.playbackRate.setTargetAtTime(rate * speedScale, now, SPEED_GLIDE);
}

// 失敗した時: テープが止まるように音程ごと落としてから止める。
export function tapeStop() {
  if (recorder) {
    recorder.events.push({ type: "music", at: recorder.clock(), files: [] });
    recorder.song = null;
    return;
  }
  wanted = null;
  if (!context || !current) return;
  const now = context.currentTime;
  for (const { source, gain } of current.sources) {
    source.playbackRate.setValueAtTime(source.playbackRate.value, now);
    source.playbackRate.exponentialRampToValueAtTime(0.08, now + 0.7);
    gain.gain.setValueAtTime(gain.gain.value, now + 0.4);
    gain.gain.linearRampToValueAtTime(0, now + 0.75);
    source.stop(now + 0.8);
  }
  current = null;
}

// --- 効果音 -------------------------------------------------------------------

// 鳴らす。pitch は再生速度 (1 が元の高さ)。jitter で毎回少しだけ変える。
export function play(name, { pitch = 1, gain = 1, jitter = 0.03 } = {}) {
  if (recorder) {
    if (manifest?.sounds[name]) recorder.events.push({ type: "se", at: recorder.clock(), file: manifest.sounds[name].file, pitch: pitch * speedScale, gain });
    return;
  }
  if (isRecording() || isForcedMute() || !context || !buffers.has(name)) return;
  const source = context.createBufferSource();
  source.buffer = buffers.get(name);
  const base = pitch * (1 + (Math.random() * 2 - 1) * jitter);
  source.playbackRate.value = base * speedScale;
  const g = context.createGain();
  g.gain.value = gain;
  source.connect(g).connect(seBus);
  const playing = { source, pitch: base };
  effects.add(playing);
  source.onended = () => effects.delete(playing);
  source.start();
}

// --- 繰り返しの効果音 (ループ) ----------------------------------------------------

// slot ごとの鳴っている音: { name, source, gain }。ロジックの loop_set が毎フレーム送る状態に合わせる。
const loops = new Map();
// 大きさと高さを変える速さ (秒。setTargetAtTime の時定数)。止める時もこの速さで消してから止める。
const LOOP_GLIDE = 0.04;

function stopLoop(slot) {
  const playing = loops.get(slot);
  if (!playing) return;
  loops.delete(slot);
  const now = context.currentTime;
  playing.gain.gain.cancelScheduledValues(now);
  playing.gain.gain.setTargetAtTime(0, now, LOOP_GLIDE);
  playing.source.stop(now + LOOP_GLIDE * 6);
}

// slot の繰り返しの音を name で鳴らし続ける (name が null か gain 0 なら止める)。録画の間は鳴らさない。
export function loop(slot, name, gain, pitch) {
  if (recorder) {
    const file = name && gain > 0 ? manifest?.sounds[name]?.file : null;
    const playing = recorder.loops.get(slot);
    let take = playing?.take;
    if (take && (!file || name !== playing.name)) {
      take.stop = recorder.clock();
      recorder.loops.delete(slot);
      take = null;
    }
    if (!file) return;
    if (!take) {
      take = { type: "loop", file, glide: LOOP_GLIDE, curve: [] };
      recorder.loops.set(slot, { name, take });
      recorder.events.push(take);
    }
    const last = take.curve.at(-1);
    const rate = pitch * speedScale;
    if (!last || last.gain !== gain || last.pitch !== rate) take.curve.push({ at: recorder.clock(), gain, pitch: rate });
    return;
  }
  if (isRecording() || isForcedMute() || !context) return;
  const playing = loops.get(slot);
  if (!name || gain <= 0 || !buffers.has(name)) {
    stopLoop(slot);
    return;
  }
  const now = context.currentTime;
  if (playing && playing.name === name) {
    if (playing.level !== gain) playing.gain.gain.setTargetAtTime(gain, now, LOOP_GLIDE);
    if (playing.pitch !== pitch) playing.source.playbackRate.setTargetAtTime(pitch * speedScale, now, LOOP_GLIDE);
    playing.level = gain;
    playing.pitch = pitch;
    return;
  }
  stopLoop(slot);
  const source = context.createBufferSource();
  source.buffer = buffers.get(name);
  source.loop = true;
  source.playbackRate.value = pitch * speedScale;
  const g = context.createGain();
  g.gain.setValueAtTime(0, now);
  g.gain.setTargetAtTime(gain, now, LOOP_GLIDE);
  source.connect(g).connect(seBus);
  source.start();
  loops.set(slot, { name, source, gain: g, level: gain, pitch });
}

// ゲームがその場で合成する音をつなぐ所 ({ context, bus }。bus は効果音と同じ大きさ・消音に従う)。
// 音を出せない間 (最初の操作の前) と録画の間は null。
export function voice() {
  if (isRecording() || isForcedMute() || !context) return null;
  return { context, bus: seBus };
}
