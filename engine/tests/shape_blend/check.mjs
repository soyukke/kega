// 撮った絵 (640x360 の BGRA の raw。ground・one・two・plain・normal) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、blend_normal を指定した絵 (normal) は指定しない絵 (plain) とバイトまで同じ。足し算の玉 (one) は地面 (ground) を
// どこも暗くせず明るくし、地面に沈んだ所は地面に隠れて曲線で切れる (玉の下の縁が真ん中ほど低い)。後ろの 2 つ目の足し算の玉 (two) は
// 前の玉に隠れずに重なりをさらに明るくし、足し算の玉は普通に重ねた玉 (plain) より明るい。ほかの host は、玉の所の色と
// 明るくなる画素の数が基準 (Mac) と揃う。
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const NAMES = ["ground", "one", "two", "plain", "normal"];
const read = (dir) => Object.fromEntries(NAMES.map((name) => [name, readFileSync(`${dir}/${name}.raw`)]));
const lift = (a, b, k) => b[4 * k] + b[4 * k + 1] + b[4 * k + 2] - a[4 * k] - a[4 * k + 1] - a[4 * k + 2];
const maskOf = (a, b) => {
  const mask = new Uint8Array(W * H);
  for (let k = 0; k < W * H; k += 1) mask[k] = lift(a, b, k) > 6 ? 1 : 0;
  return mask;
};
const count = (mask) => mask.reduce((s, v) => s + v, 0);
const mean = (bytes, mask) => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let k = 0; k < W * H; k += 1) {
    if (!mask[k]) continue;
    for (let c = 0; c < 3; c += 1) sum[c] += bytes[4 * k + c];
    n += 1;
  }
  return sum.map((v) => v / Math.max(n, 1));
};
const largest = (a, b) => {
  let max = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) max = Math.max(max, Math.abs(a[4 * k + c] - b[4 * k + c]));
  return max;
};
const darkest = (a, b) => {
  let min = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) min = Math.min(min, b[4 * k + c] - a[4 * k + c]);
  return min;
};
const bottoms = (mask) => {
  const low = new Array(W).fill(-1);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (mask[y * W + x]) low[x] = y;
  const xs = low.map((y, x) => (y >= 0 ? x : -1)).filter((x) => x >= 0);
  return { low, left: Math.min(...xs), right: Math.max(...xs) };
};
const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shots: read(args[i]) });
for (const { label, shots } of pictures) {
  const same = largest(shots.plain, shots.normal);
  if (same > 0) problems.push(`${label}: blend_normal を指定した絵が指定しない絵と違う (最大 ${same})`);
  const ball = maskOf(shots.ground, shots.one);
  const size = count(ball);
  if (size < 1000) problems.push(`${label}: 足し算の玉が地面を明るくしない (${size} 画素)`);
  const dark = darkest(shots.ground, shots.one);
  if (dark < -2) problems.push(`${label}: 足し算の玉が地面を暗くした (${dark})`);
  const { low, left, right } = bottoms(ball);
  const middle = Math.round((left + right) / 2);
  const side = Math.round(middle - 0.8 * (middle - left));
  const curve = low[middle] - low[side];
  if (!(curve >= 3)) problems.push(`${label}: 地面で切れた玉の下の縁が曲線にならない (真ん中と端の差 ${curve})`);
  const behind = maskOf(shots.one, shots.two);
  const both = ball.map((v, k) => v & behind[k]);
  const overlap = count(both);
  const brighter = (mean(shots.two, both).reduce((a, b) => a + b, 0) - mean(shots.one, both).reduce((a, b) => a + b, 0)) / 3;
  if (overlap < 50 || brighter < 4) problems.push(`${label}: 後ろの足し算の玉が重なりを明るくしない (${overlap} 画素、+${brighter.toFixed(1)})`);
  const added = mean(shots.one, ball).reduce((a, b) => a + b, 0) / 3;
  const blended = mean(shots.plain, ball).reduce((a, b) => a + b, 0) / 3;
  if (added - blended < 8) problems.push(`${label}: 足し算の玉が普通に重ねた玉より明るくない (${added.toFixed(1)} と ${blended.toFixed(1)})`);
  console.log(`${label}: normal と plain の差 最大 ${same}、玉 ${size} 画素 (暗くなる量 ${dark})、下の縁の曲がり ${curve}、重なり ${overlap} 画素 +${brighter.toFixed(1)}、足し算 ${added.toFixed(1)}・普通 ${blended.toFixed(1)}`);
}
const [reference, ...others] = pictures;
const area = maskOf(reference.shots.ground, reference.shots.one);
const behindArea = maskOf(reference.shots.ground, reference.shots.two);
for (const { label, shots } of others) {
  const worst = [];
  for (const [name, mask] of [["one", area], ["two", behindArea], ["plain", area]]) {
    const want = mean(reference.shots[name], mask);
    const got = mean(shots[name], mask);
    const off = Math.max(...got.map((v, c) => Math.abs(v - want[c])));
    worst.push(`${name} ${off.toFixed(1)}`);
    if (off > 3) problems.push(`${label}: ${name} の玉の所の色が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
  const want = count(area);
  const got = count(maskOf(shots.ground, shots.one));
  if (Math.abs(got - want) > 0.15 * want) problems.push(`${label}: 足し算の玉が明るくする画素の数が ${reference.label} と違う (${got} と ${want})`);
  console.log(`${label} と ${reference.label}: 玉の所の色の差 ${worst.join("・")}、明るくなる画素 ${got} と ${want}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`shape_blend: ${p}`);
  process.exit(1);
}
