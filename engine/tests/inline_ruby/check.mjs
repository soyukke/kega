// 文の中のルビ ({ruby:親:読み}) を撮った絵 (1280x720、舞台の 1 単位は 0.72 画素) で確かめる。pixel は (x, y) → [r, g, b]。
const S = 0.72;

function bounds(pixel, x0, y0, x1, y1, match) {
  let left = x1, right = -1, top = y1, bottom = -1, count = 0;
  const rx0 = Math.max(0, Math.floor(x0)), ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(1280, Math.ceil(x1)), ry1 = Math.min(720, Math.ceil(y1));
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      if (match(pixel(x, y))) {
        if (x < left) left = x;
        if (x + 1 > right) right = x + 1;
        if (y < top) top = y;
        if (y + 1 > bottom) bottom = y + 1;
        count += 1;
      }
    }
  }
  return count > 0 ? { left, right, top, bottom, count, w: right - left, h: bottom - top, cx: (left + right) / 2, cy: (top + bottom) / 2 } : null;
}

const isInk = ([r, g, b]) => r > 120 || g > 120 || b > 120;
const isWhite = ([r, g, b]) => r > 180 && g > 180 && b > 180;
const isRedStroke = ([r, g, b]) => r > 140 && g < 100 && b < 110;

export function measureRuby(pixel, label) {
  const fail = (what) => { throw new Error(`${label}: ${what}`); };
  const need = (x0, y0, x1, y1, what, match = isInk) => {
    const b = bounds(pixel, x0 * S, y0 * S, x1 * S, y1 * S, match);
    if (!b) fail(`${what}: no ink`);
    return b;
  };
  const empty = (x0, y0, x1, y1, what, match = isInk) => {
    const b = bounds(pixel, x0 * S, y0 * S, x1 * S, y1 * S, match);
    if (b) fail(`${what}: unexpected ink (${b.count} px)`);
  };
  const near = (got, want, tol, what) => {
    if (Math.abs(got - want) > tol) fail(`${what}: ${got.toFixed(1)} (want ${want.toFixed(1)} ± ${tol})`);
  };

  // Row 1: left / center / right ruby {ruby:冒険:ぼうけん} + plain 冒険
  const r1LeftRuby = need(40, 85, 280, 134, "left ruby reading");
  const r1LeftBase = need(40, 136, 280, 215, "left ruby base");
  near(r1LeftRuby.cx, r1LeftBase.cx, 4.0, "left ruby reading centered over base");
  near(r1LeftBase.left, 80 * S, 10.0, "left ruby base left");

  const r1CenterRuby = need(420, 85, 700, 134, "center ruby reading");
  const r1CenterBase = need(420, 136, 700, 215, "center ruby base");
  near(r1CenterBase.cx, 560 * S, 4.0, "center ruby base cx");
  near(r1CenterRuby.cx, 560 * S, 4.0, "center ruby reading cx");

  const r1RightRuby = need(820, 85, 1080, 134, "right ruby reading");
  const r1RightBase = need(820, 136, 1080, 215, "right ruby base");
  near(r1RightRuby.cx, r1RightBase.cx, 4.0, "right ruby reading centered over base");
  near(r1RightBase.right, 1040 * S, 10.0, "right ruby base right");

  const plainBase = need(1280, 136, 1560, 215, "plain base");
  empty(1280, 85, 1560, 130, "plain text ruby band");
  near(r1CenterBase.w, plainBase.w, 4.0, "short ruby matches plain width");

  // Row 2 left: mixed text 新しい{ruby:魔法:まほう}を使う
  const mixRuby = need(100, 355, 740, 404, "mixed ruby reading");
  const mixBase = need(100, 406, 740, 485, "mixed base");
  near(mixBase.cx, 420 * S, 5.0, "mixed base cx");
  near(mixRuby.cx, 420 * S, 12.0, "mixed ruby reading over middle kanji");
  if (mixRuby.w >= mixBase.w * 0.45) fail(`mixed ruby reading too wide: ${mixRuby.w} vs base ${mixBase.w}`);

  // Row 2 mid: wider reading {ruby:旅:たびじ}{ruby:旅:たびじ}
  const wideRuby = need(840, 355, 1280, 404, "wide ruby reading");
  const wideBase = need(840, 406, 1280, 485, "wide ruby base");
  near(wideRuby.cx, 1060 * S, 5.0, "wide ruby reading cx");
  near(wideBase.cx, 1060 * S, 5.0, "wide ruby base cx");
  if (wideRuby.w <= r1CenterBase.w * 1.05) fail(`wide reading did not widen advance: ${wideRuby.w} vs ${r1CenterBase.w}`);
  // Two copies of 旅 must have a clear empty gap in the center between the two bases.
  empty(1055, 410, 1065, 480, "gap between wide ruby bases");

  // Row 2 right: shrink-to-width (200 units = 144 px)
  const fitRuby = need(1360, 360, 1640, 412, "shrunk ruby reading");
  const fitBase = need(1360, 414, 1640, 480, "shrunk ruby base");
  near(fitBase.cx, 1500 * S, 5.0, "shrunk base cx");
  near(fitRuby.cx, 1500 * S, 5.0, "shrunk ruby cx");
  if (fitBase.w > 205 * S) fail(`shrunk base exceeded width: ${fitBase.w} > ${(205 * S).toFixed(1)}`);
  if (fitBase.h >= plainBase.h * 0.9) fail(`shrunk base did not shrink vertically: ${fitBase.h} vs ${plainBase.h}`);

  // Row 3 col 1: wrapped 2 lines 新しい{ruby:冒険:ぼうけん}の{ruby:旅:たびじ}
  const wrap1Ruby = need(60, 615, 460, 662, "wrapped line 1 ruby");
  const wrap1Base = need(60, 665, 460, 735, "wrapped line 1 base");
  const wrap2Ruby = need(60, 745, 460, 792, "wrapped line 2 ruby");
  const wrap2Base = need(60, 795, 460, 865, "wrapped line 2 base");
  if (wrap1Base.w > 350 * S || wrap2Base.w > 350 * S) fail(`wrapped line exceeded width: ${wrap1Base.w}, ${wrap2Base.w}`);

  // Row 3 col 2: stroked {ruby:冒険:ぼうけん}
  const stRubyFill = need(640, 678, 880, 725, "stroked ruby reading fill", isWhite);
  const stBaseFill = need(640, 727, 880, 800, "stroked ruby base fill", isWhite);
  const stRubyStroke = need(640, 672, 880, 728, "stroked ruby reading stroke", isRedStroke);
  const stBaseStroke = need(640, 727, 880, 808, "stroked ruby base stroke", isRedStroke);
  near(stRubyFill.cx, stBaseFill.cx, 4.0, "stroked ruby centered");
  if (stRubyStroke.count < 20 || stBaseStroke.count < 80) fail(`stroke pixels too low: ruby=${stRubyStroke.count} base=${stBaseStroke.count}`);

  // Row 3 col 3: set_text_picture {ruby:冒険:ぼうけん}
  const picRuby = need(1020, 678, 1260, 725, "picture ruby reading");
  const picBase = need(1020, 727, 1260, 800, "picture ruby base");
  near(picRuby.cx, 1140 * S, 4.0, "picture ruby cx");
  near(picBase.cx, 1140 * S, 4.0, "picture base cx");
  near(picRuby.h, stRubyFill.h, 5.0, "picture ruby not clipped vertically");

  // Row 3 col 4: invalid {ruby:壊れ} renders as plain text
  const invBase = need(1320, 725, 1740, 800, "invalid ruby plain text");
  empty(1320, 670, 1740, 718, "invalid ruby band");
  if (invBase.w < 100) fail(`invalid ruby too narrow: ${invBase.w}`);

  return {
    r1LeftBase, r1LeftRuby, r1CenterBase, r1CenterRuby, r1RightBase, r1RightRuby,
    mixBase, mixRuby, wideBase, wideRuby, fitBase, fitRuby,
    wrap1Base, wrap1Ruby, wrap2Base, wrap2Ruby,
    stRubyFill, stBaseFill, picRuby, picBase,
  };
}

export function checkRuby(pixel, label) {
  const m = measureRuby(pixel, label);
  return `${label}: ruby placed, aligned, widened, shrunk, wrapped, stroked, and pictured (center ruby cy=${m.r1CenterRuby.cy.toFixed(1)}, base cy=${m.r1CenterBase.cy.toFixed(1)})`;
}
