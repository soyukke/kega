// 画面に重ねる 2D の描画コマンド (engine/kizu/engine/overlay.kizu) を canvas に描く。ゲームに依存しない。
// 座標は「舞台の高さを 1000」にした単位。色は 0xRRGGBB、alpha は 0..1000、太さ (line) は単位の 1/10。

const RECT = 1;
const LINE = 2;
const ARROW = 3;
const TEXT = 4;
const SHADE = 5;
const IMAGE = 6;
const RING = 7;
// 既定の書体 (ゲームは kizu の GameFont で同梱の書体に替えられる。host.js)。
export const DEFAULT_FONT = { family: "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', system-ui, sans-serif", weight: 900 };

function rgba(color, alpha) {
  return `rgba(${(color >>> 16) & 255}, ${(color >>> 8) & 255}, ${color & 255}, ${alpha / 1000})`;
}

// 文言の番号 text を name (別の文言の番号) と a b c で埋める。byId は番号 → 文言。
export function fillText(byId, item) {
  const template = byId[item.text] ?? "";
  return template
    .replace(/\{name\}/g, () => byId[item.name] ?? "")
    .replace(/\{([0-2])\}/g, (_, k) => String([item.a, item.b, item.c][Number(k)]));
}

// items を g (width x height の canvas) に出した順に描く。style.font は書体 ({ family, weight })。
// style.grid (1 ドットの canvas の画素。kizu の overlay.grid から) が 0 より大きければ、回していない四角の縁と文字の位置を
// そのドットの格子の画素に合わせる (Roblox の Overlay.luau と同じ)。
export function drawOverlay(g, width, height, items, byId, style = {}) {
  const s = height / 1000;
  const font = style.font ?? DEFAULT_FONT;
  const grid = style.grid ?? 0;
  for (const it of items) {
    if (it.alpha <= 0 && it.alpha2 <= 0) continue;
    g.save();
    if (it.kind === RECT) rect(g, it, s, grid);
    else if (it.kind === LINE) line(g, it, s);
    else if (it.kind === ARROW) arrow(g, it, s);
    else if (it.kind === TEXT) text(g, it, s, byId, font, grid, style.textCell ?? 0);
    else if (it.kind === SHADE) shade(g, it, width, height);
    else if (it.kind === IMAGE) image(g, it, s, style.images ?? []);
    else if (it.kind === RING) ring(g, it, s);
    g.restore();
  }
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
export function wrapBreaks(line) {
  const out = [];
  let previous = -1;
  let at = 0;
  for (const ch of line) {
    const c = ch.codePointAt(0);
    if (at > 0 && previous >= 0) {
      let allowed = (previous === 32 && c !== 32) || (c !== 32 && previous !== 32 && (isWide(previous) || isWide(c)));
      if (allowed && (NO_START.has(c) || NO_END.has(previous))) allowed = false;
      if (allowed) out.push(at);
    }
    previous = c;
    at += ch.length;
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

function text(g, it, s, byId, font, grid, cell = 0) {
  let lines = fillText(byId, it).split("\n");
  let size = cellSize(it.h * s, cell, false);
  g.font = `${font.weight} ${size}px ${font.family}`;
  const wrap = it.dash === 1 && it.w > 0;
  // 折り返す字 (set_wrap) は幅で行を分け、ほかは入る幅を超えるなら小さくする。
  if (wrap) {
    lines = lines.flatMap((l) => wrapLine(l, it.w * s, (piece) => g.measureText(piece).width)).slice(0, 32);
  } else if (it.w > 0) {
    const widest = Math.max(...lines.map((l) => g.measureText(l).width));
    if (widest > it.w * s) {
      size = cellSize((size * (it.w * s)) / widest, cell, true);
      g.font = `${font.weight} ${size}px ${font.family}`;
    }
  }
  if (grid) g.translate(onGrid(it.x * s, grid), onGrid(it.y * s, grid));
  else if (cell) g.translate(Math.round(it.x * s), Math.round(it.y * s));
  else g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  g.textAlign = ["left", "center", "right"][it.align] ?? "center";
  // y は数字と大文字の高さのまん中 (Mac・Windows と同じ)。基準線をそこから書体の cap height の半分だけ下に置く。
  g.textBaseline = "alphabetic";
  const cap = capHeight(g, font) * size;
  g.lineJoin = "round";
  const top = (-(lines.length - 1) * size * 1.1) / 2;
  lines.forEach((l, k) => {
    const y = cell ? Math.round(top + k * size * 1.1 + cap / 2) : top + k * size * 1.1 + cap / 2;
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
  });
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
// c > 0 ならシートの一部 (左上 a b・幅 c・高さ name の画素) だけを描く。dash が -1 なら近い画素で拡大する (ドット絵)。
function image(g, it, s, images) {
  const source = images[it.text];
  if (!source) return;
  g.translate(it.x * s, it.y * s);
  if (it.rot) g.rotate(it.rot / 1000);
  g.globalAlpha = it.alpha / 1000;
  g.imageSmoothingEnabled = it.dash !== -1;
  g.imageSmoothingQuality = "high";
  const w = it.w * s;
  const h = it.h * s;
  const picture = tinted(source, it.color);
  if (it.c > 0) g.drawImage(picture, it.a, it.b, it.c, it.name, -w / 2, -h / 2, w, h);
  else g.drawImage(picture, -w / 2, -h / 2, w, h);
}

// 色を掛けた絵 (色ごとに 1 度だけ作る)。色は透明を掛ける前の値に掛ける (縁が黒くにじまない)。
const tints = new WeakMap();
function tinted(source, color) {
  if (color === 0xffffff) return source;
  let byColor = tints.get(source);
  if (!byColor) tints.set(source, (byColor = new Map()));
  let canvas = byColor.get(color);
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(source, 0, 0);
  const data = g.getImageData(0, 0, canvas.width, canvas.height);
  const m = [(color >>> 16) & 255, (color >>> 8) & 255, color & 255];
  for (let k = 0; k < data.data.length; k += 4) {
    for (let c = 0; c < 3; c += 1) data.data[k + c] = Math.round((data.data[k + c] * m[c]) / 255);
  }
  g.putImageData(data, 0, 0);
  byColor.set(color, canvas);
  return canvas;
}
