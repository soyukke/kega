// 撮った絵 (640x360 の BGRA の raw。base・same・tuned) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、既定の値を指定した絵 (same) は指定しない絵 (base) とバイトまで同じで、地面を粗く照り返しを弱くした絵 (tuned) は
// 面すれすれに見る遠くの地面と黒い箱が暗くなる。ほかの host の tuned は、地面と黒い箱の色が基準 (Mac) と揃い、
// 指定で変わる向きと量 (base から tuned) が基準と揃う。
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const NAMES = ["base", "same", "tuned"];
const REGIONS = {
  far: [0, 180, 640, 200],
  near: [0, 300, 640, 360],
  black: [290, 168, 350, 192],
  glass: [205, 158, 262, 200],
};
const ALIKE = ["far", "near", "black"];
const read = (dir) => Object.fromEntries(NAMES.map((name) => [name, readFileSync(`${dir}/${name}.raw`)]));
const mean = (bytes, [x0, y0, x1, y1]) => {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) for (let c = 0; c < 3; c += 1) sum[c] += bytes[(y * W + x) * 4 + c];
  return sum.map((v) => v / ((x1 - x0) * (y1 - y0)));
};
const largest = (a, b) => {
  let max = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) max = Math.max(max, Math.abs(a[4 * k + c] - b[4 * k + c]));
  return max;
};
const change = (shots, region) => {
  const before = mean(shots.base, REGIONS[region]);
  return mean(shots.tuned, REGIONS[region]).map((v, c) => v - before[c]);
};
const gray = (values) => (values.reduce((a, b) => a + b, 0) / 3).toFixed(1);
const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shots: read(args[i]) });
for (const { label, shots } of pictures) {
  const same = largest(shots.base, shots.same);
  if (same > 0) problems.push(`${label}: 既定の値を指定した絵が指定しない絵と違う (最大 ${same})`);
  const far = -gray(change(shots, "far"));
  const black = -gray(change(shots, "black"));
  if (far < 8) problems.push(`${label}: 粗く照り返しを弱くした遠くの地面が暗くならない (${far})`);
  if (black < 15) problems.push(`${label}: 照り返しを消した黒い箱が暗くならない (${black})`);
  console.log(`${label}: same と base の差 最大 ${same}、tuned で遠くの地面 -${far}・黒い箱 -${black}`);
}
const [reference, ...others] = pictures;
for (const { label, shots } of others) {
  const worst = [];
  for (const region of ALIKE) {
    const want = mean(reference.shots.tuned, REGIONS[region]);
    const got = mean(shots.tuned, REGIONS[region]);
    const off = Math.max(...got.map((v, c) => Math.abs(v - want[c])));
    worst.push(`${region} ${off.toFixed(1)}`);
    if (off > 3) problems.push(`${label}: tuned の ${region} の色が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
  const ratios = [];
  for (const region of Object.keys(REGIONS)) {
    const want = change(reference.shots, region);
    const got = change(shots, region);
    for (let c = 0; c < 3; c += 1) {
      if (Math.abs(want[c]) < 3) continue;
      const ratio = got[c] / want[c];
      ratios.push(ratio);
      if (!(ratio >= 0.5 && ratio <= 2)) problems.push(`${label}: ${region} の変わり方が ${reference.label} と違う (${got[c].toFixed(1)} と ${want[c].toFixed(1)})`);
    }
  }
  console.log(`${label} と ${reference.label}: tuned の色の差 ${worst.join("・")}、変わる量の比 ${Math.min(...ratios).toFixed(2)}..${Math.max(...ratios).toFixed(2)}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`shape_surface: ${p}`);
  process.exit(1);
}
