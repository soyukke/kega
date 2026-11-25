// set_warp の絵を比べる。get(name) は (x, y) → [r, g, b] (1280x720。name は plain・zero・moved・shifted・wave・solid。main.kizu の scene)。
export const W = 1280;
export const H = 720;
export const NAMES = ["plain", "zero", "moved", "shifted", "wave", "solid"];
const S = H / 1000;

const diff = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));

function compare(a, b, skip = () => false) {
  let worst = 0, sum = 0, over = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (skip(x, y)) continue;
    const d = diff(a(x, y), b(x, y));
    worst = Math.max(worst, d);
    sum += d;
    if (d > 24) over += 1;
  }
  return { worst, mean: sum / (W * H), over };
}

function wave(cols, rows, amp) {
  const out = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) out.push(amp * Math.sin(c * 0.9 + r * 0.4), amp * 0.6 * Math.cos(c * 0.5 - r * 0.8));
  return out;
}

const SHEAR = [-40, 30, 10, -20, 50, 10, 0, 45, 30, -15, -20, 25, 60, -35, -10, 5, 20, 20, 40, -25, -30, 40, 15, -10];

// 白い絵 (中心 x y・大きさ w h・回転 rot・格子 cols rows・ずらし offsets) の外周。頂点は回す前の絵の中で (-w/2 + w c/cols + dx, ...)。
const SOLIDS = [
  { x: 450, y: 300, w: 600, h: 400, rot: 0, cols: 16, rows: 16, offsets: wave(16, 16, 15) },
  { x: 1300, y: 600, w: 500, h: 500, rot: 0.3, cols: 3, rows: 2, offsets: SHEAR },
];

// stage は舞台の置き場 (画素の左上 x y・幅 w・高さ h)。shot は画面の全部、開発ウィンドウ (studio) は真ん中の舞台。
export const FULL = { x: 0, y: 0, w: W, h: H };

function outline({ x, y, w, h, rot, cols, rows, offsets }, stage) {
  const k = stage.h / 1000;
  const at = (c, r) => {
    const n = (r * (cols + 1) + c) * 2;
    const lx = -w / 2 + (w * c) / cols + Math.round(offsets[n] * 100) / 100;
    const ly = -h / 2 + (h * r) / rows + Math.round(offsets[n + 1] * 100) / 100;
    return [stage.x + (x + lx * Math.cos(rot) - ly * Math.sin(rot)) * k, stage.y + (y + lx * Math.sin(rot) + ly * Math.cos(rot)) * k];
  };
  const ring = [];
  for (let c = 0; c < cols; c++) ring.push(at(c, 0));
  for (let r = 0; r < rows; r++) ring.push(at(cols, r));
  for (let c = cols; c > 0; c--) ring.push(at(c, rows));
  for (let r = rows; r > 0; r--) ring.push(at(0, r));
  return ring;
}

function place(ring, px, py) {
  let inside = false, near = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const [ax, ay] = ring[k], [bx, by] = ring[(k + 1) % ring.length];
    if ((ay > py) !== (by > py) && px < ax + ((py - ay) * (bx - ax)) / (by - ay)) inside = !inside;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    near = Math.min(near, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return { inside, near };
}

// 白い絵を歪めた所 (solid): 外周から 2 画素より内は白 (継ぎ目が無い)、外は黒 (歪めた形が決めた所にある)。
function checkSolid(get, label, stage = FULL) {
  const rings = SOLIDS.map((solid) => outline(solid, stage));
  let inner = 0, outer = 0;
  for (let y = Math.ceil(stage.y + 2); y < Math.floor(stage.y + stage.h - 2); y++) for (let x = Math.ceil(stage.x + 2); x < Math.floor(stage.x + stage.w - 2); x++) {
    const places = rings.map((ring) => place(ring, x + 0.5, y + 0.5));
    if (places.some((p) => p.near < 2)) continue;
    const p = get(x, y);
    if (places.some((q) => q.inside)) {
      inner += 1;
      if (Math.min(...p) < 250) throw new Error(`${label}: solid: (${x}, ${y}) inside the warped picture is ${p} (a seam)`);
    } else {
      outer += 1;
      if (Math.max(...p) > 8) throw new Error(`${label}: solid: (${x}, ${y}) outside the warped picture is ${p}`);
    }
  }
  return `内 ${inner}・外 ${outer} 画素`;
}

// 動かした絵 (moved・shifted の左上と右上) の外周の 1.5 画素。縁の塗り方 (歪めない絵は host によって縁を AA しない) は比べない。
const MOVED = [[480, 280, 600, 400], [1270, 280, 600, 400]];
const onEdge = (x, y) => MOVED.some(([cx, cy, w, h]) => {
  const px = x + 0.5, py = y + 0.5;
  const x0 = (cx - w / 2) * S, x1 = (cx + w / 2) * S, y0 = (cy - h / 2) * S, y1 = (cy + h / 2) * S;
  const inside = px > x0 - 1.5 && px < x1 + 1.5 && py > y0 - 1.5 && py < y1 + 1.5;
  return inside && (Math.abs(px - x0) < 1.5 || Math.abs(px - x1) < 1.5 || Math.abs(py - y0) < 1.5 || Math.abs(py - y1) < 1.5);
});

// 1 つの host: ずらし 0 は今の絵と同じ画素、どの頂点も同じだけずらした絵は絵を動かした絵と、外周の帯の内側で継ぎ目の差 (24 より大きい差の画素) が無い。
// 24 は補間の違いの分: Windows の歪めない絵は GDI+ の bicubic、歪めた絵は CPU の bilinear (Mac・Web と同じ) で、6.75 倍に伸ばした市松の縁で 19 まで違う。
export function checkHost(get, label) {
  const zero = compare(get("plain"), get("zero"));
  if (zero.worst !== 0) throw new Error(`${label}: zero offsets changed the picture (worst ${zero.worst}, ${zero.over} pixels over 24)`);
  const moved = compare(get("shifted"), get("moved"), onEdge);
  if (moved.over > 0 || moved.mean > 1) throw new Error(`${label}: moving every vertex differs from moving the picture (worst ${moved.worst}, mean ${moved.mean.toFixed(3)}, ${moved.over} pixels over 24)`);
  const solid = checkSolid(get("solid"), label);
  return `${label}: ずらし 0 は同じ・一様なずらしの差 最大 ${moved.worst} 平均 ${moved.mean.toFixed(3)}・${solid}`;
}

// 開発ウィンドウ (Mac の CoreGraphics で舞台を描く): ずらし 0 は今の絵と同じ画素、白い絵を歪めた所は内が白・外が黒。
export function checkStudio(get, stage, label) {
  const zero = compare(get("plain"), get("zero"));
  if (zero.worst !== 0) throw new Error(`${label}: zero offsets changed the picture (worst ${zero.worst}, ${zero.over} pixels over 24)`);
  return `${label}: ずらし 0 は同じ・${checkSolid(get("solid"), label, stage)}`;
}

// 2 つの host: 歪めた絵 (wave・solid) の差は、歪めない絵 (plain) の差より 1.5 を超えて大きくならない。
export function crossHosts(getA, getB, label) {
  const plain = compare(getA("plain"), getB("plain"));
  const lines = [`plain ${plain.mean.toFixed(2)}`];
  for (const name of ["wave", "solid"]) {
    const d = compare(getA(name), getB(name));
    lines.push(`${name} ${d.mean.toFixed(2)}`);
    if (d.mean > plain.mean + 1.5) throw new Error(`${label}: ${name} differs by ${d.mean.toFixed(2)} between hosts (plain by ${plain.mean.toFixed(2)})`);
  }
  return `${label}: ${lines.join("・")}`;
}
