// set_wrap_mode・set_line_trim の字の行の分け方と、ゲームへ送る文言の並び (engine/kizu/engine/text_lines.kizu と同じ手順)。
// 字の幅は書体のファイルの ASCII の送り幅 (ほかの字は見積もり) の整数で決め、Mac・Windows・Web と measure_lines で同じ行にする。
import { RUBY_SCALE_MILLI, charWidth, estimateAdvance, iconNamed, iconParts, rubyColon, rubyEnd, templateWidth } from "./font-widths.js";

export const EVENT_TEXT_PIECES = 37;
export const MAX_TEXT_PIECES = 32768;
const MAX_UNITS = 2048;
const MAX_LINES = 32;
const SPACE = 1;
const NEWLINE = 2;
const WIDE = 4;
const NO_START = 8;
const NO_END = 16;
const COMMA = 32;

const encoder = new TextEncoder();
const codeAt = (t, at, n) => {
  const c = t[at];
  if (c < 128) return c;
  if (c >= 240 && at + 3 < n) return (c % 8) * 262144 + (t[at + 1] % 64) * 4096 + (t[at + 2] % 64) * 64 + (t[at + 3] % 64);
  if (c >= 224 && at + 2 < n) return (c % 16) * 4096 + (t[at + 1] % 64) * 64 + (t[at + 2] % 64);
  if (c >= 192 && at + 1 < n) return (c % 32) * 64 + (t[at + 1] % 64);
  return c;
};
const codeLength = (t, at) => (t[at] >= 240 ? 4 : t[at] >= 224 ? 3 : t[at] >= 192 ? 2 : 1);
const wideCode = (c) =>
  (c >= 4352 && c <= 4607) || (c >= 11904 && c <= 42191) || (c >= 44032 && c <= 55215) || (c >= 63744 && c <= 64255) || (c >= 65040 && c <= 65135) || (c >= 65280 && c <= 65519) || c >= 131072;
const NO_START_CODES = new Set([..."!),.:;?]}、。〉》」』】〕ー・…‥！），．：；？］｝ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ"].map((ch) => ch.codePointAt(0)));
const NO_END_CODES = new Set([..."([{〈《「『【〔（［｛"].map((ch) => ch.codePointAt(0)));
const breakComma = (c) => c === 12289 || c === 65292;
const JOINS = [
  [768, 879], [1155, 1161], [1425, 1469], [1552, 1562], [1611, 1631], [1648, 1648], [1750, 1756], [1759, 1764], [2304, 2307], [2362, 2364], [2366, 2383], [2385, 2391], [2402, 2403],
  [3633, 3633], [3636, 3642], [3655, 3662], [6832, 6911], [7616, 7679], [8204, 8205], [8400, 8447], [12441, 12442], [65024, 65039], [65056, 65071], [127995, 127999], [917536, 917631], [917760, 917999],
];
const joinsGrapheme = (c) => c >= 768 && JOINS.some(([a, b]) => c >= a && c <= b);
const regionalFlag = (c) => c >= 127462 && c <= 127487;

// at から始まる書記素の終わり (バイト)。limit の先は見ない。
export function graphemeEnd(t, at, limit) {
  const base = codeAt(t, at, limit);
  let k = Math.min(at + codeLength(t, at), limit);
  if (base === 10) return k;
  let joined = false;
  let pair = regionalFlag(base);
  while (k < limit) {
    const c = codeAt(t, k, limit);
    const step = Math.min(k + codeLength(t, k), limit);
    if (joined && c !== 123 && c !== 10) joined = false;
    else if (joinsGrapheme(c)) joined = c === 8205;
    else if (pair && regionalFlag(c)) pair = false;
    else return k;
    k = step;
  }
  return k;
}

function codeKind(c) {
  if (c === 32) return SPACE;
  if (c === 10) return NEWLINE;
  return (wideCode(c) ? WIDE : 0) + (NO_START_CODES.has(c) ? NO_START : 0) + (NO_END_CODES.has(c) ? NO_END : 0) + (breakComma(c) ? COMMA : 0);
}
const pieceClass = (c) => (c < 2048 ? 1 : 0) + (wideCode(c) ? 2 : 0) + (NO_START_CODES.has(c) ? 4 : 0) + (NO_END_CODES.has(c) ? 8 : 0) + (breakComma(c) ? 16 : 0);
const latin = (t, from, to) => String.fromCharCode(...t.subarray(from, to));
const isPlaceholder = (inside) => inside === "name" || (inside.length > 0 && inside.charCodeAt(0) >= 48 && inside.charCodeAt(0) <= 52 && (inside.length === 1 || inside.charCodeAt(1) === 58));
function placeholderEnd(t, k) {
  if (t[k] !== 123) return -1;
  let close = -1;
  for (let j = k + 1; j < t.length && j < k + 24 && close < 0; j += 1) if (t[j] === 125) close = j;
  if (close <= k + 1) return -1;
  return isPlaceholder(latin(t, k + 1, close)) ? close : -1;
}
function iconEnd(t, at, limit) {
  if (at + 7 > limit || latin(t, at, at + 6) !== "{icon:") return -1;
  for (let k = at + 6; k < limit && k < at + 70; k += 1) if (t[k] === 125) return k > at + 6 ? k : -1;
  return -1;
}
const iconWidth = (ratio, inside) => Math.floor((ratio * iconParts(inside).scale + 500) / 1000);
const rubyUnits = (base, reading) => Math.max(base, Math.floor((reading * RUBY_SCALE_MILLI + 500) / 1000), 1);
const rubyUnitKind = (first, last) => (((first | last) & WIDE) ? WIDE : 0) + (first & NO_START) + (last & NO_END);

// 文言の並び (kizu の text_pieces と同じ): 1 は ASCII の字 4 つまで、2 は同じ種類の ASCII でない字の続き、3 は埋める印、4 は絵 (幅)、5..7 はルビ。
export function textPieces(template, iconNames = [], icons = () => 1000) {
  const t = encoder.encode(template);
  const out = [];
  let chars = 0;
  let held = 0;
  let runClass = 0;
  let runCount = 0;
  const flushChars = () => {
    if (chars > 0) out.push(1 * 268435456 + held);
    chars = 0;
    held = 0;
  };
  const flushRun = () => {
    if (runCount > 0) out.push(2 * 268435456 + runClass * 8388608 + runCount);
    runCount = 0;
  };
  const pushGrapheme = (base) => {
    if (base > 0 && base < 128) {
      flushRun();
      held += base * 128 ** chars;
      chars += 1;
      if (chars === 4) flushChars();
    } else {
      flushChars();
      const cls = pieceClass(base);
      if (runCount > 0 && (runClass !== cls || runCount >= 8388607)) flushRun();
      runClass = cls;
      runCount += 1;
    }
  };
  const pushSpan = (from, to) => {
    for (let k = from; k < to; ) {
      const base = codeAt(t, k, to);
      const next = Math.max(graphemeEnd(t, k, to), k + 1);
      pushGrapheme(base);
      k = next;
    }
    flushChars();
    flushRun();
  };
  for (let k = 0; k < t.length; ) {
    const close = placeholderEnd(t, k);
    const icon = close < 0 ? iconEnd(t, k, t.length) : -1;
    const ruby = close < 0 && icon < 0 ? rubyEnd(t, k, t.length) : -1;
    if (close >= 0) {
      flushChars();
      flushRun();
      out.push(3 * 268435456);
      k = close + 1;
    } else if (icon >= 0) {
      flushChars();
      flushRun();
      const inside = new TextDecoder().decode(t.subarray(k + 6, icon));
      const id = iconNamed(iconNames, inside);
      const width = id >= 0 && id < 512 ? iconWidth(icons(id), inside) : 0;
      out.push(4 * 268435456 + Math.min(Math.max(width, 0), 268435455));
      k = icon + 1;
    } else if (ruby >= 0) {
      const colon = rubyColon(t, k, ruby);
      flushChars();
      flushRun();
      out.push(5 * 268435456);
      pushSpan(k + 6, colon);
      out.push(6 * 268435456);
      pushSpan(colon + 1, ruby);
      out.push(7 * 268435456);
      k = ruby + 1;
    } else {
      const base = codeAt(t, k, t.length);
      const next = Math.max(graphemeEnd(t, k, t.length), k + 1);
      pushGrapheme(base);
      k = next;
    }
  }
  flushChars();
  flushRun();
  return out.slice(0, MAX_UNITS);
}

// 字の大きさ 1000 の時の幅を引く道具 (kizu の measure.kizu の glyph_width・fixed_width・placeholder_width と同じ数)。
export function lineWidths(metrics = [], font = 0, byId = [], iconNames = [], icons = () => 1000) {
  const slot = font > 0 && font < 4 && Object.prototype.hasOwnProperty.call(metrics, font) ? font : 0;
  const m = metrics[slot] ?? null;
  const glyph = (code) => (code >= 32 && code < 128 ? Math.min(Math.max(charWidth(m, code), 0), 65534) : estimateAdvance(code));
  const fixed = (id) => (id >= 0 && id < 4096 && byId[id] ? Math.min(Math.max(templateWidth(m, byId[id], iconNames, icons), 0), 65534) : 0);
  const units = (id) => {
    if (!(id >= 0 && id < 4096 && byId[id])) return 0;
    const t = encoder.encode(byId[id]);
    if (t.includes(10)) return -1;
    let n = 0;
    for (let at = 0; at < t.length; ) {
      const close = iconEnd(t, at, t.length);
      const ruby = close < 0 ? rubyEnd(t, at, t.length) : -1;
      if (close >= 0) {
        n += 2;
        at = close + 1;
      } else if (ruby >= 0) {
        const colon = rubyColon(t, at, ruby);
        let baseU = 0;
        for (let j = at + 6; j < colon; ) {
          baseU += wideCode(codeAt(t, j, colon)) ? 2 : 1;
          j += codeLength(t, j);
        }
        let readU = 0;
        for (let j = colon + 1; j < ruby; ) {
          readU += wideCode(codeAt(t, j, ruby)) ? 2 : 1;
          j += codeLength(t, j);
        }
        n += rubyUnits(baseU, readU);
        at = ruby + 1;
      } else {
        n += wideCode(codeAt(t, at, t.length)) ? 2 : 1;
        at += codeLength(t, at);
      }
    }
    return Math.min(n, 16383);
  };
  return { glyph, fixed, units, iconNames, icons };
}

function holeSize(hole, widths) {
  if (hole.textId !== undefined) return { width: widths.fixed(hole.textId), units: widths.units(hole.textId) };
  let width = 0;
  let units = 0;
  for (const ch of hole.text) {
    width += widths.glyph(ch.codePointAt(0));
    units += 1;
  }
  return { width, units };
}

// 埋めた文 (UTF-8 の bytes) と埋めた所 holes ({ start, end, text, textId }) を字の並びにする (kizu の byte_line_units と同じ)。
export function lineUnits(t, holes, widths, raw) {
  const u = { width: [], kind: [], units: [], start: [], end: [], open: true };
  const add = (width, kind, units, start, end) => {
    if (u.width.length >= MAX_UNITS) return;
    u.width.push(Math.min(Math.max(width, 0), 1000000));
    u.kind.push(kind);
    u.units.push(Math.min(Math.max(units, 0), 32767));
    u.start.push(start);
    u.end.push(end);
  };
  const addHole = (h, start, end) => {
    const size = holeSize(h, widths);
    if (size.units < 0) u.open = false;
    add(size.width, 0, Math.max(size.units, 0), start, end);
  };
  const length = t.length;
  let hole = 0;
  for (let k = 0; k < length; ) {
    if (!raw && hole < holes.length && holes[hole].start <= k) {
      const end = Math.max(holes[hole].end, k);
      addHole(holes[hole], k, end);
      hole += 1;
      k = Math.max(k, end);
      continue;
    }
    const limit = !raw && hole < holes.length ? Math.min(holes[hole].start, length) : length;
    const icon = iconEnd(t, k, limit);
    const ruby = icon < 0 ? rubyEnd(t, k, limit) : -1;
    if (icon >= 0) {
      const inside = new TextDecoder().decode(t.subarray(k + 6, icon));
      let width = iconWidth(1000, inside);
      if (!raw) {
        const id = iconNamed(widths.iconNames, inside);
        width = id >= 0 && id < 512 ? iconWidth(widths.icons(id), inside) : 0;
      }
      add(width, 0, 2, k, icon + 1);
      k = icon + 1;
      continue;
    }
    if (ruby >= 0) {
      const colon = rubyColon(t, k, ruby);
      let baseW = 0;
      let baseU = 0;
      let firstKind = 0;
      let lastKind = 0;
      let first = true;
      for (let j = k + 6; j < colon; ) {
        const base = codeAt(t, j, colon);
        const next = Math.max(graphemeEnd(t, j, colon), j + 1);
        const ck = codeKind(base);
        if (first) {
          firstKind = ck;
          first = false;
        }
        lastKind = ck;
        baseW += base < 128 ? widths.glyph(base) : estimateAdvance(base);
        baseU += wideCode(base) ? 2 : 1;
        j = next;
      }
      let readW = 0;
      let readU = 0;
      for (let j = colon + 1; j < ruby; ) {
        const base = codeAt(t, j, ruby);
        const next = Math.max(graphemeEnd(t, j, ruby), j + 1);
        readW += base < 128 ? widths.glyph(base) : estimateAdvance(base);
        readU += wideCode(base) ? 2 : 1;
        j = next;
      }
      const width = Math.max(baseW, Math.floor((readW * RUBY_SCALE_MILLI + 500) / 1000));
      add(width, rubyUnitKind(firstKind, lastKind), rubyUnits(baseU, readU), k, ruby + 1);
      k = ruby + 1;
      continue;
    }
    const base = codeAt(t, k, limit);
    const next = Math.max(graphemeEnd(t, k, limit), k + 1);
    add(base < 128 ? widths.glyph(base) : estimateAdvance(base), codeKind(base), wideCode(base) ? 2 : 1, k, next);
    k = next;
  }
  for (; !raw && hole < holes.length && holes[hole].start <= length; hole += 1) addHole(holes[hole], length, length);
  return u;
}

const is = (u, k, kind) => (u.kind[k] & kind) !== 0;

function breakMiddle(u) {
  if (!u.open) return;
  if (u.kind.some((k) => k & NEWLINE)) return;
  const total = u.units.reduce((a, b) => a + b, 0);
  let bestLeft = -1;
  let bestRight = -1;
  let gap = -1;
  let units = 0;
  for (let at = 0; at < u.width.length; ) {
    if (is(u, at, SPACE)) {
      let end = at;
      while (end < u.width.length && is(u, end, SPACE)) end += 1;
      const right = total - units - (end - at);
      const d = Math.abs(units - right);
      if (units > 0 && right > 0 && (gap < 0 || d < gap)) {
        bestLeft = at;
        bestRight = end;
        gap = d;
      }
      units += end - at;
      at = end;
    } else {
      if (is(u, at, COMMA)) {
        const left = units + u.units[at];
        const right = total - left;
        const d = Math.abs(left - right);
        if (units > 0 && right > 0 && (gap < 0 || d < gap)) {
          bestLeft = at + 1;
          bestRight = at + 1;
          gap = d;
        }
      }
      units += u.units[at];
      at += 1;
    }
  }
  if (bestLeft < 0) return;
  const fields = ["width", "kind", "units", "start", "end"];
  if (bestLeft === bestRight) {
    if (u.width.length >= MAX_UNITS) return;
    const byte = u.end[bestLeft - 1];
    const put = { width: 0, kind: NEWLINE, units: 0, start: byte, end: byte };
    for (const f of fields) u[f].splice(bestLeft, 0, put[f]);
    return;
  }
  const first = u.start[bestLeft];
  const last = u.end[bestRight - 1];
  const put = { width: 0, kind: NEWLINE, units: 0, start: first, end: last };
  for (const f of fields) u[f].splice(bestLeft, bestRight - bestLeft, put[f]);
}

// 字の並びを行に分ける (kizu の text_line_ranges と同じ)。返すのは [始め, 終わり) の字の番号の列。
// flags は字の dash (1 折り返す・2 真ん中で 2 行・4 × 分け方・16 切り詰める)、size は大きさ、room は幅 (どちらも単位)。
export function lineRanges(u, flags, size, room) {
  const out = [];
  const count = u.width.length;
  if (count === 0) return out;
  if (flags & 2) breakMiddle(u);
  const n = u.width.length;
  const prefix = [0];
  for (let k = 0; k < n; k += 1) prefix.push(prefix[k] + u.width[k]);
  const fits = (from, to) => (prefix[to] - prefix[from]) * size <= room * 1000;
  const trim = (line, at) => {
    let e = at;
    while (e > line && is(u, e - 1, SPACE)) e -= 1;
    return e;
  };
  const mode = (flags >> 2) & 3;
  const wraps = (flags & 1) !== 0 && room > 0;
  const before = (p) => {
    const spaceBefore = is(u, p - 1, SPACE);
    const spaceHere = is(u, p, SPACE);
    if (mode > 0) return spaceBefore && !spaceHere;
    let allowed = spaceBefore && !spaceHere;
    if (!spaceHere && !spaceBefore && (is(u, p - 1, WIDE) || is(u, p, WIDE))) allowed = true;
    if (allowed && (is(u, p, NO_START) || is(u, p - 1, NO_END))) return false;
    return allowed;
  };
  const nextBreak = (p, end) => {
    for (let q = p + 1; q < end; q += 1) if (before(q)) return q;
    return end;
  };
  const emit = (from, to) => {
    if (out.length < MAX_LINES) out.push([from, to]);
  };
  const wrap = (start, end) => {
    let line = start;
    while (out.length < MAX_LINES) {
      const at = nextBreak(line, end);
      const stop = trim(line, at);
      if (!fits(line, stop)) {
        if (mode === 2 && stop - line > 1) {
          let g = line + 1;
          while (g < stop && fits(line, g + 1)) g += 1;
          if (g < stop) {
            emit(line, g);
            line = g;
            continue;
          }
        }
        emit(line, stop);
        if (at >= end) return;
        line = at;
        continue;
      }
      let fit = at;
      while (fit < end) {
        const next = nextBreak(fit, end);
        if (fits(line, trim(line, next))) fit = next;
        else break;
      }
      emit(line, trim(line, fit));
      if (fit >= end) return;
      line = fit;
    }
  };
  let start = 0;
  for (let k = 0; k <= n && out.length < MAX_LINES; k += 1) {
    if (k === n || is(u, k, NEWLINE)) {
      if (wraps) wrap(start, k);
      else emit(start, k);
      start = k + 1;
    }
  }
  if (flags & 16 && room > 0) {
    for (const r of out) {
      if (!fits(r[0], r[1])) {
        let cut = r[0];
        while (cut < r[1] && fits(r[0], cut + 1)) cut += 1;
        r[1] = trim(r[0], cut);
      }
    }
  }
  return out;
}

// 行の [始め, 終わり) の字の番号をバイトの位置にする (kizu の line_range_bytes と同じ)。
export function rangeBytes(u, range, length) {
  const [from, to] = range;
  const n = u.width.length;
  let first = length;
  if (from < n) first = u.start[from];
  else if (n > 0) first = u.end[n - 1];
  const last = to > from ? u.end[to - 1] : first;
  const start = Math.min(Math.max(first, 0), length);
  return [start, Math.min(Math.max(last, start), length)];
}
