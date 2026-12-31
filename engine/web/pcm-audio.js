// 動的 PCM バッファ再生 (Web Audio)。ゲームに依存しない。
// ステレオ PCM 波形をスロット (0..15) へ登録・差し替えし、再生・一時停止・停止・シーク・音量・現在位置通知を扱う。
// ?record・?at・?verify (preview: true) では feature_pcm_audio を立てず、音声再生も現在位置イベントも出さない。

export const MAX_PCM_SLOTS = 16;
export const MIN_SAMPLE_RATE = 8000;
export const MAX_SAMPLE_RATE = 192000;
export const FEATURE_PCM_AUDIO = 1024;
export const EVENT_PCM_STATE = 30;
export const NOTE_PCM = {
  play: 1011,
  pause: 1012,
  stop: 1013,
  seek: 1014,
  volume: 1015,
};

function clampSample(v) {
  if (!Number.isFinite(v)) return 0;
  if (v < -1) return -1;
  if (v > 1) return 1;
  return v;
}

function frameToMs(frame, rate) {
  if (rate <= 0 || frame <= 0) return 0;
  return Math.floor((frame * 1000) / rate);
}

function msToFrame(ms, rate, total) {
  if (ms <= 0 || rate <= 0 || total <= 0) return 0;
  return Math.min(total, Math.floor((ms * rate) / 1000));
}

function validSlot(slot) {
  return Number.isInteger(slot) && slot >= 0 && slot < MAX_PCM_SLOTS;
}

export function createPcmAudio({ preview = false, getOutput = () => null } = {}) {
  let muted = false;
  const staging = new Array(MAX_PCM_SLOTS).fill(null);
  const slots = Array.from({ length: MAX_PCM_SLOTS }, () => ({
    sampleRate: 0,
    frames: 0,
    left: null,
    right: null,
    buffer: null,
    bufferContext: null,
    playing: false,
    looping: false,
    volume: 1,
    posFrame: 0,
    startedAt: 0,
    context: null,
    source: null,
    gainNode: null,
    reportedMs: 0,
    reportedPlaying: 0,
    streamNextTime: 0,
    streamGain: null,
    streamGainContext: null,
    streamSources: [],
  }));

  function stopStream(entry) {
    for (const src of entry.streamSources) {
      src.onended = null;
      try {
        src.stop();
      } catch {}
      try {
        src.disconnect();
      } catch {}
    }
    entry.streamSources.length = 0;
    entry.streamNextTime = 0;
  }

  function stopSource(entry) {
    const src = entry.source;
    entry.source = null;
    if (src) {
      src.onended = null;
      try {
        src.stop();
      } catch {}
      try {
        src.disconnect();
      } catch {}
    }
    const g = entry.gainNode;
    entry.gainNode = null;
    if (g) {
      try {
        g.disconnect();
      } catch {}
    }
  }

  function applyGain(entry) {
    const value = muted ? 0 : entry.volume;
    if (entry.gainNode) entry.gainNode.gain.value = value;
    if (entry.streamGain) entry.streamGain.gain.value = value;
  }

  function elapsedFrames(entry) {
    if (!entry.context) return 0;
    const dt = Math.max(0, entry.context.currentTime - entry.startedAt);
    return Math.floor(dt * entry.sampleRate);
  }

  function currentFrame(entry) {
    if (entry.frames <= 0) return 0;
    if (!entry.playing) return Math.max(0, Math.min(entry.frames, entry.posFrame));
    const elapsed = elapsedFrames(entry);
    if (entry.looping) return (entry.posFrame + elapsed) % entry.frames;
    const cur = entry.posFrame + elapsed;
    return cur >= entry.frames ? entry.frames : cur;
  }

  function isActive(entry) {
    if (!entry.playing || entry.frames <= 0) return false;
    if (entry.looping) return true;
    return entry.posFrame + elapsedFrames(entry) < entry.frames;
  }

  function install(slot, sampleRate, totalFrames, left, right) {
    const entry = slots[slot];
    stopSource(entry);
    stopStream(entry);
    entry.sampleRate = sampleRate;
    entry.frames = totalFrames;
    entry.left = left;
    entry.right = right;
    entry.buffer = null;
    entry.bufferContext = null;
    entry.playing = false;
    entry.looping = false;
    entry.posFrame = 0;
    entry.startedAt = 0;
    entry.context = null;
  }

  function begin(slot, sampleRate, totalFrames) {
    if (!validSlot(slot)) return 0;
    if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) return 0;
    if (!Number.isInteger(totalFrames) || totalFrames <= 0) return 0;
    if (preview) {
      staging[slot] = { sampleRate, totalFrames, written: 0, left: null, right: null };
      return 1;
    }
    staging[slot] = {
      sampleRate,
      totalFrames,
      written: 0,
      left: new Float32Array(totalFrames),
      right: new Float32Array(totalFrames),
    };
    return 1;
  }

  function chunk(slot, bytes) {
    if (!validSlot(slot) || !staging[slot]) return 0;
    const st = staging[slot];
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength % 8 !== 0) {
      staging[slot] = null;
      return 0;
    }
    const frames = bytes.byteLength / 8;
    if (st.written + frames > st.totalFrames) {
      staging[slot] = null;
      return 0;
    }
    if (preview) {
      st.written += frames;
      return 1;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < frames; i += 1) {
      st.left[st.written + i] = clampSample(view.getFloat32(i * 8, true));
      st.right[st.written + i] = clampSample(view.getFloat32(i * 8 + 4, true));
    }
    st.written += frames;
    return 1;
  }

  function end(slot) {
    if (!validSlot(slot) || !staging[slot]) return 0;
    const st = staging[slot];
    staging[slot] = null;
    if (st.written !== st.totalFrames) return 0;
    if (preview) return 1;
    install(slot, st.sampleRate, st.totalFrames, st.left, st.right);
    return 1;
  }

  function upload(slot, sampleRate, floats) {
    if (!validSlot(slot) || !floats || floats.length < 2 || floats.length % 2 !== 0) return 0;
    if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) return 0;
    const totalFrames = floats.length / 2;
    staging[slot] = null;
    if (preview) return 1;
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i += 1) {
      left[i] = clampSample(floats[i * 2]);
      right[i] = clampSample(floats[i * 2 + 1]);
    }
    install(slot, sampleRate, totalFrames, left, right);
    return 1;
  }

  function setSlot(slot, interleaved, sampleRate) {
    if (!validSlot(slot) || !interleaved || interleaved.length < 2 || interleaved.length % 2 !== 0) return false;
    if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) return false;
    if (preview) return true;
    const totalFrames = interleaved.length / 2;
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    for (let i = 0; i < totalFrames; i += 1) {
      left[i] = clampSample(interleaved[i * 2]);
      right[i] = clampSample(interleaved[i * 2 + 1]);
    }
    install(slot, sampleRate, totalFrames, left, right);
    return true;
  }

  function clear(slot) {
    if (!validSlot(slot)) return;
    staging[slot] = null;
    if (preview) return;
    const entry = slots[slot];
    stopSource(entry);
    stopStream(entry);
    if (entry.streamGain) {
      try {
        entry.streamGain.disconnect();
      } catch {}
      entry.streamGain = null;
      entry.streamGainContext = null;
    }
    entry.sampleRate = 0;
    entry.frames = 0;
    entry.left = null;
    entry.right = null;
    entry.buffer = null;
    entry.bufferContext = null;
    entry.playing = false;
    entry.looping = false;
    entry.posFrame = 0;
    entry.startedAt = 0;
    entry.context = null;
  }

  function play(slot, startMs = -1, loop = false) {
    if (preview || !validSlot(slot)) return;
    const entry = slots[slot];
    if (entry.frames <= 0 || !entry.left || !entry.right) return;
    const total = entry.frames;
    let startFrame = entry.posFrame;
    if (entry.playing && startMs < 0) startFrame = currentFrame(entry);
    if (startMs >= 0) startFrame = msToFrame(startMs, entry.sampleRate, total);
    else if (!loop && startFrame >= total) startFrame = 0;
    if (loop && startFrame >= total) startFrame = startFrame % total;
    stopSource(entry);
    if (!loop && startFrame >= total) {
      entry.posFrame = total;
      entry.playing = false;
      entry.looping = false;
      return;
    }
    const output = getOutput();
    if (!output?.context || !output?.destination) return;
    const { context, destination } = output;
    if (context.state === "suspended") context.resume?.()?.catch?.(() => {});
    if (!entry.buffer || entry.bufferContext !== context) {
      try {
        const buffer = context.createBuffer(2, total, entry.sampleRate);
        if (typeof buffer.copyToChannel === "function") {
          buffer.copyToChannel(entry.left, 0);
          buffer.copyToChannel(entry.right, 1);
        } else {
          buffer.getChannelData(0).set(entry.left);
          buffer.getChannelData(1).set(entry.right);
        }
        entry.buffer = buffer;
        entry.bufferContext = context;
      } catch {
        entry.buffer = null;
        entry.bufferContext = null;
        entry.playing = false;
        entry.looping = false;
        return;
      }
    }
    const source = context.createBufferSource();
    source.buffer = entry.buffer;
    source.loop = Boolean(loop);
    if (loop) {
      source.loopStart = 0;
      source.loopEnd = total / entry.sampleRate;
    }
    const gainNode = context.createGain();
    gainNode.gain.value = muted ? 0 : entry.volume;
    source.connect(gainNode);
    gainNode.connect(destination);
    source.onended = () => {
      if (!entry.looping && entry.source === source) {
        entry.posFrame = entry.frames;
        entry.playing = false;
        entry.source = null;
      }
    };
    entry.context = context;
    entry.source = source;
    entry.gainNode = gainNode;
    entry.posFrame = startFrame;
    entry.looping = Boolean(loop);
    entry.playing = true;
    entry.startedAt = context.currentTime;
    source.start(0, startFrame / entry.sampleRate);
  }

  function pause(slot) {
    if (preview || !validSlot(slot)) return;
    const entry = slots[slot];
    if (!entry.playing) return;
    entry.posFrame = currentFrame(entry);
    entry.playing = false;
    stopSource(entry);
  }

  function stop(slot) {
    if (preview || !validSlot(slot)) return;
    const entry = slots[slot];
    entry.playing = false;
    entry.looping = false;
    entry.posFrame = 0;
    stopSource(entry);
    stopStream(entry);
  }

  function stream(slot, sampleRate, floats) {
    if (!validSlot(slot) || !floats || floats.length < 2 || floats.length % 2 !== 0) return 0;
    if (!Number.isInteger(sampleRate) || sampleRate < MIN_SAMPLE_RATE || sampleRate > MAX_SAMPLE_RATE) return 0;
    if (preview) return 1;
    const output = getOutput();
    if (!output?.context || !output?.destination) return 1;
    const { context, destination } = output;
    if (context.state === "suspended") {
      context.resume?.()?.catch?.(() => {});
      if (context.state === "suspended") return 1;
    }
    const entry = slots[slot];
    stopSource(entry);
    entry.playing = false;
    entry.looping = false;
    if (!entry.streamGain || entry.streamGainContext !== context) {
      if (entry.streamGain) {
        try {
          entry.streamGain.disconnect();
        } catch {}
      }
      const gainNode = context.createGain();
      gainNode.gain.value = muted ? 0 : entry.volume;
      gainNode.connect(destination);
      entry.streamGain = gainNode;
      entry.streamGainContext = context;
      entry.streamNextTime = 0;
    }
    const frames = floats.length / 2;
    const duration = frames / sampleRate;
    const now = context.currentTime;
    const maxLead = 0.14;
    if (entry.streamNextTime > now + maxLead) return 1;
    const restarting = entry.streamNextTime < now + 0.004;
    const startAt = restarting ? now + 0.025 : entry.streamNextTime;
    let buffer;
    try {
      buffer = context.createBuffer(2, frames, sampleRate);
    } catch {
      return 0;
    }
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const fade = restarting ? Math.min(32, frames) : 0;
    for (let i = 0; i < frames; i += 1) {
      const ramp = fade > 0 && i < fade ? (i + 1) / fade : 1;
      left[i] = clampSample(floats[i * 2]) * ramp;
      right[i] = clampSample(floats[i * 2 + 1]) * ramp;
    }
    if (typeof buffer.copyToChannel === "function") {
      buffer.copyToChannel(left, 0);
      buffer.copyToChannel(right, 1);
    } else {
      buffer.getChannelData(0).set(left);
      buffer.getChannelData(1).set(right);
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(entry.streamGain);
    source.onended = () => {
      const idx = entry.streamSources.indexOf(source);
      if (idx >= 0) entry.streamSources.splice(idx, 1);
    };
    entry.streamSources.push(source);
    entry.streamNextTime = startAt + duration;
    source.start(startAt);
    return 1;
  }

  function seek(slot, posMs) {
    if (preview || !validSlot(slot)) return;
    const entry = slots[slot];
    if (entry.frames <= 0) return;
    const targetMs = Math.max(0, posMs);
    if (entry.playing) {
      play(slot, targetMs, entry.looping);
    } else {
      entry.posFrame = msToFrame(targetMs, entry.sampleRate, entry.frames);
    }
  }

  function setVolume(slot, gain) {
    if (!validSlot(slot)) return;
    const entry = slots[slot];
    const clamped = Number.isFinite(gain) ? Math.max(0, Math.min(2, gain)) : 1;
    entry.volume = clamped;
    applyGain(entry);
  }

  function setMuted(value) {
    const next = Boolean(value);
    if (muted === next) return;
    muted = next;
    for (const entry of slots) applyGain(entry);
  }

  function applyNotes(list) {
    if (preview || !list) return;
    for (const n of list) {
      if (n.kind === NOTE_PCM.play) play(n.a, n.b, n.c !== 0);
      else if (n.kind === NOTE_PCM.pause) pause(n.a);
      else if (n.kind === NOTE_PCM.stop) stop(n.a);
      else if (n.kind === NOTE_PCM.seek) seek(n.a, n.b);
      else if (n.kind === NOTE_PCM.volume) setVolume(n.a, n.b / 1000);
    }
  }

  function pollStates() {
    if (preview) return [];
    const updates = [];
    for (let slot = 0; slot < MAX_PCM_SLOTS; slot += 1) {
      const entry = slots[slot];
      if (entry.playing && !isActive(entry)) {
        entry.posFrame = entry.frames;
        entry.playing = false;
        stopSource(entry);
      }
      const playing = entry.playing ? 1 : 0;
      const positionMs = entry.frames > 0 ? frameToMs(currentFrame(entry), entry.sampleRate) : 0;
      if (playing === 1 || positionMs !== entry.reportedMs || playing !== entry.reportedPlaying) {
        entry.reportedMs = positionMs;
        entry.reportedPlaying = playing;
        updates.push({ slot, positionMs, playing });
      }
    }
    return updates;
  }

  function positionMs(slot) {
    if (!validSlot(slot) || slots[slot].frames <= 0) return 0;
    return frameToMs(currentFrame(slots[slot]), slots[slot].sampleRate);
  }

  function isPlaying(slot) {
    if (!validSlot(slot)) return false;
    return isActive(slots[slot]);
  }

  return {
    featureBit: () => (preview ? 0 : FEATURE_PCM_AUDIO),
    begin,
    chunk,
    end,
    upload,
    stream,
    setSlot,
    clear,
    play,
    pause,
    stop,
    seek,
    setVolume,
    setMuted,
    applyNotes,
    pollStates,
    positionMs,
    isPlaying,
  };
}
