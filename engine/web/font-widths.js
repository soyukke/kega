// 文字の幅の表を作る (kizu の font_widths.kizu・measure.kizu・mac_measure.kizu と同じ手順。どの host も同じ数になる)。
// 書体のファイルの cmap と hmtx から字の送り幅を読み (合字は GSUB の liga・rlig、隣り合う字の組の詰めは GPOS の kern か古い kern 表から)、文言ごとに「埋める印を除いた幅」(字の大きさ 1000 の時の単位) と、
// 埋める印の形 (番号と書き方) を event_text_width・event_text_shape でゲームに渡す。ゲームは measure.kizu の text_width・measure_text で使う。
// 同梱しない書体 (system_font) は見積もり (layout の検査と同じ: 空白 0.3・U+0800 より前 0.6・ほか 1.0)。

import { templateBreaks, textUnitsInfo } from "./overlay.js";
import { EVENT_TEXT_PIECES, MAX_TEXT_PIECES, textPieces } from "./text-lines.js";

const encoder = new TextEncoder();

export const EVENT_TEXT_WIDTH = 32;
export const EVENT_TEXT_SHAPE = 33;
// 文言の本文の区切り (set_break_middle を測る)。a は文言 + 4096 × (区切りの番号 + 32 × 書体)、b は前と後ろの字数と前の埋める印の数、c は前の幅 + 65536 × 消す空白の数。
export const EVENT_TEXT_BREAK = 35;

export function estimateAdvance(code) {
  if (code === 32) return 300;
  if (code < 2048) return 600;
  return 1000;
}

const u16 = (data, at) => (at < 0 || at + 2 > data.length ? 0 : data[at] * 256 + data[at + 1]);
const u32 = (data, at) => u16(data, at) * 65536 + u16(data, at + 2);
const i16 = (data, at) => {
  const value = u16(data, at);
  return value >= 32768 ? value - 65536 : value;
};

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
  const gpos = tableAt(data, base, "GPOS");
  const lookups = gpos >= 0 ? readLookups(data, gpos, ["kern"]) : [];
  const kern = lookups.length === 0 ? tableAt(data, base, "kern") : -1;
  const gsub = tableAt(data, base, "GSUB");
  const ligatures = gsub >= 0 ? readLookups(data, gsub, ["liga", "rlig"]) : [];
  return { data, units, hmtx, longMetrics, cmap: chosen, format: u16(data, chosen), lookups, kern, ligatures };
}

// GPOS・GSUB の tags の feature が指す lookup (番号の順、32 まで)。
function readLookups(data, table, tags) {
  if (u16(data, table) !== 1) return [];
  const features = table + u16(data, table + 6);
  const lookups = table + u16(data, table + 8);
  const chosen = [];
  const featureCount = u16(data, features);
  for (let k = 0; k < featureCount; k += 1) {
    const record = features + 2 + k * 6;
    if (record + 6 > data.length) return [];
    if (!tags.includes(String.fromCharCode(data[record], data[record + 1], data[record + 2], data[record + 3]))) continue;
    const feature = features + u16(data, record + 4);
    const indices = u16(data, feature + 2);
    for (let j = 0; j < indices; j += 1) {
      const index = u16(data, feature + 4 + j * 2);
      if (!chosen.includes(index) && chosen.length < 32) chosen.push(index);
    }
  }
  chosen.sort((a, b) => a - b);
  const total = u16(data, lookups);
  return chosen.filter((index) => index < total).map((index) => lookups + u16(data, lookups + 2 + index * 2));
}

function coverageIndex(data, at, glyph) {
  const format = u16(data, at);
  let low = 0;
  let high = u16(data, at + 2) - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (format === 1) {
      const found = u16(data, at + 4 + middle * 2);
      if (glyph < found) high = middle - 1;
      else if (glyph > found) low = middle + 1;
      else return middle;
    } else if (format === 2) {
      const range = at + 4 + middle * 6;
      if (glyph < u16(data, range)) high = middle - 1;
      else if (glyph > u16(data, range + 2)) low = middle + 1;
      else return u16(data, range + 4) + glyph - u16(data, range);
    } else return -1;
  }
  return -1;
}

function classOf(data, at, glyph) {
  const format = u16(data, at);
  if (format === 1) {
    const start = u16(data, at + 2);
    return glyph >= start && glyph < start + u16(data, at + 4) ? u16(data, at + 6 + (glyph - start) * 2) : 0;
  }
  if (format !== 2) return 0;
  let low = 0;
  let high = u16(data, at + 2) - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const range = at + 4 + middle * 6;
    if (glyph < u16(data, range)) high = middle - 1;
    else if (glyph > u16(data, range + 2)) low = middle + 1;
    else return u16(data, range + 4);
  }
  return 0;
}

const bitSet = (bits, bit) => Math.floor(bits / 2 ** bit) % 2 === 1;
const valueSize = (format) => {
  let size = 0;
  for (let bit = 0; bit < 8; bit += 1) if (bitSet(format, bit)) size += 2;
  return size;
};
const xAdvance = (data, at, format) => (bitSet(format, 2) ? i16(data, at + valueSize(format % 4)) : 0);
const MISS = { found: false, amount: 0, skip: false };

function pairIn(data, at, left, right) {
  const format = u16(data, at);
  const index = coverageIndex(data, at + u16(data, at + 2), left);
  if (index < 0) return MISS;
  const first = u16(data, at + 4);
  const second = u16(data, at + 6);
  const size1 = valueSize(first);
  const size2 = valueSize(second);
  if (format === 1) {
    if (index >= u16(data, at + 8)) return MISS;
    const set = at + u16(data, at + 10 + index * 2);
    const record = 2 + size1 + size2;
    let low = 0;
    let high = u16(data, set) - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const entry = set + 2 + middle * record;
      const glyph = u16(data, entry);
      if (right < glyph) high = middle - 1;
      else if (right > glyph) low = middle + 1;
      else return { found: true, amount: xAdvance(data, entry + 2, first) + xAdvance(data, entry + 2 + size1, second), skip: size2 > 0 };
    }
    return MISS;
  }
  if (format !== 2) return MISS;
  const class1 = classOf(data, at + u16(data, at + 8), left);
  const class2 = classOf(data, at + u16(data, at + 10), right);
  const class2Count = u16(data, at + 14);
  if (class1 >= u16(data, at + 12) || class2 >= class2Count) return MISS;
  const entry = at + 16 + (class1 * class2Count + class2) * (size1 + size2);
  return { found: true, amount: xAdvance(data, entry, first) + xAdvance(data, entry + size1, second), skip: size2 > 0 };
}

function lookupPair(data, lookup, left, right) {
  const kind = u16(data, lookup);
  const count = u16(data, lookup + 4);
  for (let k = 0; k < count; k += 1) {
    let sub = lookup + u16(data, lookup + 6 + k * 2);
    let subKind = kind;
    if (kind === 9 && u16(data, sub) === 1) {
      subKind = u16(data, sub + 2);
      sub += u32(data, sub + 4);
    }
    if (subKind === 2) {
      const hit = pairIn(data, sub, left, right);
      if (hit.found) return hit;
    }
  }
  return MISS;
}

function kernTablePair(data, at, left, right) {
  if (u16(data, at) !== 0) return 0;
  let total = 0;
  let sub = at + 4;
  const count = u16(data, at + 2);
  for (let k = 0; k < count; k += 1) {
    const length = u16(data, sub + 2);
    const coverage = u16(data, sub + 4);
    if (Math.floor(coverage / 256) === 0 && coverage % 16 === 1) {
      let low = 0;
      let high = u16(data, sub + 6) - 1;
      const key = left * 65536 + right;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const pair = sub + 14 + middle * 6;
        const found = u32(data, pair);
        if (key < found) high = middle - 1;
        else if (key > found) low = middle + 1;
        else {
          total += i16(data, pair + 4);
          low = high + 1;
        }
      }
    }
    if (length <= 0) return total;
    sub += length;
  }
  return total;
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

const glyphAdvance = (m, glyph) => (glyph <= 0 ? -1 : u16(m.data, m.hmtx + Math.min(glyph, m.longMetrics - 1) * 4));

export function fontAdvance(m, code) {
  return m ? glyphAdvance(m, glyphOf(m, code)) : -1;
}

const unitsOf = (m) => (m ? m.units : 1);
const toWidth = (sum, units) => Math.floor((sum * 2 + units) / (units * 2));

const newWidther = () => ({ total: 0, widest: 0, glyphs: [], codes: [] });

function ligatureAt(m, glyphs, lookup, at) {
  const data = m.data;
  const kind = u16(data, lookup);
  const subtables = u16(data, lookup + 4);
  for (let k = 0; k < subtables; k += 1) {
    let sub = lookup + u16(data, lookup + 6 + k * 2);
    let subKind = kind;
    if (kind === 7 && u16(data, sub) === 1) {
      subKind = u16(data, sub + 2);
      sub += u32(data, sub + 4);
    }
    if (subKind !== 4 || u16(data, sub) !== 1) continue;
    const index = coverageIndex(data, sub + u16(data, sub + 2), glyphs[at]);
    if (index < 0 || index >= u16(data, sub + 4)) continue;
    const set = sub + u16(data, sub + 6 + index * 2);
    const count = u16(data, set);
    for (let j = 0; j < count; j += 1) {
      const ligature = set + u16(data, set + 2 + j * 2);
      const parts = u16(data, ligature + 2);
      if (parts < 1 || at + parts > glyphs.length) continue;
      let same = true;
      for (let n = 1; n < parts; n += 1) if (glyphs[at + n] !== u16(data, ligature + 2 + n * 2)) same = false;
      if (same && u16(data, ligature) > 0) return { glyph: u16(data, ligature), parts };
    }
  }
  return { glyph: 0, parts: 0 };
}

// GSUB の liga・rlig の合字 (lookup の順に、前から)。
function joinLigatures(w, m) {
  for (const lookup of m.ligatures) {
    for (let at = 0; at < w.glyphs.length; at += 1) {
      const { glyph, parts } = ligatureAt(m, w.glyphs, lookup, at);
      if (parts === 0) continue;
      w.glyphs.splice(at, parts, glyph);
      w.codes.splice(at + 1, parts - 1);
    }
  }
}

// WHY: CJK の字 (U+2E80 から) が入る組は詰めない。Chrome は文の中の日本語を詰めず、測る幅を今と同じにするため。
const wideCode = (code) => code >= 11904;

// 隣り合う glyph の組の詰め (書体の単位)。GPOS の kern の lookup を順に引き、無ければ古い kern 表。
function pairUnits(m, left, right, skips) {
  if (m.lookups.length === 0) return { amount: m.kern < 0 ? 0 : kernTablePair(m.data, m.kern, left, right), skips: 0 };
  let amount = 0;
  let next = 0;
  m.lookups.forEach((lookup, k) => {
    if (bitSet(skips, k)) return;
    const hit = lookupPair(m.data, lookup, left, right);
    if (!hit.found) return;
    amount += hit.amount;
    if (hit.skip) next += 2 ** k;
  });
  return { amount, skips: next };
}

function flushRun(w, m) {
  if (w.glyphs.length === 0) return;
  joinLigatures(w, m);
  let units = 0;
  let skips = 0;
  w.glyphs.forEach((glyph, k) => {
    units += glyphAdvance(m, glyph);
    if (k === 0) return;
    if (wideCode(w.codes[k - 1]) || wideCode(w.codes[k])) {
      skips = 0;
      return;
    }
    const kerned = pairUnits(m, w.glyphs[k - 1], glyph, skips);
    units += kerned.amount;
    skips = kerned.skips;
  });
  w.total += units * 1000;
  w.glyphs = [];
  w.codes = [];
}

function addUnits(w, m, code) {
  if (code === 10) {
    flushRun(w, m);
    w.widest = Math.max(w.widest, w.total);
    w.total = 0;
    return;
  }
  const glyph = m ? glyphOf(m, code) : 0;
  if (m && glyphAdvance(m, glyph) >= 0 && w.glyphs.length < 2048) {
    w.glyphs.push(glyph);
    w.codes.push(code);
  } else {
    flushRun(w, m);
    w.total += estimateAdvance(code) * unitsOf(m);
  }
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

export const RUBY_SCALE_MILLI = 300;
export function rubyEnd(t, at, limit = t.length) {
  if (at + 10 > limit || latin(t, at, at + 6) !== "{ruby:") return -1;
  let colon = -1;
  for (let k = at + 6; k < limit && k < at + 256; k += 1) {
    const c = t[k];
    if (c === 123 || c === 10) return -1;
    if (c === 58 && colon < 0) colon = k;
    else if (c === 125) return colon > at + 6 && k > colon + 1 ? k : -1;
  }
  return -1;
}
export function rubyColon(t, at, close) {
  for (let k = at + 6; k < close; k += 1) if (t[k] === 58) return k;
  return -1;
}

// {icon:名前:倍率} の倍率 (1/1000。kizu の wrap.kizu の icon_scale_milli と同じ)。倍率の書けない時は名前の一部で 1000。
const MAX_ICON_SCALE = 8000;
function scaleThousandths(text) {
  if (!/^(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/.test(text)) return 0;
  const [whole, part = ""] = text.split(".");
  return Math.min(Math.min(Number(whole || 0), 1000) * 1000 + Number((part + "000").slice(0, 3)), MAX_ICON_SCALE);
}
export function iconParts(inside) {
  const colon = inside.lastIndexOf(":");
  if (colon <= 0) return { name: inside, scale: 1000 };
  const scale = scaleThousandths(inside.slice(colon + 1));
  return scale > 0 ? { name: inside.slice(0, colon), scale } : { name: inside, scale: 1000 };
}

// {icon:名前} の番号 (kizu の wrap.kizu の icon_named と同じ)。
export function iconNamed(names, inside) {
  const { name } = iconParts(inside);
  if (/^[0-9]+$/.test(name)) return Number(name);
  return names.findIndex((file) => file === name || (file.length > name.length && file[name.length] === "." && file.startsWith(name)));
}

function addSpanUnits(w, m, t, from, to) {
  const saved = w.total;
  w.total = 0;
  for (let k = from; k < to; ) {
    addUnits(w, m, codeAt(t, k));
    k += codeLength(t, k);
  }
  flushRun(w, m);
  const span = w.total;
  w.total = saved;
  return span;
}

// 1 つの文言の「埋める印を除いた幅」(字の大きさ 1000 の時)。icons(id) は絵の幅 ÷ 高さ × 1000 (整数)。
export function templateWidth(m, template, iconNames = [], icons = () => 1000) {
  const t = encoder.encode(template);
  const w = newWidther();
  const units = unitsOf(m);
  let k = 0;
  while (k < t.length) {
    const close = placeholderEnd(t, k);
    if (close >= 0) {
      k = close + 1;
      flushRun(w, m);
      continue;
    }
    const icon = iconEnd(t, k);
    if (icon >= 0) {
      const inside = new TextDecoder().decode(t.subarray(k + 6, icon));
      const id = iconNamed(iconNames, inside);
      flushRun(w, m);
      if (id >= 0 && id < 512) w.total += Math.floor((icons(id) * iconParts(inside).scale + 500) / 1000) * units;
      k = icon + 1;
      continue;
    }
    const ruby = rubyEnd(t, k);
    if (ruby >= 0) {
      const colon = rubyColon(t, k, ruby);
      flushRun(w, m);
      const baseSum = addSpanUnits(w, m, t, k + 6, colon);
      const readSum = addSpanUnits(w, m, t, colon + 1, ruby);
      w.total += Math.max(baseSum, Math.floor((readSum * RUBY_SCALE_MILLI + 500) / 1000));
      k = ruby + 1;
      continue;
    }
    addUnits(w, m, codeAt(t, k));
    k += codeLength(t, k);
  }
  flushRun(w, m);
  return toWidth(Math.max(w.widest, w.total), units);
}

export function charWidth(m, code) {
  const w = newWidther();
  addUnits(w, m, code);
  flushRun(w, m);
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

export const MAX_TEXT_SHAPES = 4096;
export const MAX_MEASURED_TEXTS = 4096;

// 埋める印の形 (全部、出てくる順)。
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
  return codes;
}

// 印を 3 つずつ event_text_shape の b (1 つ目と 2 つ目) と c (3 つ目) に詰める。
export function shapeEvents(codes) {
  const out = [];
  for (let k = 0; k < codes.length; k += 3) out.push([(codes[k] ?? 0) + (codes[k + 1] ?? 0) * 16384, codes[k + 2] ?? 0]);
  return out;
}

// 今の言語の表 (byId) と書体の寸法 (metrics[番号]。null は見積もり) から、ゲームへ渡す event を順に send に送る。
export function sendWidths(post, language, byId, metrics, iconNames = [], icons = () => 1000) {
  const queued = [];
  const send = (kind, a, b, c) => queued.push([kind, a, b, c]);
  if (byId.length > MAX_MEASURED_TEXTS) console.warn(`measure_text: 文言が上限 (${MAX_MEASURED_TEXTS} 個) を超え、超えた文言の幅を測らない`);
  const count = Math.min(byId.length, MAX_MEASURED_TEXTS);
  metrics.forEach((m, font) => {
    for (let code = 32; code < 128; code += 1) send(EVENT_TEXT_WIDTH, font, -code, charWidth(m, code));
    for (let id = 0; id < count; id += 1) {
      const text = byId[id];
      if (!text) continue;
      send(EVENT_TEXT_WIDTH, font, id, clamp(templateWidth(m, text, iconNames, icons), 0, 65534) + 65536 * textUnitsInfo(text));
      const bytes = encoder.encode(text);
      templateBreaks(text).forEach((b, k) => {
        const prefix = clamp(templateWidth(m, new TextDecoder().decode(bytes.subarray(0, b.left)), iconNames, icons), 0, 65534);
        const info = clamp(b.before, 0, 2047) + 2048 * clamp(b.after, 0, 2047) + 4194304 * Math.min(b.holes, 127);
        send(EVENT_TEXT_BREAK, id + MAX_MEASURED_TEXTS * (k + 32 * font), info, prefix + 65536 * Math.min(b.skip, 255));
      });
    }
  });
  let shapes = 0;
  let pieces = 0;
  for (let id = 0; id < count; id += 1) {
    const text = byId[id];
    if (!text) continue;
    const codes = templateShape(text);
    for (const [b, c] of shapeEvents(codes)) send(EVENT_TEXT_SHAPE, id, b, c);
    shapes += codes.length;
    const tokens = textPieces(text, iconNames, icons);
    for (let k = 0; k < tokens.length; k += 2) send(EVENT_TEXT_PIECES, id + MAX_MEASURED_TEXTS * k, tokens[k], tokens[k + 1] ?? 0);
    pieces += tokens.length;
  }
  if (shapes > MAX_TEXT_SHAPES) console.warn(`measure_text: 埋める印が上限 (${MAX_TEXT_SHAPES} 個) を超え、超えた文言の幅を短く測る`);
  if (pieces > MAX_TEXT_PIECES) console.warn(`measure_lines: 文の並びが上限 (${MAX_TEXT_PIECES} 個) を超え、超えた文言の行を見積もる`);
  post(EVENT_TEXT_SHAPE, -1, Math.min(Math.max(language, 0), 1023) + 1024 * queued.length, byId.length);
  for (const [kind, a, b, c] of queued) post(kind, a, b, c);
}
