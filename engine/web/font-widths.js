// 文字の幅の表を作る (kizu の font_widths.kizu・measure.kizu・mac_measure.kizu と同じ手順。どの host も同じ数になる)。
// 書体のファイルの cmap と hmtx から字の送り幅を読み、文言ごとに「埋める印を除いた幅」(字の大きさ 1000 の時の単位) と、
// 埋める印の形 (番号と書き方) を event_text_width・event_text_shape でゲームに渡す。ゲームは measure.kizu の text_width・measure_text で使う。
// 同梱しない書体 (system_font) は見積もり (layout の検査と同じ: 空白 0.3・U+0800 より前 0.6・ほか 1.0)。

const encoder = new TextEncoder();

export const EVENT_TEXT_WIDTH = 32;
export const EVENT_TEXT_SHAPE = 33;

export function estimateAdvance(code) {
  if (code === 32) return 300;
  if (code < 2048) return 600;
  return 1000;
}

const u16 = (data, at) => (at < 0 || at + 2 > data.length ? 0 : data[at] * 256 + data[at + 1]);
const u32 = (data, at) => u16(data, at) * 65536 + u16(data, at + 2);

function tableAt(data, base, tag) {
  const count = u16(data, base + 4);
  for (let k = 0; k < count; k += 1) {
    const record = base + 12 + k * 16;
    if (record + 16 > data.length) return -1;
    if (String.fromCharCode(data[record], data[record + 1], data[record + 2], data[record + 3]) === tag) return u32(data, record + 8);
  }
  return -1;
}

function pickCmap(data, cmap) {
  const count = u16(data, cmap + 2);
  let best = -1;
  let rank = 0;
  for (let k = 0; k < count; k += 1) {
    const record = cmap + 4 + k * 8;
    const platform = u16(data, record);
    const encoding = u16(data, record + 2);
    const at = cmap + u32(data, record + 4);
    const format = u16(data, at);
    let score = 0;
    if (format === 12 && (platform === 0 || (platform === 3 && encoding === 10))) score = 3;
    else if (format === 4 && (platform === 0 || (platform === 3 && (encoding === 1 || encoding === 0)))) score = 2;
    if (score > rank) {
      rank = score;
      best = at;
    }
  }
  return best;
}

// 書体のファイル (Uint8Array) の寸法。読めなければ null (見積もりになる)。ttc は最初の書体。
export function readMetrics(data) {
  if (!data || data.length < 12) return null;
  const base = data[0] === 116 && data[1] === 116 && data[2] === 99 && data[3] === 102 ? u32(data, 12) : 0;
  const head = tableAt(data, base, "head");
  const hhea = tableAt(data, base, "hhea");
  const hmtx = tableAt(data, base, "hmtx");
  const cmap = tableAt(data, base, "cmap");
  if (head < 0 || hhea < 0 || hmtx < 0 || cmap < 0) return null;
  const chosen = pickCmap(data, cmap);
  const units = u16(data, head + 18);
  const longMetrics = u16(data, hhea + 34);
  if (chosen < 0 || units <= 0 || longMetrics <= 0) return null;
  return { data, units, hmtx, longMetrics, cmap: chosen, format: u16(data, chosen) };
}

function glyphOf(m, code) {
  const { data, cmap: at } = m;
  if (m.format === 12) {
    let low = 0;
    let high = u32(data, at + 12) - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const group = at + 16 + middle * 12;
      const first = u32(data, group);
      const last = u32(data, group + 4);
      if (code < first) high = middle - 1;
      else if (code > last) low = middle + 1;
      else return u32(data, group + 8) + code - first;
    }
    return 0;
  }
  if (m.format !== 4 || code > 65535) return 0;
  const segments = Math.floor(u16(data, at + 6) / 2);
  const ends = at + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  let low = 0;
  let high = segments - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const end = u16(data, ends + middle * 2);
    const start = u16(data, starts + middle * 2);
    if (code > end) low = middle + 1;
    else if (code < start) high = middle - 1;
    else {
      const delta = u16(data, deltas + middle * 2);
      const offset = u16(data, offsets + middle * 2);
      if (offset === 0) return (code + delta) % 65536;
      const glyph = u16(data, offsets + middle * 2 + offset + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) % 65536;
    }
  }
  return 0;
}

export function fontAdvance(m, code) {
  if (!m) return -1;
  const glyph = glyphOf(m, code);
  if (glyph <= 0) return -1;
  return u16(m.data, m.hmtx + Math.min(glyph, m.longMetrics - 1) * 4);
}

const unitsOf = (m) => (m ? m.units : 1);
const toWidth = (sum, units) => Math.floor((sum * 2 + units) / (units * 2));

function addUnits(w, m, code) {
  if (code === 10) {
    w.widest = Math.max(w.widest, w.total);
    w.total = 0;
    return;
  }
  const advance = fontAdvance(m, code);
  w.total += advance >= 0 ? advance * 1000 : estimateAdvance(code) * unitsOf(m);
}

function codeAt(t, at) {
  const c = t[at];
  const n = t.length;
  if (c >= 240 && at + 3 < n) return (c % 8) * 262144 + (t[at + 1] % 64) * 4096 + (t[at + 2] % 64) * 64 + (t[at + 3] % 64);
  if (c >= 224 && at + 2 < n) return (c % 16) * 4096 + (t[at + 1] % 64) * 64 + (t[at + 2] % 64);
  if (c >= 192 && at + 1 < n) return (c % 32) * 64 + (t[at + 1] % 64);
  return c;
}

function codeLength(t, at) {
  const c = t[at];
  const n = t.length;
  if (c >= 240 && at + 3 < n) return 4;
  if (c >= 224 && at + 2 < n) return 3;
  if (c >= 192 && at + 1 < n) return 2;
  return 1;
}

const isPlaceholder = (inside) => inside === "name" || (inside.length > 0 && inside.charCodeAt(0) >= 48 && inside.charCodeAt(0) <= 52 && (inside.length === 1 || inside.charCodeAt(1) === 58));
const latin = (t, from, to) => String.fromCharCode(...t.subarray(from, to));

function placeholderEnd(t, k) {
  if (t[k] !== 123) return -1;
  let close = -1;
  for (let j = k + 1; j < t.length && j < k + 24 && close < 0; j += 1) if (t[j] === 125) close = j;
  if (close <= k + 1) return -1;
  return isPlaceholder(latin(t, k + 1, close)) ? close : -1;
}

function iconEnd(t, at) {
  if (at + 7 > t.length || latin(t, at, at + 6) !== "{icon:") return -1;
  for (let k = at + 6; k < t.length && k < at + 70; k += 1) if (t[k] === 125) return k > at + 6 ? k : -1;
  return -1;
}

// {icon:名前} の番号 (kizu の wrap.kizu の icon_named と同じ)。
export function iconNamed(names, name) {
  if (/^[0-9]+$/.test(name)) return Number(name);
  return names.findIndex((file) => file === name || (file.length > name.length && file[name.length] === "." && file.startsWith(name)));
}

// 1 つの文言の「埋める印を除いた幅」(字の大きさ 1000 の時)。icons(id) は絵の幅 ÷ 高さ × 1000 (整数)。
export function templateWidth(m, template, iconNames = [], icons = () => 1000) {
  const t = encoder.encode(template);
  const w = { total: 0, widest: 0 };
  const units = unitsOf(m);
  let k = 0;
  while (k < t.length) {
    const close = placeholderEnd(t, k);
    if (close >= 0) {
      k = close + 1;
      continue;
    }
    const icon = iconEnd(t, k);
    if (icon >= 0) {
      const id = iconNamed(iconNames, new TextDecoder().decode(t.subarray(k + 6, icon)));
      if (id >= 0 && id < 512) w.total += icons(id) * units;
      k = icon + 1;
      continue;
    }
    addUnits(w, m, codeAt(t, k));
    k += codeLength(t, k);
  }
  return toWidth(Math.max(w.widest, w.total), units);
}

export function charWidth(m, code) {
  const w = { total: 0, widest: 0 };
  addUnits(w, m, code);
  return toWidth(w.total, unitsOf(m));
}

function parseSpecBytes(spec) {
  const out = { group: false, width: 0, science: 0 };
  let k = 0;
  while (k < spec.length) {
    const c = spec.charCodeAt(k);
    if (c === 44) {
      out.group = true;
      k += 1;
    } else if (c === 101 || c === 48) {
      k += 1;
      let digits = 0;
      while (k < spec.length && spec.charCodeAt(k) >= 48 && spec.charCodeAt(k) <= 57) {
        digits = digits * 10 + spec.charCodeAt(k) - 48;
        k += 1;
      }
      if (c === 101) out.science = digits < 1 ? 3 : digits;
      else out.width = digits;
    } else k += 1;
  }
  return out;
}

const clamp = (v, low, high) => Math.min(Math.max(v, low), high);
function shapeCode(which, spec) {
  return clamp(which, 0, 7) + (spec.group ? 8 : 0) + clamp(spec.width, 0, 31) * 16 + clamp(spec.science, 0, 15) * 512 + 1;
}

// 埋める印の形 (3 つまで)。1 つ目と 2 つ目を b に、3 つ目を c に詰める (event_text_shape)。
export function templateShape(template) {
  const t = encoder.encode(template);
  const codes = [];
  let k = 0;
  while (k < t.length) {
    const close = placeholderEnd(t, k);
    if (close >= 0) {
      const inside = latin(t, k + 1, close);
      codes.push(inside === "name" ? shapeCode(5, parseSpecBytes("")) : shapeCode(inside.charCodeAt(0) - 48, parseSpecBytes(inside.length > 2 ? inside.slice(2) : "")));
      k = close + 1;
    } else k += 1;
  }
  const kept = codes.slice(0, 3);
  return [(kept[0] ?? 0) + (kept[1] ?? 0) * 16384, kept[2] ?? 0, kept.length];
}

// 今の言語の表 (byId) と書体の寸法 (metrics[番号]。null は見積もり) から、ゲームへ渡す event を順に send に送る。
export function sendWidths(send, language, byId, metrics, iconNames = [], icons = () => 1000) {
  send(EVENT_TEXT_SHAPE, -1, language, 0);
  const count = Math.min(byId.length, 2048);
  metrics.forEach((m, font) => {
    for (let code = 32; code < 128; code += 1) send(EVENT_TEXT_WIDTH, font, -code, charWidth(m, code));
    for (let id = 0; id < count; id += 1) {
      const text = byId[id];
      if (text) send(EVENT_TEXT_WIDTH, font, id, templateWidth(m, text, iconNames, icons));
    }
  });
  for (let id = 0; id < count; id += 1) {
    const text = byId[id];
    if (!text) continue;
    const [first, second, found] = templateShape(text);
    if (found > 0) send(EVENT_TEXT_SHAPE, id, first, second);
  }
}
