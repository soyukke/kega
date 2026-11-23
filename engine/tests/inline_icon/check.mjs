// 文の中の絵 ({icon:名前}) を撮った絵 (1280x720、舞台の 1 単位は 0.72 画素) で確かめる。pixel は (x, y) → [r, g, b]。
// 絵は字の大きさ (倍率 {icon:名前:倍率} があれば掛けた) の高さ・縦横比の幅で、行のまん中の高さに置き、揃え・幅に入れる縮小・折り返しは絵の幅も数える。
// 期待の位置は書体によらない形にしてあるので、どの host も同じ数で確かめる (同じ位置に描かれる)。
const S = 0.72;
const TOL = 1.5;

function blobs(pixel, x0, y0, x1, y1, threshold) {
  const hit = (x, y) => {
    const [r, g, b] = pixel(x, y);
    return r >= threshold && b >= threshold && g <= threshold / 2;
  };
  const columns = [];
  for (let x = x0; x < x1; x++) {
    let top = -1, bottom = -1;
    for (let y = y0; y < y1; y++) if (hit(x, y)) { if (top < 0) top = y; bottom = y + 1; }
    columns.push(top < 0 ? null : [top, bottom]);
  }
  const out = [];
  let run = null;
  columns.forEach((c, k) => {
    if (c && !run) run = { left: x0 + k, right: x0 + k + 1, top: c[0], bottom: c[1] };
    else if (c) { run.right = x0 + k + 1; run.top = Math.min(run.top, c[0]); run.bottom = Math.max(run.bottom, c[1]); }
    else if (run) { out.push(run); run = null; }
  });
  if (run) out.push(run);
  return out;
}

function ink(pixel, x0, y0, x1, y1) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const [r, g, b] = pixel(x, y); if (r > 160 && g > 160 && b > 160) n += 1; }
  return n;
}

export function checkIcons(pixel, label) {
  const fail = (what) => { throw new Error(`${label}: ${what}`); };
  const near = (got, want, what) => { if (Math.abs(got - want) > TOL) fail(`${what}: ${got} (want ${want.toFixed(1)})`); };
  const box = (b, left, top, right, bottom, what) => {
    near(b.left, left * S, `${what} left`); near(b.right, right * S, `${what} right`);
    near(b.top, top * S, `${what} top`); near(b.bottom, bottom * S, `${what} bottom`);
  };
  const one = (x0, y0, x1, y1, what, threshold = 128) => {
    const found = blobs(pixel, x0, y0, x1, y1, threshold);
    if (found.length !== 1) fail(`${what}: ${found.length} pictures (want 1) ${JSON.stringify(found)}`);
    return found[0];
  };
  box(one(0, 20, 250, 240, "left icon"), 100, 100, 200, 200, "left icon");
  box(one(250, 20, 520, 240, "wide icon"), 400, 100, 600, 200, "wide icon");
  box(one(520, 20, 760, 240, "right icon"), 800, 100, 900, 200, "right icon");
  box(one(760, 20, 1280, 240, "icon between letters"), 1250, 100, 1350, 200, "icon between letters");
  if (ink(pixel, 760, 72, 900, 144) === 0 || ink(pixel, 972, 72, 1120, 144) === 0) fail("letters beside the icon are missing");
  const after = one(0, 240, 360, 380, "icon after AB");
  const before = one(360, 240, 760, 380, "icon before AB");
  near(after.top, 375 * S, "icon after AB top"); near(after.bottom, 475 * S, "icon after AB bottom");
  near(after.right - after.left, 100 * S, "icon after AB width");
  near(before.right - before.left, 100 * S, "icon before AB width");
  const ab = after.left - 100 * S;
  if (ab < 20 || ab > 200) fail(`AB is ${ab} px wide`);
  near(900 * S - before.right, ab, "AB before the right-aligned icon");
  if (ink(pixel, 72, after.top, after.left, after.bottom) === 0) fail("AB is not on the line of the icon after it");
  if (ink(pixel, before.right, before.top, 648, before.bottom) === 0) fail("AB is not on the line of the icon before it");
  box(one(760, 240, 1280, 380, "icons shrunk to fit"), 1200, 400, 1400, 450, "icons shrunk to fit");
  const first = blobs(pixel, 100, 420, 480, 540, 128);
  if (first.length !== 2) fail(`wrapped first line: ${first.length} pictures (want 2)`);
  for (const b of first) { near(b.top, 645 * S, "wrapped first line top"); near(b.bottom, 745 * S, "wrapped first line bottom"); near(b.right - b.left, 100 * S, "wrapped first line width"); }
  near((first[0].left + first[1].right) / 2, 400 * S, "wrapped first line center");
  if (first[1].left <= first[0].right) fail("wrapped first line has no space between the icons");
  box(one(100, 540, 480, 622, "wrapped second line"), 350, 755, 450, 855, "wrapped second line");
  const faint = one(480, 420, 800, 622, "half alpha icon", 64);
  box(faint, 850, 700, 950, 800, "half alpha icon");
  const [r, g, b] = pixel(648, 540);
  if (Math.abs(r - 128) > 10 || g > 10 || Math.abs(b - 128) > 10) fail(`half alpha icon color ${[r, g, b]}`);
  if (blobs(pixel, 800, 420, 1280, 622, 64).length !== 0 || ink(pixel, 850, 500, 1050, 580) === 0) fail("plain AB changed");
  box(one(0, 625, 200, 720, "scaled icon"), 100, 900, 170, 970, "scaled icon");
  box(one(300, 625, 700, 720, "scaled icon after AB"), 800, 885, 900, 985, "scaled icon after AB");
  if (ink(pixel, 450, 662, 574, 684) === 0) fail("AB is not on the middle line of the scaled icon after it");
  if (ink(pixel, 450, 625, 574, 651) !== 0 || ink(pixel, 450, 695, 574, 720) !== 0) fail("AB moved with the scaled icon after it");
  box(one(700, 625, 960, 720, "scaled icons centered"), 1062.5, 897.5, 1237.5, 972.5, "scaled icons centered");
  box(one(960, 625, 1280, 720, "scaled icons shrunk to fit"), 1450, 910, 1550, 960, "scaled icons shrunk to fit");
  return `${label}: icons placed, scaled, measured, shrunk and wrapped (AB ${ab.toFixed(1)} px)`;
}
