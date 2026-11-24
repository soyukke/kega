// set_text_picture の絵 (pic) を、同じ字を決めた大きさで組んで set_text_scale で拡大・縮小した絵 (vec) と比べる。
// get(name) は (x, y) → [r, g, b] (1280x720。name は pic16・vec16 … pic160・vec160)。字は 4 つで、画面を 4 つに分けた所に 1 つずつある
// (左上: 縁取り、右上: 影、左下: 回した字、右下: 左揃え)。絵は縮めた段から描くので、細部のにじみは許し、字の外形と濃さの量を比べる。
export const SIZES = [16, 40, 72, 128, 160];
export const W = 1280;
export const H = 720;
const AREAS = [[0, 0, 640, 380], [640, 0, 1280, 380], [0, 380, 640, 720], [640, 380, 1280, 720]];

const ink = (p, bg) => Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2]));

function measure(pixel, bg, [x0, y0, x1, y1]) {
  let left = x1, top = y1, right = x0, bottom = y0, mass = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const d = ink(pixel(x, y), bg);
    mass += d;
    if (d > 48) {
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
  }
  return { left, top, right, bottom, mass };
}

function meanDiff(a, b, [x0, y0, x1, y1]) {
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += ink(a(x, y), b(x, y));
  return sum / ((x1 - x0) * (y1 - y0));
}

// 1 つの host の pic と vec。外形の端は (1 + 字の画素の高さの 3%) 画素まで、濃さの量は小さい字 (40 まで) で 18%・ほかは 6% まで、
// 字の範囲の画素の差の平均は 16 で 18・40 で 12・ほかは 10 までずれてよい (縮めた段のにじみ)。決めた大きさ (128) の回していない字は
// 同じ絵をそのまま写すので 2 まで (回した字は、Windows と Web では今の描き方が字を回して塗るので、ほかの大きさと同じ)。
export function checkPictures(get, label) {
  const lines = [];
  for (const size of SIZES) {
    const pic = get(`pic${size}`), vec = get(`vec${size}`);
    const bg = vec(2, 2);
    const tall = size * H / 1000;
    const edge = 1 + tall * 0.03;
    let worstEdge = 0, worstMass = 0, worstMean = 0;
    for (const [k, area] of AREAS.entries()) {
      const a = measure(pic, bg, area), b = measure(vec, bg, area);
      if (b.right <= b.left) throw new Error(`${label}: size ${size} text ${k}: no ink in the vector picture`);
      const shift = Math.max(Math.abs(a.left - b.left), Math.abs(a.right - b.right), Math.abs(a.top - b.top), Math.abs(a.bottom - b.bottom));
      const mass = Math.abs(a.mass / b.mass - 1);
      const box = [Math.max(Math.min(a.left, b.left) - 4, area[0]), Math.max(Math.min(a.top, b.top) - 4, area[1]), Math.min(Math.max(a.right, b.right) + 4, area[2]), Math.min(Math.max(a.bottom, b.bottom) + 4, area[3])];
      const mean = meanDiff(pic, vec, box);
      worstEdge = Math.max(worstEdge, shift); worstMass = Math.max(worstMass, mass); worstMean = Math.max(worstMean, mean);
      if (shift > edge) throw new Error(`${label}: size ${size} text ${k}: outline moved ${shift} px (limit ${edge.toFixed(1)})`);
      if (mass > (size <= 40 ? 0.18 : 0.06)) throw new Error(`${label}: size ${size} text ${k}: ink differs by ${(mass * 100).toFixed(1)}%`);
      if (mean > (size === 128 && k !== 2 ? 2 : size <= 16 ? 18 : size <= 40 ? 12 : 10)) throw new Error(`${label}: size ${size} text ${k}: pixels differ by ${mean.toFixed(2)} on average`);
    }
    lines.push(`${size}: 端 ${worstEdge} 画素・量 ${(worstMass * 100).toFixed(1)}%・平均 ${worstMean.toFixed(2)}`);
  }
  return `${label}: ${lines.join(", ")}`;
}

// 2 つの host の絵の差: pic どうしの差は、vec どうしの差 (書体と字の塗り方の違い) より 1.5 を超えて大きくならない。
export function crossPictures(getA, getB, label) {
  const lines = [];
  for (const size of SIZES) {
    const whole = [0, 0, W, H];
    const pic = meanDiff(getA(`pic${size}`), getB(`pic${size}`), whole);
    const vec = meanDiff(getA(`vec${size}`), getB(`vec${size}`), whole);
    lines.push(`${size}: 絵 ${pic.toFixed(2)}・字 ${vec.toFixed(2)}`);
    if (pic > vec + 1.5) throw new Error(`${label}: size ${size}: pictures differ by ${pic.toFixed(2)} between hosts (texts by ${vec.toFixed(2)})`);
  }
  return `${label}: ${lines.join(", ")}`;
}
