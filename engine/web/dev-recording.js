// ?dev 用の入力記録パーサ・シリアライザ・タイムライン管理 (DOM 非依存)。
// kega play (engine/kizu/engine/mac_play.kizu) の行形式 (frames / event / gap / shot / text) の上位互換。

export const DEFAULT_STEP_MICROS = 16667;
const EVENT_POINTER_MOVE = 3;

function parseIntStrict(token) {
  if (typeof token !== "string" || !/^-?\d+$/.test(token)) return null;
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : null;
}

export function parseRecording(text) {
  let stepMicros = DEFAULT_STEP_MICROS;
  let aspect = null;
  let pixels = null;
  let lang = null;
  let save = null;
  let open = null;
  const eventsByFrame = new Map();
  const frameMicros = new Map();
  const markers = [];
  let frame = 0;

  const pushEvent = (at, kind, a, b, c) => {
    let list = eventsByFrame.get(at);
    if (!list) {
      list = [];
      eventsByFrame.set(at, list);
    }
    list.push([kind, a, b, c]);
  };

  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    if (cmd === "frames") {
      const count = parseIntStrict(parts[1]);
      if (count !== null && count > 0) frame += count;
    } else if (cmd === "dt") {
      const micros = parseIntStrict(parts[1]);
      if (micros !== null && micros >= 0) {
        if (micros !== stepMicros) frameMicros.set(frame, micros);
        frame += 1;
      }
    } else if (cmd === "event") {
      const kind = parseIntStrict(parts[1]);
      if (kind === null) continue;
      const a = parseIntStrict(parts[2]) ?? 0;
      const b = parseIntStrict(parts[3]) ?? 0;
      const c = parseIntStrict(parts[4]) ?? 0;
      pushEvent(frame, kind, a, b, c);
    } else if (cmd === "micros") {
      const m = parseIntStrict(parts[1]);
      if (m !== null && m > 0) stepMicros = m;
    } else if (cmd === "aspect") {
      const v = parseIntStrict(parts[1]);
      if (v !== null && v > 0) aspect = v;
    } else if (cmd === "pixels") {
      const w = parseIntStrict(parts[1]);
      const h = parseIntStrict(parts[2]);
      if (w !== null && h !== null && w > 0 && h > 0) pixels = [w, h];
    } else if (cmd === "lang") {
      if (parts[1]) lang = parts[1];
    } else if (cmd === "save") {
      const slot = parseIntStrict(parts[1]);
      const val = parseIntStrict(parts[2]);
      if (slot !== null && val !== null) {
        save ??= {};
        save[slot] = val;
      }
    } else if (cmd === "open") {
      const theme = parseIntStrict(parts[1]);
      if (theme !== null && theme >= 0) {
        const rest = line.slice(cmd.length).trim().slice(parts[1].length).trim();
        open = { theme, text: rest };
      }
    } else if (cmd === "marker") {
      const label = line.slice(cmd.length).trim() || `frame ${frame}`;
      markers.push({ frame, label });
    }
    // gap / shot / text は kega play 互換のため無視する。
  }

  return {
    stepMicros,
    aspect,
    pixels,
    lang,
    save,
    open,
    eventsByFrame,
    frameMicros,
    totalFrames: frame,
    markers,
  };
}

export function serializeRecording(state, maxFrame = state.totalFrames) {
  const limit = Math.max(0, Math.min(state.totalFrames, Math.floor(maxFrame)));
  const stepMicros = state.stepMicros > 0 ? state.stepMicros : DEFAULT_STEP_MICROS;
  const lines = [];
  if (stepMicros !== DEFAULT_STEP_MICROS) lines.push(`micros ${stepMicros}`);
  if (Number.isInteger(state.aspect) && state.aspect > 0) lines.push(`aspect ${state.aspect}`);
  if (Array.isArray(state.pixels) && state.pixels.length === 2) lines.push(`pixels ${state.pixels[0]} ${state.pixels[1]}`);
  if (state.lang) lines.push(`lang ${state.lang}`);
  if (state.save && typeof state.save === "object") {
    const slots = Object.keys(state.save)
      .map((k) => Number(k))
      .filter((k) => Number.isInteger(k))
      .sort((a, b) => a - b);
    for (const slot of slots) {
      const val = state.save[slot];
      if (Number.isInteger(val)) lines.push(`save ${slot} ${val}`);
    }
  }
  if (state.open && Number.isInteger(state.open.theme)) {
    lines.push(state.open.text ? `open ${state.open.theme} ${state.open.text}` : `open ${state.open.theme}`);
  }

  const markerMap = new Map();
  for (const m of state.markers ?? []) {
    if (!Number.isInteger(m.frame) || m.frame < 0 || m.frame > limit) continue;
    let list = markerMap.get(m.frame);
    if (!list) {
      list = [];
      markerMap.set(m.frame, list);
    }
    list.push(String(m.label ?? "").replace(/[\r\n]+/g, " ").trim() || `frame ${m.frame}`);
  }

  let runFrames = 0;
  const flushFrames = () => {
    if (runFrames > 0) {
      lines.push(`frames ${runFrames}`);
      runFrames = 0;
    }
  };

  for (let f = 0; f <= limit; f += 1) {
    const mList = markerMap.get(f);
    if (mList) {
      flushFrames();
      for (const label of mList) lines.push(`marker ${label}`);
    }
    const evList = state.eventsByFrame.get(f);
    if (evList && evList.length > 0) {
      flushFrames();
      for (const [kind, a, b, c] of evList) {
        lines.push(`event ${kind} ${a} ${b} ${c}`);
      }
    }
    if (f < limit) {
      const custom = state.frameMicros?.get(f);
      if (custom !== undefined && custom !== stepMicros) {
        flushFrames();
        lines.push(`dt ${custom}`);
      } else {
        runFrames += 1;
      }
    }
  }
  flushFrames();
  return `${lines.join("\n")}\n`;
}

export function createTimeline(initial = null) {
  const base = initial ?? parseRecording("");
  const eventsByFrame = new Map();
  for (const [f, list] of base.eventsByFrame.entries()) {
    eventsByFrame.set(f, list.map((ev) => [...ev]));
  }
  const frameMicros = new Map(base.frameMicros);
  const markers = (base.markers ?? []).map((m) => ({ frame: m.frame, label: m.label }));
  let totalFrames = base.totalFrames;
  let stepMicros = base.stepMicros > 0 ? base.stepMicros : DEFAULT_STEP_MICROS;
  let aspect = base.aspect;
  let pixels = base.pixels ? [...base.pixels] : null;
  let lang = base.lang;
  let save = base.save ? { ...base.save } : null;
  let open = base.open ? { ...base.open } : null;

  return {
    get stepMicros() {
      return stepMicros;
    },
    get totalFrames() {
      return totalFrames;
    },
    get aspect() {
      return aspect;
    },
    get pixels() {
      return pixels;
    },
    get lang() {
      return lang;
    },
    get save() {
      return save;
    },
    get open() {
      return open;
    },
    get markers() {
      return markers;
    },
    setMeta(meta) {
      if (meta.stepMicros > 0) stepMicros = meta.stepMicros;
      if (meta.aspect !== undefined) aspect = meta.aspect;
      if (meta.pixels !== undefined) pixels = meta.pixels ? [...meta.pixels] : null;
      if (meta.lang !== undefined) lang = meta.lang;
      if (meta.save !== undefined) save = meta.save ? { ...meta.save } : null;
      if (meta.open !== undefined) open = meta.open ? { ...meta.open } : null;
    },
    eventsAt(frame) {
      return eventsByFrame.get(frame) ?? [];
    },
    microsAt(frame) {
      return frameMicros.get(frame) ?? stepMicros;
    },
    truncateAfter(frame) {
      const cut = Math.max(0, Math.floor(frame));
      for (const f of [...eventsByFrame.keys()]) {
        if (f > cut) eventsByFrame.delete(f);
      }
      for (const f of [...frameMicros.keys()]) {
        if (f >= cut) frameMicros.delete(f);
      }
      for (let i = markers.length - 1; i >= 0; i -= 1) {
        if (markers[i].frame > cut) markers.splice(i, 1);
      }
      totalFrames = cut;
    },
    recordEvent(frame, kind, a = 0, b = 0, c = 0) {
      const at = Math.max(0, Math.floor(frame));
      let list = eventsByFrame.get(at);
      if (!list) {
        list = [];
        eventsByFrame.set(at, list);
      }
      const ev = [Math.trunc(kind), Math.trunc(a), Math.trunc(b), Math.trunc(c)];
      if (ev[0] === EVENT_POINTER_MOVE && list.length > 0 && list[list.length - 1][0] === EVENT_POINTER_MOVE) {
        list[list.length - 1] = ev;
      } else {
        list.push(ev);
      }
    },
    advanceFrame(frame, micros = stepMicros) {
      const at = Math.max(0, Math.floor(frame));
      if (micros !== stepMicros) frameMicros.set(at, micros);
      else frameMicros.delete(at);
      if (at + 1 > totalFrames) totalFrames = at + 1;
    },
    addMarker(frame, label) {
      const at = Math.max(0, Math.floor(frame));
      const clean = String(label ?? "").replace(/[\r\n]+/g, " ").trim() || `frame ${at}`;
      markers.push({ frame: at, label: clean });
      markers.sort((x, y) => x.frame - y.frame);
    },
    mergeMarkers(extra) {
      if (!Array.isArray(extra)) return;
      for (const m of extra) {
        if (!m || !Number.isInteger(m.frame) || m.frame < 0) continue;
        const label = String(m.label ?? "").trim() || `frame ${m.frame}`;
        if (!markers.some((e) => e.frame === m.frame && e.label === label)) {
          markers.push({ frame: m.frame, label });
        }
      }
      markers.sort((x, y) => x.frame - y.frame);
    },
    toText(upToFrame = totalFrames) {
      return serializeRecording(
        {
          stepMicros,
          aspect,
          pixels,
          lang,
          save,
          open,
          eventsByFrame,
          frameMicros,
          totalFrames,
          markers,
        },
        upToFrame,
      );
    },
  };
}
