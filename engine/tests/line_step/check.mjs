// set_line_step の絵を測る。get は (x, y) → [r, g, b] (1280x720)。字は 4 つで、画面を 4 つに分けた所に 1 つずつ、どれも 3 行
// (左上: 指定無し、右上: 送り 96、左下: set_wrap で折り返して送り 80、右下: 送り 96 を set_text_picture の絵で)。
// 行ごとの字の帯 (大文字の高さ) の真ん中を測り、行の送りと、3 行の塊の真ん中 (揃えの点の y) を比べる。
export const W = 1280;
export const H = 720;
const PX = H / 1000;
export const CASES = [
  { name: "default", area: [0, 0, 640, 380], y: 300, step: 60 * 1.1 },
  { name: "wide", area: [640, 0, 1280, 380], y: 300, step: 96 },
  { name: "wrapped", area: [0, 380, 640, 720], y: 725, step: 80 },
  { name: "picture", area: [640, 380, 1280, 720], y: 725, step: 96 },
];

const ink = (p, bg) => Math.max(Math.abs(p[0] - bg[0]), Math.abs(p[1] - bg[1]), Math.abs(p[2] - bg[2]));

// 行の帯は濃い画素 (差 96 より上) のある行の続きで分け、帯の真ん中は帯と上下 2 行の濃さの重心 (画素の真ん中が +0.5) にする。
export function bands(get) {
  const bg = get(2, 2);
  return CASES.map(({ name, area: [x0, y0, x1, y1] }) => {
    const mass = [];
    const hit = [];
    for (let y = y0; y < y1; y++) {
      let sum = 0;
      let dark = false;
      for (let x = x0; x < x1; x++) {
        const d = ink(get(x, y), bg);
        sum += d;
        dark ||= d > 96;
      }
      mass.push(sum);
      hit.push(dark);
    }
    const out = [];
    let start = -1;
    for (let k = 0; k <= hit.length; k++) {
      if (hit[k] && start < 0) start = k;
      if (!hit[k] && start >= 0) {
        let sum = 0;
        let moment = 0;
        for (let j = Math.max(start - 2, 0); j < Math.min(k + 2, mass.length); j++) {
          sum += mass[j];
          moment += mass[j] * (y0 + j + 0.5);
        }
        out.push(moment / sum);
        start = -1;
      }
    }
    if (out.length !== 3) throw new Error(`${name}: ${out.length} line bands (want 3): ${out.map((v) => v.toFixed(1)).join(", ")}`);
    return out;
  });
}

// 1 つの host: 2 つの送りの平均は 0.5 画素、1 つずつは 1 画素 (host は行の基準線を画素に揃えることがある)、塊の真ん中は 2 画素 (書体の大文字の高さ) までずれてよい。
export function checkSteps(get, label) {
  const found = bands(get);
  const lines = CASES.map(({ name, y, step }, k) => {
    const [a, b, c] = found[k];
    const want = step * PX;
    if (Math.abs((c - a) / 2 - want) > 0.5 || Math.abs(b - a - want) > 1 || Math.abs(c - b - want) > 1) throw new Error(`${label}: ${name}: line step ${(b - a).toFixed(2)} / ${(c - b).toFixed(2)} px (want ${want.toFixed(2)})`);
    if (Math.abs(b - y * PX) > 2) throw new Error(`${label}: ${name}: middle line at ${b.toFixed(2)} px (want ${(y * PX).toFixed(1)})`);
    return `${name} ${(b - a).toFixed(2)}・${(c - b).toFixed(2)}/${want.toFixed(2)}`;
  });
  return `${label}: ${lines.join(", ")}`;
}

// 2 つの host: 1 行目と 3 行目の、真ん中の行からの距離は 1 画素までずれてよい (塊の位置は書体の大文字の高さで host ごとに違うので、checkSteps が字の y と比べる)。
export function crossSteps(getA, getB, label) {
  const a = bands(getA);
  const b = bands(getB);
  let worst = 0;
  CASES.forEach(({ name }, k) => {
    for (const n of [0, 2]) {
      const d = Math.abs(a[k][n] - a[k][1] - (b[k][n] - b[k][1]));
      worst = Math.max(worst, d);
      if (d > 1) throw new Error(`${label}: ${name}: line ${n} is ${(a[k][n] - a[k][1]).toFixed(2)} vs ${(b[k][n] - b[k][1]).toFixed(2)} px from the middle line`);
    }
  });
  return `${label}: 行の距離の差 ${worst.toFixed(2)} 画素まで`;
}
