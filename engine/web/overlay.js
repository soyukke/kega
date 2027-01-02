// 画面に重ねる 2D の描画コマンド (engine/kizu/engine/overlay.kizu) を canvas に描く。ゲームに依存しない。
import { PHOTO_IMAGE_BASE } from "./photo.js";
import { addPanoramaArg, drawPanorama } from "./panorama.js";
import { RUBY_SCALE_MILLI, iconParts, rubyColon, rubyEnd } from "./font-widths.js";
import { lineRanges, lineUnits, lineWidths, rangeBytes } from "./text-lines.js";
// 座標は「舞台の高さを 1000」にした単位。色は 0xRRGGBB、alpha は 0..1000、太さ (line) は単位の 1/10。
export { addPanoramaArg };

const RECT = 1;
const LINE = 2;
const ARROW = 3;
const TEXT = 4;
const SHADE = 5;
const IMAGE = 6;
const RING = 7;
const IMAGE_POLYGON = 8;
const POLYGON = 9;
const PANORAMA = 10;
// set_blend の番号 (overlay.kizu の blend_add)。
export const BLEND_ADD = 1;
// 既定の書体 (ゲームは kizu の GameFont で同梱の書体に替えられる。host.js)。
export const DEFAULT_FONT = { family: "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', system-ui, sans-serif", weight: 900 };

function rgba(color, alpha) {
  return `rgba(${(color >>> 16) & 255}, ${(color >>> 8) & 255}, ${color & 255}, ${alpha / 1000})`;
}

// 数の書き方 (kizu の format.kizu と同じ)。spec は {0:,} の「,」(3 桁区切り)・「0N」(N 桁まで 0 埋め)・「eN」(N 桁の短い表記)。
// 区切りと小数点は言語で決める (lang は言語の番号。ja 1・en 2 …)。
const GROUP_DOT = new Set([6, 7, 10, 12, 13, 16]);
const GROUP_SPACE = new Set([8, 9, 11, 14]);
export const groupMark = (lang) => (GROUP_DOT.has(lang) ? "." : GROUP_SPACE.has(lang) ? "\u00a0" : ",");
export const decimalMark = (lang) => ((lang >= 6 && lang <= 14) || lang === 16 ? "," : ".");
export function parseSpec(spec = "") {
  const out = { group: false, width: 0, science: 0 };
  for (let k = 0; k < spec.length; ) {
    const c = spec[k];
    if (c === ",") {
      out.group = true;
      k += 1;
    } else if (c === "e" || c === "0") {
      let j = k + 1;
      while (j < spec.length && spec[j] >= "0" && spec[j] <= "9") j += 1;
      const value = Number(spec.slice(k + 1, j) || "0");
      if (c === "e") out.science = value < 1 ? 3 : value;
      else out.width = value;
      k = j;
    } else k += 1;
  }
  return out;
}
// digits は符号の無い 10 進の字の列 (小数の桁 decimals を含む)。
export function formatDigits(digits, negative, decimals, spec, lang) {
  let out = negative ? "-" : "";
  const count = digits.length;
  if (spec.science > 0 && count - decimals > spec.science) {
    const want = spec.science;
    const exponent = count - decimals - 1;
    const kept = [...digits.slice(0, want)].map(Number);
    let carry = count > want && Number(digits[want]) >= 5;
    for (let k = want - 1; carry && k >= 0; k -= 1) {
      if (kept[k] === 9) kept[k] = 0;
      else {
        kept[k] += 1;
        carry = false;
      }
    }
    let shift = 0;
    if (carry) {
      kept.unshift(1);
      kept.length = want;
      shift = 1;
    }
    let last = want - 1;
    while (last > 0 && kept[last] === 0) last -= 1;
    out += String(kept[0]);
    if (last > 0) out += decimalMark(lang) + kept.slice(1, last + 1).join("");
    return `${out}e${exponent + shift}`;
  }
  const whole = count - decimals;
  out += "0".repeat(Math.max(spec.width - whole, 0));
  for (let k = 0; k < whole; k += 1) {
    if (spec.group && k > 0 && (whole - k) % 3 === 0) out += groupMark(lang);
    out += digits[k];
  }
  if (decimals > 0) out += decimalMark(lang) + digits.slice(whole);
  return out;
}
export function formatNumber(value, decimals, spec, lang) {
  const digits = String(Math.abs(value)).padStart(decimals + 1, "0");
  return formatDigits(digits, value < 0, decimals, spec, lang);
}

const rawDecoder = new TextDecoder();

export function appendRawBytes(item, value, extra) {
  item.rawBytes ??= [];
  const count = Math.min(extra & 15, 8);
  let v = value;
  for (let k = 0; k < Math.min(count, 6); k += 1) {
    item.rawBytes.push(v % 256);
    v = Math.floor(v / 256);
  }
  if (count >= 7) item.rawBytes.push((extra >>> 4) & 255);
  if (count >= 8) item.rawBytes.push((extra >>> 12) & 255);
  item.rawText = undefined;
}

// 文言の番号 text を埋める。{name} は別の文言 (name)、{0}..{4} は埋める値 (args があればそれ、無ければ {0}..{2} が a b c)。
// byId は番号 → 文言、lang は言語の番号 (数の区切りに使う)。
export function fillText(byId, item, lang = 1) {
  return fillParts(byId, item, lang)
    .map((p) => p.text)
    .join("");
}

// 埋めた文を、本文の切れ (fill: false) と埋めた値 (fill: true) の列で返す。holes なら埋めない印も切れにし、埋めた所に hole (幅を測る字か textId) を付ける。
function fillParts(byId, item, lang = 1, holes = false) {
  if (item.rawText !== undefined) return [{ text: item.rawText, fill: false }];
  if (item.rawBytes !== undefined) return [{ text: (item.rawText = rawDecoder.decode(new Uint8Array(item.rawBytes))), fill: false }];
  const template = byId[item.text] ?? "";
  const parts = [];
  let last = 0;
  for (const m of template.matchAll(/\{(name|[0-4])(?::([^}]*))?\}/g)) {
    const [whole, key, spec] = m;
    let filled = null;
    let textId;
    if (key === "name") {
      filled = byId[item.name] ?? "";
      textId = item.name;
    } else {
      const which = Number(key);
      const parsed = parseSpec(spec);
      if (item.args) {
        const arg = item.args[which];
        if (!arg) filled = null;
        else if (arg.kind === 2) {
          filled = byId[arg.value] ?? "";
          textId = arg.value;
        } else if (arg.kind === 3) {
          const digits = arg.chunks.map((c, k) => (k === 0 ? String(c) : String(c).padStart(6, "0"))).join("").replace(/^0+(?=\d)/, "");
          filled = formatDigits(digits || "0", arg.extra === 1, 0, parsed, lang);
        } else filled = formatNumber(arg.value, arg.extra, parsed, lang);
      } else if (which <= 2) filled = formatNumber([item.a, item.b, item.c][which], 0, parsed, lang);
    }
    if (filled === null) {
      if (!holes) continue;
      parts.push({ text: template.slice(last, m.index), fill: false }, { text: whole, fill: false, hole: { text: `{${key}}` } });
    } else parts.push({ text: template.slice(last, m.index), fill: false }, { text: filled, fill: true, hole: textId === undefined ? { text: filled } : { textId } });
    last = m.index + whole.length;
  }
  parts.push({ text: template.slice(last), fill: false });
  return parts;
}

// set_wrap_mode (1・2) か set_line_trim の字の行 (text-lines.js。Mac・Windows と measure_lines と同じ分け方)。style は { metrics, imageNames, iconRatio }。
const COUNTED = (it) => it.dash > 0 && ((it.dash & 1 && (it.dash >> 2) & 3 && it.w > 0) || (it.dash & 16 && it.w > 0));
export function countedLines(byId, item, lang = 1, style = {}) {
  const raw = item.rawText !== undefined || item.rawBytes !== undefined;
  const parts = fillParts(byId, item, lang, true);
  const chunks = [];
  const holes = [];
  let at = 0;
  for (const p of parts) {
    const t = utf8.encode(p.text);
    if (p.hole && !raw) holes.push({ ...p.hole, start: at, end: at + t.length });
    chunks.push(t);
    at += t.length;
  }
  const t = new Uint8Array(Math.min(at, 2048));
  let put = 0;
  for (const c of chunks) {
    const room = t.length - put;
    if (room <= 0) break;
    t.set(c.subarray(0, room), put);
    put += Math.min(c.length, room);
  }
  for (const h of holes) {
    h.start = Math.min(h.start, t.length);
    h.end = Math.min(h.end, t.length);
  }
  const widths = lineWidths(style.metrics ?? [], item.font ?? 0, byId, style.imageNames ?? [], style.iconRatio ?? (() => 1000));
  const u = lineUnits(t, holes.slice(0, 32), widths, raw);
  const size = item.flip > 0 ? item.flip : item.h;
  return lineRanges(u, item.dash, size, item.w).map((r) => {
    const [from, to] = rangeBytes(u, r, t.length);
    return rawDecoder.decode(t.subarray(from, to));
  });
}

// set_break_middle: 埋めた文を、真ん中にいちばん近い区切り (空白・「、」・「，」) で 2 行にする (engine/kizu/engine/wrap.kizu の middle_break と同じ規則を UTF-8 のバイトで)。
const utf8 = new TextEncoder();
const codeAt = (t, at) => {
  const c = t[at];
  if (c < 128) return c;
  if (c >= 240 && at + 3 < t.length) return (c % 8) * 262144 + (t[at + 1] % 64) * 4096 + (t[at + 2] % 64) * 64 + (t[at + 3] % 64);
  if (c >= 224 && at + 2 < t.length) return (c % 16) * 4096 + (t[at + 1] % 64) * 64 + (t[at + 2] % 64);
  if (c >= 192 && at + 1 < t.length) return (c % 32) * 64 + (t[at + 1] % 64);
  return c;
};
const codeLength = (t, at) => (t[at] >= 240 ? 4 : t[at] >= 224 ? 3 : t[at] >= 192 ? 2 : 1);
const wideCode = (c) =>
  (c >= 4352 && c <= 4607) || (c >= 11904 && c <= 42191) || (c >= 44032 && c <= 55215) || (c >= 63744 && c <= 64255) || (c >= 65040 && c <= 65135) || (c >= 65280 && c <= 65519) || c >= 131072;
const codeUnits = (c) => (wideCode(c) ? 2 : 1);
const breakComma = (c) => c === 12289 || c === 65292;
function iconAt(t, at) {
  if (at + 7 > t.length || t[at] !== 123 || t[at + 1] !== 105 || t[at + 2] !== 99 || t[at + 3] !== 111 || t[at + 4] !== 110 || t[at + 5] !== 58) return -1;
  for (let k = at + 6; k < t.length && k < at + 70; k += 1) if (t[k] === 125) return k > at + 6 ? k : -1;
  return -1;
}
function holeAt(t, at) {
  if (t[at] !== 123) return -1;
  let close = -1;
  for (let j = at + 1; j < t.length && j < at + 24 && close < 0; j += 1) if (t[j] === 125) close = j;
  if (close <= at + 1) return -1;
  const inside = t.subarray(at + 1, close);
  const first = inside[0];
  if (String.fromCharCode(...inside) === "name" || (first >= 48 && first <= 52 && (inside.length === 1 || inside[1] === 58))) return close;
  return -1;
}
const RUBY_SCALE = 0.30;
const RUBY_OFFSET = 0.64;
const RUBY_STROKE_SCALE = 0.38;
const rubyUnits = (base, reading) => Math.max(base, Math.floor((reading * RUBY_SCALE_MILLI + 500) / 1000), 1);
function spanUnits(t, from, to) {
  let units = 0;
  for (let at = from; at < to; ) {
    units += codeUnits(codeAt(t, at));
    at += codeLength(t, at);
  }
  return units;
}
function bytesUnits(t) {
  let units = 0;
  for (let at = 0; at < t.length; ) {
    const close = iconAt(t, at);
    const ruby = close < 0 ? rubyEnd(t, at) : -1;
    if (close >= 0) {
      units += 2;
      at = close + 1;
    } else if (ruby >= 0) {
      const colon = rubyColon(t, at, ruby);
      units += rubyUnits(spanUnits(t, at + 6, colon), spanUnits(t, colon + 1, ruby));
      at = ruby + 1;
    } else {
      units += codeUnits(codeAt(t, at));
      at += codeLength(t, at);
    }
  }
  return units;
}

// 字数 (絵は 2、幅の広い字は 2、ほかは 1) と改行の有無を 1 つの数 (字数 + 改行なら 16384) にする。
export function textUnitsInfo(text) {
  const t = utf8.encode(text);
  return Math.min(bytesUnits(t), 16383) + (t.includes(10) ? 16384 : 0);
}

// 分ける所 { left, right } (バイトの位置。left から right までを消して改行を入れる) か null。spans は埋めた値の [始め, 終わり) で、その中では分けない。
export function middleBreak(t, spans = []) {
  if (t.includes(10)) return null;
  const inSpan = (at) => spans.some(([a, b]) => at >= a && at < b);
  const total = bytesUnits(t);
  let best = null;
  let gap = -1;
  let units = 0;
  for (let at = 0; at < t.length; ) {
    const close = iconAt(t, at);
    const ruby = close < 0 ? rubyEnd(t, at) : -1;
    const c = codeAt(t, at);
    if (close >= 0) {
      units += 2;
      at = close + 1;
    } else if (ruby >= 0) {
      const colon = rubyColon(t, at, ruby);
      units += rubyUnits(spanUnits(t, at + 6, colon), spanUnits(t, colon + 1, ruby));
      at = ruby + 1;
    } else if (c === 32 && !inSpan(at)) {
      let end = at;
      while (end < t.length && t[end] === 32 && !inSpan(end)) end += 1;
      const right = total - units - (end - at);
      const d = Math.abs(units - right);
      if (units > 0 && right > 0 && (gap < 0 || d < gap)) {
        best = { left: at, right: end };
        gap = d;
      }
      units += end - at;
      at = end;
    } else {
      const step = codeLength(t, at);
      if (breakComma(c) && !inSpan(at)) {
        const left = units + 2;
        const right = total - left;
        const d = Math.abs(left - right);
        if (units > 0 && right > 0 && (gap < 0 || d < gap)) {
          best = { left: at + step, right: at + step };
          gap = d;
        }
      }
      units += codeUnits(c);
      at += step;
    }
  }
  return best;
}

// 埋めて、set_break_middle の部品なら真ん中の区切りで改行を入れた文。
export function brokenText(byId, item, lang = 1) {
  const parts = fillParts(byId, item, lang);
  const text = parts.map((p) => p.text).join("");
  if (!(item.dash > 0 && item.dash & 2)) return text;
  const spans = [];
  let at = 0;
  for (const p of parts) {
    const n = utf8.encode(p.text).length;
    if (p.fill && n > 0 && spans.length < 16) spans.push([at, at + n]);
    at += n;
  }
  const t = utf8.encode(text);
  const found = middleBreak(t, spans);
  if (!found || (found.left === found.right && t.length >= 2048)) return text;
  return rawDecoder.decode(t.subarray(0, found.left)) + "\n" + rawDecoder.decode(t.subarray(found.right));
}

// 文言の本文の区切り (測る時に使う)。{ left, before, after, skip, holes } の列 (32 まで)。埋める印が無ければ、分ける 1 つだけ (無ければ空)。
export function templateBreaks(template) {
  const t = utf8.encode(template);
  if (t.includes(10)) return [];
  const out = [];
  let holes = 0;
  let units = 0;
  for (let at = 0; at < t.length; ) {
    const hole = holeAt(t, at);
    const close = iconAt(t, at);
    const ruby = hole < 0 && close < 0 ? rubyEnd(t, at) : -1;
    const c = codeAt(t, at);
    if (hole >= 0) {
      holes += 1;
      at = hole + 1;
    } else if (close >= 0) {
      units += 2;
      at = close + 1;
    } else if (ruby >= 0) {
      const colon = rubyColon(t, at, ruby);
      units += rubyUnits(spanUnits(t, at + 6, colon), spanUnits(t, colon + 1, ruby));
      at = ruby + 1;
    } else if (c === 32) {
      let end = at;
      while (end < t.length && t[end] === 32) end += 1;
      if (out.length < 32) out.push({ left: at, before: units, skip: end - at, holes });
      units += end - at;
      at = end;
    } else {
      const step = codeLength(t, at);
      units += codeUnits(c);
      if (breakComma(c) && out.length < 32) out.push({ left: at + step, before: units, skip: 0, holes });
      at += step;
    }
  }
  for (const b of out) b.after = units - b.before - b.skip;
  if (holes > 0) return out;
  let best = null;
  let gap = -1;
  for (const b of out) {
    const content = b.skip === 0 ? b.before - 2 : b.before;
    const d = Math.abs(b.before - b.after);
    if (content > 0 && b.after > 0 && (gap < 0 || d < gap)) {
      best = b;
      gap = d;
    }
  }
  return best ? [{ ...best, holes: 0 }] : [];
}

// items を g (width x height の canvas) に出した順に描く。style.font は書体 ({ family, weight })、style.fonts は set_font の番号ごとの書体 (無い番号は style.font)。
// style.grid (1 ドットの canvas の画素。kizu の overlay.grid から) が 0 より大きければ、回していない四角の縁と文字の位置を
// そのドットの格子の画素に合わせる (Roblox の Overlay.luau と同じ)。
// style.light (g と同じ大きさの、光だけの canvas の 2D) があれば、加算 (set_blend の blend_add) の項目はそこへ足し、
// 後に描く普通の項目はそこから同じ形を消す (destination-out)。host は light を下の全部に plus-lighter で足して見せる
// (重ねる 2D と 3D の画面の両方に光が足され、Mac・Windows と同じ絵)。無ければ g の中だけで足す。光を描いたかを返す。
// style.metrics (書体の番号ごとの font-widths.js の寸法。null は見積もり) と style.iconRatio (絵の番号 → 幅 ÷ 高さ × 1000) は set_wrap_mode・set_line_trim の字の行を分けるのに使う。
let lineStyle = {};
export function drawOverlay(g, width, height, items, byId, style = {}) {
  const s = height / 1000;
  lineStyle = { metrics: style.metrics, iconRatio: style.iconRatio };
  const font = style.font ?? DEFAULT_FONT;
  const grid = style.grid ?? 0;
  const light = style.light ?? null;
  let lit = false;
  const draw = (target, it, operation) => {
    target.save();
    if (operation) target.globalCompositeOperation = operation;
    if (it.clipW >= 0) {
      target.beginPath();
      target.rect(it.clipX * s, it.clipY * s, it.clipW * s, it.clipH * s);
      target.clip();
    }
    if (it.kind === RECT) rect(target, it, s, grid);
    else if (it.kind === LINE) line(target, it, s);
    else if (it.kind === ARROW) arrow(target, it, s);
    else if (it.kind === TEXT) text(target, it, s, byId, (it.font && style.fonts?.[it.font]) || font, grid, style.textCell ?? 0, style.lang ?? 1, style.images ?? [], style.imageNames ?? []);
    else if (it.kind === SHADE) shade(target, it, width, height);
    else if (it.kind === IMAGE || it.kind === IMAGE_POLYGON) image(target, it, s, style.images ?? [], style.photo);
    else if (it.kind === RING) ring(target, it, s);
    else if (it.kind === POLYGON) polygon(target, it, s);
    else if (it.kind === PANORAMA) drawPanorama(target, it, s, style.images ?? [], style.photo);
    target.restore();
  };
  for (const it of items) {
    if (it.alpha <= 0 && it.alpha2 <= 0) continue;
    if (it.blend === BLEND_ADD && light) {
      draw(light, it, "lighter");
      lit = true;
    } else {
      draw(g, it, it.blend === BLEND_ADD ? "lighter" : null);
      if (lit) draw(light, it, "destination-out");
    }
  }
  return lit;
}

// v (canvas の画素) をドットの格子の画素に (step は 1 ドットの画素。並べた四角の縁が同じ画素に来る)。
const onGrid = (v, step) => Math.round(Math.round(v / step) * step);

function rect(g, it, s, grid) {
  let w = it.w * s;
  let h = it.h * s;
  if (grid && !it.rot) {
    // 中心ではなく四辺をそれぞれ格子に合わせる (並べた四角の間にすき間も重なりも出ない)。
    const left = onGrid((it.x - it.w / 2) * s, grid);
    const top = onGrid((it.y - it.h / 2) * s, grid);
    w = onGrid((it.x + it.w / 2) * s, grid) - left;
    h = onGrid((it.y + it.h / 2) * s, grid) - top;
    g.translate(left + w / 2, top + h / 2);
  } else {
    g.translate(it.x * s, it.y * s);
    if (it.rot) g.rotate(it.rot / 1000);
  }
  if (it.alpha2 !== it.alpha) {
    const fill = g.createLinearGradient(0, -h / 2, 0, h / 2);
    fill.addColorStop(0, rgba(it.color, it.alpha));
    fill.addColorStop(1, rgba(it.color, it.alpha2));
    g.fillStyle = fill;
  } else {
    g.fillStyle = rgba(it.color, it.alpha);
  }
  g.beginPath();
  if (it.line2 > 0) g.roundRect(-w / 2, -h / 2, w, h, it.line2 * s);
  else g.rect(-w / 2, -h / 2, w, h);
  g.fill();
  if (it.line > 0) {
    g.lineWidth = (it.line / 10) * s;
    g.strokeStyle = rgba(it.stroke, Math.max(it.alpha, it.alpha2));
    g.stroke();
  }
}

function line(g, it, s) {
  const x0 = it.x * s;
  const y0 = it.y * s;
  const x1 = it.w * s;
  const y1 = it.h * s;
  const w0 = (it.line / 10) * s;
  const w1 = (it.line2 / 10) * s;
  g.fillStyle = g.strokeStyle = rgba(it.color, it.alpha);
  if (w0 === w1) {
    g.lineWidth = w0;
    g.lineCap = "round";
    if (it.dash > 0) g.setLineDash([it.dash * s, it.dash * s * 0.8]);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    return;
  }
  // 先細りの線は台形で塗る。
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = -(y1 - y0) / length;
  const ny = (x1 - x0) / length;
  g.beginPath();
  g.moveTo(x0 + (nx * w0) / 2, y0 + (ny * w0) / 2);
  g.lineTo(x1 + (nx * w1) / 2, y1 + (ny * w1) / 2);
  g.lineTo(x1 - (nx * w1) / 2, y1 - (ny * w1) / 2);
  g.lineTo(x0 - (nx * w0) / 2, y0 - (ny * w0) / 2);
  g.closePath();
  g.fill();
}

function arrow(g, it, s) {
  const x0 = it.x * s;
  const y0 = it.y * s;
  const x1 = it.w * s;
  const y1 = it.h * s;
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const dx = (x1 - x0) / length;
  const dy = (y1 - y0) / length;
  const head = it.line2 * s;
  const spread = it.rot * s;
  g.fillStyle = g.strokeStyle = rgba(it.color, it.alpha);
  if (it.line > 0) {
    g.lineWidth = (it.line / 10) * s;
    if (it.dash > 0) g.setLineDash([it.dash * s, it.dash * s * 0.8]);
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1 - dx * head * 0.9, y1 - dy * head * 0.9);
    g.stroke();
    g.setLineDash([]);
  }
  g.beginPath();
  g.moveTo(x1, y1);
  g.lineTo(x1 - dx * head - (dy * spread) / 2, y1 - dy * head + (dx * spread) / 2);
  g.lineTo(x1 - dx * head + (dy * spread) / 2, y1 - dy * head - (dx * spread) / 2);
  g.closePath();
  g.fill();
}

// ドット絵の書体: 字の大きさを書体の格子 (cell 画素) の倍数にする (fit なら入る方へ切り下げる)。kizu の text_cell_size と同じ。
export function cellSize(size, cell, fit) {
  if (cell <= 0) return size;
  return Math.max(fit ? Math.floor(size / cell) : Math.round(size / cell), 1) * cell;
}

// 折り返してよい所 (kizu の wrap.kizu の wrap_breaks と同じ規則): 空白の後と、全角の字の前後。行頭に来ない字 (、。」など) の前と、
// 行末に来ない字 (「（など) の後では折らない。返すのは折った後の行の始まりの位置 (string の添字)。
const isWide = (c) => (c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe10 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xffef) || c >= 0x20000;
const NO_START = new Set([..."!),.:;?]}、。〉》」』】〕ー・…‥！），．：；？］｝ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ"].map((ch) => ch.codePointAt(0)));
const NO_END = new Set([..."([{〈《「『【〔（［｛"].map((ch) => ch.codePointAt(0)));
function rubyTokenAt(line, at) {
  if (!line.startsWith("{ruby:", at)) return null;
  const close = line.indexOf("}", at + 6);
  if (close < 0) return null;
  const inside = line.slice(at + 6, close);
  if (inside.includes("{") || inside.includes("\n")) return null;
  const colon = inside.indexOf(":");
  if (colon <= 0 || colon >= inside.length - 1) return null;
  if (utf8.encode(line.slice(at, close + 1)).length > 256) return null;
  return { base: inside.slice(0, colon), reading: inside.slice(colon + 1), end: close + 1 };
}
function hasRuby(text) {
  for (let at = text.indexOf("{ruby:"); at >= 0; at = text.indexOf("{ruby:", at + 1)) {
    if (rubyTokenAt(text, at)) return true;
  }
  return false;
}
export function wrapBreaks(line) {
  const out = [];
  let previous = -1;
  let at = 0;
  while (at < line.length) {
    const ruby = line.charCodeAt(at) === 123 ? rubyTokenAt(line, at) : null;
    if (ruby) {
      const chars = [...ruby.base];
      const first = chars[0].codePointAt(0);
      const last = chars[chars.length - 1].codePointAt(0);
      if (at > 0 && previous >= 0) {
        let allowed = (previous === 32 && first !== 32) || (first !== 32 && previous !== 32 && (isWide(previous) || isWide(first)));
        if (allowed && (NO_START.has(first) || NO_END.has(previous))) allowed = false;
        if (allowed) out.push(at);
      }
      previous = last;
      at = ruby.end;
      continue;
    }
    const c = line.codePointAt(at);
    const step = c > 0xffff ? 2 : 1;
    if (at > 0 && previous >= 0) {
      let allowed = (previous === 32 && c !== 32) || (c !== 32 && previous !== 32 && (isWide(previous) || isWide(c)));
      if (allowed && (NO_START.has(c) || NO_END.has(previous))) allowed = false;
      if (allowed) out.push(at);
    }
    previous = c;
    at += step;
  }
  return out;
}

// 1 つの段落を幅 room に入るよう、折ってよい所で詰めて折る (Mac・Windows の wrap_paragraph と同じ)。
export function wrapLine(line, room, measure) {
  const breaks = wrapBreaks(line);
  const out = [];
  let start = 0;
  let fit = -1;
  let k = 0;
  while (k <= breaks.length && out.length < 32) {
    const at = k < breaks.length ? breaks[k] : line.length;
    const piece = line.slice(start, at).replace(/ +$/, "");
    if (fit < 0 || measure(piece) <= room) {
      if (k === breaks.length) out.push(piece);
      fit = at;
      k += 1;
    } else {
      out.push(line.slice(start, fit).replace(/ +$/, ""));
      start = fit;
      fit = -1;
    }
  }
  return out;
}

// 文の中の小さな絵 {icon:<名前か番号>[:倍率]} とルビ {ruby:<親>:<読み>} (kizu の wrap.kizu と同じ)。切れの列にする。
function pieces(line) {
  if (!line.includes("{")) return line ? [{ text: line }] : [];
  const t = utf8.encode(line);
  const out = [];
  let start = 0;
  let at = 0;
  while (at < t.length) {
    const icon = iconAt(t, at);
    const ruby = icon < 0 ? rubyEnd(t, at) : -1;
    if (icon >= 0) {
      if (at > start) out.push({ text: rawDecoder.decode(t.subarray(start, at)) });
      const { name, scale } = iconParts(rawDecoder.decode(t.subarray(at + 6, icon)));
      out.push({ icon: name, scale: scale / 1000 });
      at = icon + 1;
      start = at;
    } else if (ruby >= 0) {
      if (at > start) out.push({ text: rawDecoder.decode(t.subarray(start, at)) });
      const colon = rubyColon(t, at, ruby);
      out.push({ ruby: true, base: rawDecoder.decode(t.subarray(at + 6, colon)), reading: rawDecoder.decode(t.subarray(colon + 1, ruby)) });
      at = ruby + 1;
      start = at;
    } else {
      at += 1;
    }
  }
  if (start < t.length) out.push({ text: rawDecoder.decode(t.subarray(start)) });
  return out;
}
function iconOf(name, images, names) {
  const id = /^\d+$/.test(name) ? Number(name) : names.findIndex((file) => file && (file === name || file.startsWith(`${name}.`)));
  return id >= 0 ? images[id] ?? null : null;
}

function text(g, it, s, byId, font, grid, cell = 0, lang = 1, images = [], names = []) {
  // set_text_scale: 字の line2 (0 なら等倍、ほかは 横 × 32768 + 縦 + 1、どちらも 1/1000) の倍率で、揃えの点を中心に描く。どちらかが 0 なら描かない。
  const scaleX = it.line2 > 0 ? Math.floor((it.line2 - 1) / 32768) : 1000;
  const scaleY = it.line2 > 0 ? (it.line2 - 1) % 32768 : 1000;
  if (scaleX <= 0 || scaleY <= 0) return;
  // set_text_picture: 字の flip が決めた大きさ。その大きさで一度塗った絵を拡大・縮小して写す (Mac・Windows と同じ作り)。
  if (it.flip > 0) {
    picture(g, it, s, byId, font, grid, cell, lang, images, names, scaleX / 1000, scaleY / 1000);
    return;
  }
  const t = textLines(g, it, s, byId, font, cell, lang, images, names);
  if (grid) g.translate(onGrid(it.x * s, grid), onGrid(it.y * s, grid));
  else if (cell) g.translate(Math.round(it.x * s), Math.round(it.y * s));
  else g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  if (scaleX !== 1000 || scaleY !== 1000) g.scale(scaleX / 1000, scaleY / 1000);
  drawTextLines(g, it, s, t, font, cell, images, names);
}

// 字の行と大きさ (g.font もその大きさにする)。measure は 1 行の幅 (絵は字の大きさの高さで、絵の縦横比の幅)。
function textLines(g, it, s, byId, font, cell, lang, images, names, style = lineStyle) {
  const counted = COUNTED(it);
  let lines = counted ? countedLines(byId, it, lang, { ...style, imageNames: names }) : brokenText(byId, it, lang).split("\n");
  let size = cellSize(it.h * s, cell, false);
  g.font = `${font.weight} ${size}px ${font.family}`;
  const measure = (line) =>
    pieces(line).reduce((sum, p) => {
      if (p.text !== undefined) return sum + g.measureText(p.text).width;
      if (p.ruby) {
        const baseW = g.measureText(p.base).width;
        const saved = g.font;
        g.font = `${font.weight} ${size * RUBY_SCALE}px ${font.family}`;
        const readW = g.measureText(p.reading).width;
        g.font = saved;
        return sum + Math.max(baseW, readW);
      }
      const picture = iconOf(p.icon, images, names);
      return sum + (picture ? (size * p.scale * picture.naturalWidth) / picture.naturalHeight : 0);
    }, 0);
  const wrap = it.dash > 0 && it.dash & 1 && it.w > 0;
  // 折り返す字 (set_wrap) は幅で行を分け、ほかは入る幅を超えるなら小さくする。set_wrap_mode・set_line_trim の字は countedLines が分けて切り、小さくしない。
  if (counted) {
    if (lines.length === 0) lines = [""];
  } else if (wrap) {
    lines = lines.flatMap((l) => wrapLine(l, it.w * s, measure)).slice(0, 32);
  } else if (it.w > 0) {
    const widest = Math.max(...lines.map(measure));
    if (widest > it.w * s) {
      size = cellSize((size * (it.w * s)) / widest, cell, true);
      g.font = `${font.weight} ${size}px ${font.family}`;
    }
  }
  return { lines, size, measure };
}

// set_line_step: 字の大きさに掛ける行の送り (lineStep は 1/10000。無ければ 1.1。Mac・Windows の text_line_step と同じ)。
function lineStep(it) {
  return it.lineStep > 0 ? it.lineStep / 10000 : 1.1;
}

// textLines の行を、揃えの点を原点に描く。
function drawTextLines(g, it, s, t, font, cell, images, names) {
  const { lines, size, measure } = t;
  g.textAlign = ["left", "center", "right"][it.align] ?? "center";
  // y は数字と大文字の高さのまん中 (Mac・Windows と同じ)。基準線をそこから書体の cap height の半分だけ下に置く。
  g.textBaseline = "alphabetic";
  const cap = capHeight(g, font) * size;
  g.lineJoin = "round";
  const f = lineStep(it);
  const top = (-(lines.length - 1) * size * f) / 2;
  lines.forEach((l, k) => {
    const y = cell ? Math.round(top + k * size * f + cap / 2) : top + k * size * f + cap / 2;
    const parts = pieces(l);
    // 絵・ルビの無い行は今までどおり textAlign で置き、ある行は左から切れごとに置く。
    if (!parts.some((p) => p.icon !== undefined || p.ruby)) {
      g.textAlign = ["left", "center", "right"][it.align] ?? "center";
      // 影 (set_shadow): 字をずらして影の色で先に塗る (向きは単位の 1/10)。
      if (it.shadowX || it.shadowY) {
        g.fillStyle = rgba(it.shadow, it.alpha);
        g.fillText(l, (it.shadowX / 10) * s, y + (it.shadowY / 10) * s);
      }
      if (it.line > 0) {
        g.lineWidth = (it.line / 10) * s;
        g.strokeStyle = rgba(it.stroke, it.alpha * 0.85);
        g.strokeText(l, 0, y);
      }
      g.fillStyle = rgba(it.color, it.alpha);
      g.fillText(l, 0, y);
      return;
    }
    const width = measure(l);
    let x = it.align === 0 ? 0 : it.align === 2 ? -width : -width / 2;
    const middle = top + k * size * f;
    g.textAlign = "left";
    const drawTextRun = (str, atX, atY, strokeScale) => {
      if (it.shadowX || it.shadowY) {
        g.fillStyle = rgba(it.shadow, it.alpha);
        g.fillText(str, atX + (it.shadowX / 10) * s * strokeScale, atY + (it.shadowY / 10) * s * strokeScale);
      }
      if (it.line > 0) {
        g.lineWidth = (it.line / 10) * s * strokeScale;
        g.strokeStyle = rgba(it.stroke, it.alpha * 0.85);
        g.strokeText(str, atX, atY);
      }
      g.fillStyle = rgba(it.color, it.alpha);
      g.fillText(str, atX, atY);
    };
    for (const p of parts) {
      if (p.text !== undefined) {
        drawTextRun(p.text, x, y, 1);
        x += g.measureText(p.text).width;
      } else if (p.ruby) {
        const baseW = g.measureText(p.base).width;
        const rubySize = size * RUBY_SCALE;
        const saved = g.font;
        g.font = `${font.weight} ${rubySize}px ${font.family}`;
        const readW = g.measureText(p.reading).width;
        const advance = Math.max(baseW, readW);
        const readMiddle = middle - size * RUBY_OFFSET;
        const readCap = capHeight(g, font) * rubySize;
        const readY = cell ? Math.round(readMiddle + readCap / 2) : readMiddle + readCap / 2;
        drawTextRun(p.reading, x + (advance - readW) / 2, readY, RUBY_STROKE_SCALE);
        g.font = saved;
        drawTextRun(p.base, x + (advance - baseW) / 2, y, 1);
        x += advance;
      } else {
        const picture = iconOf(p.icon, images, names);
        if (!picture) continue;
        const tall = size * p.scale;
        const w = (tall * picture.naturalWidth) / picture.naturalHeight;
        g.save();
        g.globalAlpha = it.alpha / 1000;
        g.imageSmoothingEnabled = !(it.dash === -1 || cell);
        g.drawImage(picture, x, middle - tall / 2, w, tall);
        g.restore();
        x += w;
      }
    }
  });
}

// set_text_picture の絵: 決めた大きさで一度塗った絵 (alpha を掛けない) と、2x2 の平均で縮めた段を覚える。
// 鍵は埋めた後の文と、絵を変える値 (位置・回転・倍率・濃さは入れない)。古い物から捨てる。
const pictures = new Map();
const PICTURE_LIMIT = 256;
const PICTURE_LEVELS = 8;

// 縮める段: 絵の画素 1 つが画面の画素 1 つ以上になる中で最も小さい段 (engine/kizu/engine/text_picture.kizu と同じ)。
export function pictureLevel(scale) {
  let level = 0;
  let step = 2;
  while (level < PICTURE_LEVELS - 1 && scale * step <= 1.000001) {
    level += 1;
    step *= 2;
  }
  return level;
}

// 2x2 の平均で半分にする (alpha を掛けた BGRA/RGBA の 32 bit。外は透明。kizu の picture_halve と同じ丸め)。
export function pictureHalve(from, fw, fh) {
  const tw = (fw + 1) >> 1;
  const th = (fh + 1) >> 1;
  const into = new Uint32Array(tw * th);
  for (let y = 0; y < th; y += 1) {
    for (let x = 0; x < tw; x += 1) {
      let rb = 0x00020002;
      let ag = 0x00020002;
      for (let dy = 0; dy < 2; dy += 1) {
        const sy = y * 2 + dy;
        if (sy >= fh) continue;
        for (let dx = 0; dx < 2; dx += 1) {
          const sx = x * 2 + dx;
          if (sx >= fw) continue;
          const v = from[sy * fw + sx];
          rb += v & 0x00ff00ff;
          ag += (v >>> 8) & 0x00ff00ff;
        }
      }
      into[y * tw + x] = (((rb >>> 2) & 0x00ff00ff) | (((ag >>> 2) & 0x00ff00ff) << 8)) >>> 0;
    }
  }
  return into;
}

function newCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function picture(g, it, s, byId, font, grid, cell, lang, images, names, scaleX, scaleY) {
  const base = { ...it, x: 0, y: 0, h: it.flip, rot: 0, line2: 0, alpha: 1000, alpha2: 1000, flip: 0, clipW: -1, blend: 0 };
  const filled = brokenText(byId, base, lang);
  if (!filled) return;
  const ready = images.filter((p) => p && p.complete !== false).length;
  const key = [filled, font.family, font.weight, s, cell, base.h, base.w, base.dash, base.align, base.color, base.line, base.stroke, base.shadow, base.shadowX, base.shadowY, base.lineStep, ready].join("|");
  let pic = pictures.get(key);
  if (pic) pictures.delete(key);
  else pic = makePicture(base, s, byId, font, cell, lang, images, names);
  if (!pic) return;
  pictures.set(key, pic);
  while (pictures.size > PICTURE_LIMIT) pictures.delete(pictures.keys().next().value);
  const k = it.h / it.flip;
  const level = pictureLevel(k * Math.max(scaleX, scaleY));
  const at = pictureLevelOf(pic, level);
  const step = 2 ** level;
  if (grid) g.translate(onGrid(it.x * s, grid), onGrid(it.y * s, grid));
  else if (cell) g.translate(Math.round(it.x * s), Math.round(it.y * s));
  else g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  g.scale(scaleX * k, scaleY * k);
  g.globalAlpha = it.alpha / 1000;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "low";
  g.drawImage(at.canvas, pic.ox - step, pic.oy - step, at.canvas.width * step, at.canvas.height * step);
}

// 決めた大きさで塗った絵 (段 0)。範囲は Mac の draw_text_scratch と同じ: 字の大きさの 0.65 倍と縁取りと 4 画素を足す。
function makePicture(base, s, byId, font, cell, lang, images, names) {
  const probe = newCanvas(1, 1).getContext("2d");
  const t = textLines(probe, base, s, byId, font, cell, lang, images, names);
  const widest = Math.max(0, ...t.lines.map(t.measure));
  const x0 = base.align === 0 ? 0 : base.align === 2 ? -widest : -widest / 2;
  const top = (-(t.lines.length - 1) * t.size * lineStep(base)) / 2;
  const grow = t.size * 0.65 + Math.abs((base.line / 10) * s) + 4;
  let left = x0 - grow;
  let right = x0 + widest + grow;
  let up = top - t.size * 0.55 - grow;
  if (hasRuby(t.lines.join("\n"))) up -= t.size * 0.42;
  let down = top + (t.lines.length - 1) * t.size * lineStep(base) + t.size * 0.55 + grow;
  if (base.shadowX || base.shadowY) {
    const dx = (base.shadowX / 10) * s;
    const dy = (base.shadowY / 10) * s;
    left = Math.min(left, left + dx);
    right = Math.max(right, right + dx);
    up = Math.min(up, up + dy);
    down = Math.max(down, down + dy);
  }
  const ox = Math.floor(left);
  const oy = Math.floor(up);
  const w = Math.min(Math.max(Math.ceil(right) - ox, 1), 4096);
  const h = Math.min(Math.max(Math.ceil(down) - oy, 1), 4096);
  const canvas = newCanvas(w, h);
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.translate(-ox, -oy);
  const drawn = textLines(c, base, s, byId, font, cell, lang, images, names);
  drawTextLines(c, base, s, drawn, font, cell, images, names);
  const rgba = c.getImageData(0, 0, w, h).data;
  const level0 = new Uint32Array(w * h);
  for (let k = 0; k < w * h; k += 1) {
    const a = rgba[k * 4 + 3];
    const r = Math.round((rgba[k * 4] * a) / 255);
    const gg = Math.round((rgba[k * 4 + 1] * a) / 255);
    const b = Math.round((rgba[k * 4 + 2] * a) / 255);
    level0[k] = ((a << 24) | (b << 16) | (gg << 8) | r) >>> 0;
  }
  return { ox, oy, w, h, data: [level0], canvases: [] };
}

// 段 level の絵 (外に透明な 1 画素の枠を付けた canvas)。縮めた段は上の段から 2x2 の平均で作る。
function pictureLevelOf(pic, level) {
  for (let l = pic.data.length; l <= level; l += 1) {
    const fw = levelSize(pic.w, l - 1);
    const fh = levelSize(pic.h, l - 1);
    pic.data.push(pictureHalve(pic.data[l - 1], fw, fh));
  }
  if (!pic.canvases[level]) {
    const w = levelSize(pic.w, level);
    const h = levelSize(pic.h, level);
    const canvas = newCanvas(w + 2, h + 2);
    const image = new ImageData(w + 2, h + 2);
    const from = pic.data[level];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = from[y * w + x];
        const a = v >>> 24;
        if (a === 0) continue;
        const at = ((y + 1) * (w + 2) + x + 1) * 4;
        image.data[at] = Math.round(((v & 255) * 255) / a);
        image.data[at + 1] = Math.round((((v >>> 8) & 255) * 255) / a);
        image.data[at + 2] = Math.round((((v >>> 16) & 255) * 255) / a);
        image.data[at + 3] = a;
      }
    }
    canvas.getContext("2d").putImageData(image, 0, 0);
    pic.canvases[level] = { canvas };
  }
  return pic.canvases[level];
}

function levelSize(size, level) {
  let n = size;
  for (let k = 0; k < level; k += 1) n = (n + 1) >> 1;
  return n;
}

// 単色塗りつぶしと枠線の任意 2D 多角形 (凸・凹多角形対応)。alpha が塗りの濃さ、alpha2 が枠線の濃さ。
function polygon(g, it, s) {
  const vertices = it.vertices;
  if (!vertices || vertices.length < 3) return;
  g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  g.beginPath();
  g.moveTo(vertices[0].x * s, vertices[0].y * s);
  for (let k = 1; k < vertices.length; k += 1) {
    g.lineTo(vertices[k].x * s, vertices[k].y * s);
  }
  g.closePath();
  if (it.alpha > 0) {
    g.fillStyle = rgba(it.color, it.alpha);
    g.fill();
  }
  if (it.line > 0 && it.alpha2 > 0) {
    g.lineWidth = (it.line / 10) * s;
    g.lineCap = "butt";
    g.lineJoin = "round";
    if (it.dash > 0) g.setLineDash([it.dash * s, it.dash * s * 0.8]);
    g.strokeStyle = rgba(it.stroke, it.alpha2);
    g.stroke();
  }
}

// 輪のゲージ: 中心 x y・半径 w の円を、上から時計回りに share (a / 10000) だけ、太さ line / 10 で描く。rot は始めの向き。
function ring(g, it, s) {
  const share = it.a / 10000;
  if (share <= 0) return;
  const start = -Math.PI / 2 + it.rot / 1000;
  g.strokeStyle = rgba(it.color, it.alpha);
  g.lineWidth = (it.line / 10) * s;
  g.lineCap = "butt";
  g.beginPath();
  g.arc(it.x * s, it.y * s, it.w * s, start, start + Math.PI * 2 * Math.min(share, 1));
  g.stroke();
}

// 書体の cap height (字の大きさを 1 とした "H" の高さ)。書体ごとに 1 度だけ測る。
const caps = new Map();
function capHeight(g, font) {
  const key = `${font.weight} ${font.family}`;
  let cap = caps.get(key);
  if (cap === undefined) {
    const before = g.font;
    g.font = `${font.weight} 1000px ${font.family}`;
    g.textBaseline = "alphabetic";
    cap = g.measureText("H").actualBoundingBoxAscent / 1000 || 0.7;
    g.font = before;
    caps.set(key, cap);
  }
  return cap;
}

// 周りを暗くして、真ん中へ目を集める。
function shade(g, it, width, height) {
  const vignette = g.createRadialGradient(width / 2, height / 2, height * 0.35, width / 2, height / 2, height * 0.95);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, `rgba(0,0,0,${it.alpha / 1000})`);
  g.fillStyle = vignette;
  g.fillRect(0, 0, width, height);
}

// 絵 (透明つきの PNG) を中心 x y・大きさ w h に置く。色 (白ならそのまま) を掛け、濃さ alpha で重ねる。
// c > 0 ならシートの一部 (左上 a b・幅 c・高さ name の画素) だけを描く。dash が -1 なら近い画素で拡大する (ドット絵)。flip の 1 は左右、2 は上下の反転。
// 撮った 3D の画面 (photo.js) は番号 PHOTO_IMAGE_BASE + 枠、2 つ目のカメラの絵 (view.js) は VIEW_IMAGE_BASE + 枠 で、photo(番号) が返す。
function image(g, it, s, images, photo) {
  const source = it.text >= PHOTO_IMAGE_BASE ? (photo?.(it.text) ?? null) : images[it.text];
  if (!source) return;
  g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  if (it.flip) g.scale(it.flip & 1 ? -1 : 1, it.flip & 2 ? -1 : 1);
  g.globalAlpha = it.alpha / 1000;
  g.imageSmoothingEnabled = it.dash !== -1;
  g.imageSmoothingQuality = "high";
  const w = it.w * s;
  const h = it.h * s;
  const picture = tinted(source, it.color);
  if (it.kind === IMAGE_POLYGON) {
    polygonImage(g, it.vertices, s, picture);
  } else if (it.warp) {
    polygonImage(g, warpTriangles(it), s, picture, it.c > 0 ? [it.a, it.b, it.c, it.name] : null);
  } else if (it.c > 0) g.drawImage(picture, it.a, it.b, it.c, it.name, -w / 2, -h / 2, w, h);
  else g.drawImage(picture, -w / 2, -h / 2, w, h);
}

// 絵を網で歪める (kizu の set_warp)。知らせの列の 8 (cols・rows) と 9 (頂点ごとの dx・dy、1/100 単位) を絵に付け、使ったら true。
export function addWarpArg(it, kind, value, extra) {
  if (it.kind !== IMAGE || (kind !== 8 && kind !== 9)) return false;
  if (kind === 8) it.warp = { cols: value, rows: extra, points: [] };
  else it.warp?.points.push(value / 100, extra / 100);
  return true;
}

// 升を 2 つの三角形 ((c,r)・(c+1,r)・(c+1,r+1) と (c,r)・(c+1,r+1)・(c,r+1)) に分け、頂点を回す前・反転する前の絵の中の位置 (中心が 0) にする。
function warpTriangles(it) {
  const { cols, rows, points } = it.warp;
  const at = (c, r) => {
    const k = (r * (cols + 1) + c) * 2;
    return { x: -it.w / 2 + (it.w * c) / cols + points[k], y: -it.h / 2 + (it.h * r) / rows + points[k + 1], u: c / cols, v: r / rows };
  };
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      out.push(at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r), at(c + 1, r + 1), at(c, r + 1));
    }
  }
  return out;
}

let polygonSurface;
function polygonImage(g, vertices, s, picture, part = null) {
  const transform = g.getTransform();
  const corners = vertices.map(({x,y}) => transform.transformPoint({x:x*s, y:y*s}));
  const left = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x))));
  const top = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))));
  const right = Math.min(g.canvas.width, Math.ceil(Math.max(...corners.map(p => p.x))));
  const bottom = Math.min(g.canvas.height, Math.ceil(Math.max(...corners.map(p => p.y))));
  if (right <= left || bottom <= top) return;
  polygonSurface ??= document.createElement("canvas");
  if (polygonSurface.width < right-left) polygonSurface.width = right-left;
  if (polygonSurface.height < bottom-top) polygonSurface.height = bottom-top;
  const layer = polygonSurface.getContext("2d");
  layer.resetTransform();
  layer.clearRect(0, 0, right-left, bottom-top);
  layer.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e-left, transform.f-top);
  layer.imageSmoothingEnabled = g.imageSmoothingEnabled;
  layer.imageSmoothingQuality = g.imageSmoothingQuality;
  layer.globalCompositeOperation = "lighter";
  for (let k = 0; k < vertices.length; k += 3) {
    const [p, q, r] = vertices.slice(k, k + 3);
    const u1 = q.u - p.u, v1 = q.v - p.v, u2 = r.u - p.u, v2 = r.v - p.v;
    const det = u1 * v2 - u2 * v1;
    if (!det) continue;
    const a = ((q.x - p.x) * v2 - (r.x - p.x) * v1) * s / det;
    const b = ((q.y - p.y) * v2 - (r.y - p.y) * v1) * s / det;
    const c = ((r.x - p.x) * u1 - (q.x - p.x) * u2) * s / det;
    const d = ((r.y - p.y) * u1 - (q.y - p.y) * u2) * s / det;
    layer.save();
    layer.beginPath();
    layer.moveTo(p.x * s, p.y * s);
    layer.lineTo(q.x * s, q.y * s);
    layer.lineTo(r.x * s, r.y * s);
    layer.closePath();
    layer.clip();
    layer.transform(a, b, c, d, p.x * s - a * p.u - c * p.v, p.y * s - b * p.u - d * p.v);
    if (part) layer.drawImage(picture, part[0], part[1], part[2], part[3], 0, 0, 1, 1);
    else layer.drawImage(picture, 0, 0, 1, 1);
    layer.restore();
  }
  g.resetTransform();
  g.drawImage(polygonSurface, 0, 0, right-left, bottom-top, left, top, right-left, bottom-top);
}

// 色を掛けた絵 (色ごとに 1 度だけ作る)。色は透明を掛ける前の値に掛ける (縁が黒くにじまない)。
let tints = new WeakMap();
const MAX_TINTS_PER_SOURCE = 24;
// WHY: GPU が落ちると、覚えておいた canvas (ここと set_text_picture) も空になるので、捨てて作り直させる。
export function forgetPictures() {
  pictures.clear();
  tints = new WeakMap();
}
export function untint(source) {
  const byColor = tints.get(source);
  if (byColor) {
    for (const canvas of byColor.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    byColor.clear();
  }
  tints.delete(source);
}
function tinted(source, color) {
  if (color === 0xffffff) return source;
  let byColor = tints.get(source);
  if (!byColor) tints.set(source, (byColor = new Map()));
  let canvas = byColor.get(color);
  if (canvas) {
    byColor.delete(color);
    byColor.set(color, canvas);
    return canvas;
  }
  canvas = document.createElement("canvas");
  canvas.width = source.naturalWidth ?? source.width;
  canvas.height = source.naturalHeight ?? source.height;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(source, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const m = [(color >>> 16) & 255, (color >>> 8) & 255, color & 255];
  for (let k = 0; k < data.data.length; k += 4) {
    for (let c = 0; c < 3; c += 1) data.data[k + c] = Math.round((data.data[k + c] * m[c]) / 255);
  }
  g.putImageData(data, 0, 0);
  while (byColor.size >= MAX_TINTS_PER_SOURCE) {
    const oldestKey = byColor.keys().next().value;
    const oldestCanvas = byColor.get(oldestKey);
    byColor.delete(oldestKey);
    if (oldestCanvas) {
      oldestCanvas.width = 0;
      oldestCanvas.height = 0;
    }
  }
  byColor.set(color, canvas);
  return canvas;
}
