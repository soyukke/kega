// 撮った絵 (640x360 の BGRA の raw) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// 4 つのボール (左から +x 3.3・1.1・-1.1・-3.3) の、真ん中 (ボールの中) と、輪郭のすぐ外の上半分の輪 (殻が見える所) を見る。
// どの host でも: 殻はボールに隠れて、ボールの中は殻の無い絵 (base) と変わらない。aura は水色の足し算 (明るくなる)・黒の普通の重ね
// (暗くなる)・橙の炎と赤の 2 重 (赤くなる)・虹の足し算 (明るく、輪の場所で色が違う)。motion と later は同じ殻を別の秒で描くので
// 輪が変わる。centi は motion と同じ殻を cm で作ったボール (scale 0.01) に掛けるので、模様が m で決まり motion と同じ絵になる。ほかの host は、殻で輪の色が変わる量 (14 まで。輪の後ろの地面は host で少し違うので色そのものは比べない) とボールの中の色 (10 まで) が基準 (Mac) と揃い、絵全体で大きく違う画素が少ない。
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const NAMES = ["empty", "base", "aura", "motion", "later", "centi"];
const EYE = [0, 2.6, -8];
const TARGET = [0, 1.1, 0];
const FOV = 0.8;
const BALLS = [3.3, 1.1, -1.1, -3.3].map((x) => [x, 1.3, 0]);
const RADIUS = 0.7;

const sub = (a, b) => a.map((v, k) => v - b[k]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((v) => v / Math.hypot(...a));
const front = unit(sub(TARGET, EYE));
const right = unit(cross(front, [0, 1, 0]));
const up = cross(right, front);
const focal = H / 2 / Math.tan(FOV / 2);
const balls = BALLS.map((at) => {
  const d = sub(at, EYE);
  const depth = dot(d, front);
  return { x: W / 2 + (dot(d, right) / depth) * focal, y: H / 2 - (dot(d, up) / depth) * focal, r: (RADIUS / Math.hypot(...d)) * focal };
});
const pixels = (ball, test) => {
  const out = [];
  for (let y = Math.floor(ball.y - ball.r - 20); y <= ball.y + ball.r + 20; y += 1) {
    for (let x = Math.floor(ball.x - ball.r - 20); x <= ball.x + ball.r + 20; x += 1) {
      if (x >= 0 && y >= 0 && x < W && y < H && test(Math.hypot(x - ball.x, y - ball.y), x, y)) out.push(y * W + x);
    }
  }
  return out;
};
const regions = balls.map((ball) => ({
  inside: pixels(ball, (d) => d < ball.r * 0.6),
  ring: pixels(ball, (d, x, y) => d > ball.r + 2 && d < ball.r + 8 && y < ball.y),
}));
const color = (bytes, list) => {
  const sum = [0, 0, 0];
  for (const k of list) for (let c = 0; c < 3; c += 1) sum[c] += bytes[k * 4 + 2 - c];
  return sum.map((v) => v / list.length);
};
const light = (c) => (c[0] + c[1] + c[2]) / 3;
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
const change = (a, b, list) => {
  let sum = 0;
  for (const k of list) for (let c = 0; c < 3; c += 1) sum += Math.abs(a[k * 4 + c] - b[k * 4 + c]);
  return sum / (list.length * 3);
};
const spread = (bytes, list) => {
  const sectors = [0, 1, 2, 3].map((s) => list.filter((_, i) => Math.floor((i / list.length) * 4) === s));
  const means = sectors.map((part) => color(bytes, part));
  let most = 0;
  for (const a of means) for (const b of means) most = Math.max(most, apart(a, b));
  return most;
};
const show = (c) => `(${c.map((v) => v.toFixed(0)).join(",")})`;

const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) {
  const shots = Object.fromEntries(NAMES.map((name) => [name, readFileSync(`${args[i]}/${name}.raw`)]));
  pictures.push({ label: args[i + 1], ...shots });
}
for (const p of pictures) {
  const seen = [];
  for (const [n, { inside, ring }] of regions.entries()) {
    const ball = change(p.base, p.empty, inside);
    if (ball < 20) problems.push(`${p.label}: ボール ${n} が描かれていない (空の絵との差 ${ball.toFixed(1)})`);
    for (const name of ["aura", "motion", "later", "centi"]) {
      const moved = change(p[name], p.base, inside);
      if (moved > 2) problems.push(`${p.label}: ${name} のボール ${n} の中が殻の無い絵と ${moved.toFixed(1)} 違う (殻がボールの前に出ている)`);
    }
    const before = color(p.base, ring);
    const after = color(p.aura, ring);
    seen.push(`${n} ${show(before)}→${show(after)}`);
    if (n === 0 && (light(after) - light(before) < 20 || after[2] - before[2] < after[0] - before[0] + 10)) problems.push(`${p.label}: 水色の足し算の殻で輪が水色に明るくならない ${show(before)}→${show(after)}`);
    if (n === 1 && light(before) - light(after) < 20) problems.push(`${p.label}: 黒の殻で輪が暗くならない ${show(before)}→${show(after)}`);
    if (n === 2 && after[0] - after[2] < before[0] - before[2] + 30) problems.push(`${p.label}: 炎と赤の 2 重の殻で輪が赤くならない ${show(before)}→${show(after)}`);
    if (n === 3) {
      const hues = spread(p.aura, ring);
      if (light(after) - light(before) < 15 || hues < 40) problems.push(`${p.label}: 虹の殻で輪が明るく色とりどりにならない ${show(before)}→${show(after)}、場所ごとの色の差 ${hues.toFixed(0)}`);
    }
    const moving = change(p.later, p.motion, ring);
    if (moving < 3) problems.push(`${p.label}: 動く模様のボール ${n} の輪が秒で変わらない (差 ${moving.toFixed(1)})`);
    seen.push(`動き ${moving.toFixed(1)}`);
    const unit = Math.max(change(p.centi, p.motion, ring), change(p.centi, p.motion, inside));
    if (unit > 2) problems.push(`${p.label}: cm で作り scale 0.01 で置いたボール ${n} の殻が m のボールの殻と ${unit.toFixed(1)} 違う (模様が scale で m にならない)`);
    seen.push(`cm ${unit.toFixed(1)}`);
  }
  console.log(`${p.label}: 輪の色 ${seen.join("・")}`);
}
const [reference, ...others] = pictures;
for (const p of others) {
  const worst = [];
  for (const name of ["base", "aura", "motion", "later", "centi"]) {
    let ringOff = 0;
    let insideOff = 0;
    for (const { inside, ring } of regions) {
      if (name !== "base") ringOff = Math.max(ringOff, apart(sub(color(p[name], ring), color(p.base, ring)), sub(color(reference[name], ring), color(reference.base, ring))));
      insideOff = Math.max(insideOff, apart(color(p[name], inside), color(reference[name], inside)));
    }
    if (ringOff > 14) problems.push(`${p.label}: ${name} の殻で輪の色が変わる量が ${reference.label} と ${ringOff.toFixed(1)} 違う`);
    if (insideOff > 10) problems.push(`${p.label}: ${name} のボールの中の色が ${reference.label} と ${insideOff.toFixed(1)} 違う`);
    let far = 0;
    for (let k = 0; k < W * H; k += 1) {
      let off = 0;
      for (let c = 0; c < 3; c += 1) off = Math.max(off, Math.abs(p[name][4 * k + c] - reference[name][4 * k + c]));
      if (off > 48) far += 1;
    }
    const share = (far / (W * H)) * 100;
    if (share > 0.5) problems.push(`${p.label}: ${name} で ${reference.label} と大きく違う画素が ${share.toFixed(2)}% ある`);
    worst.push(`${name} 輪 ${ringOff.toFixed(1)}・中 ${insideOff.toFixed(1)} (${share.toFixed(2)}%)`);
  }
  console.log(`${p.label} と ${reference.label}: 殻で輪の色が変わる量の差・ボールの中の色の差 (大きく違う画素) ${worst.join("・")}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`mesh_aura: ${p}`);
  process.exit(1);
}
