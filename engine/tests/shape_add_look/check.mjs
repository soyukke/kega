// 撮った絵 (640x360 の BGRA の raw。Look ごと (glow・adjust・plain) に地面だけと足し算の輪 3 つ) を確かめる:
// node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも輪は地面を明るくし、暗くしない (plain は光の強さの和をトーンマップするので、上限に着いた色が ACES の色の混ぜで
// 少し下がる所だけ 3 まで許す)。ほかの host は、輪ごとの所の色と明るくなる画素の数が基準 (Mac) と揃う。
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const LOOKS = ["glow", "adjust", "plain"];
const read = (dir) => Object.fromEntries(LOOKS.flatMap((look) => ["ground", "rings"].map((kind) => [`${kind}_${look}`, readFileSync(`${dir}/${kind}_${look}.raw`)])));
const lift = (a, b, k) => b[4 * k] + b[4 * k + 1] + b[4 * k + 2] - a[4 * k] - a[4 * k + 1] - a[4 * k + 2];
const third = (k) => Math.min(Math.floor((k % W) / (W / 3)), 2);
const masks = (a, b) => {
  const out = [0, 1, 2].map(() => new Uint8Array(W * H));
  for (let k = 0; k < W * H; k += 1) if (lift(a, b, k) > 6) out[third(k)][k] = 1;
  return out;
};
const count = (mask) => mask.reduce((s, v) => s + v, 0);
const mean = (bytes, mask) => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let k = 0; k < W * H; k += 1) {
    if (!mask[k]) continue;
    for (let c = 0; c < 3; c += 1) sum[c] += bytes[4 * k + 2 - c];
    n += 1;
  }
  return sum.map((v) => v / Math.max(n, 1));
};
const darkest = (a, b) => {
  let min = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) min = Math.min(min, b[4 * k + c] - a[4 * k + c]);
  return min;
};
const rgb = (v) => `(${v.map((x) => x.toFixed(0)).join(", ")})`;
const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shots: read(args[i]) });
for (const { label, shots } of pictures) {
  for (const look of LOOKS) {
    const ground = shots[`ground_${look}`];
    const rings = shots[`rings_${look}`];
    const parts = masks(ground, rings);
    const sizes = parts.map(count);
    if (sizes.some((n) => n < 500)) problems.push(`${label} ${look}: 足し算の輪が地面を明るくしない (${sizes.join("・")} 画素)`);
    const dark = darkest(ground, rings);
    if (dark < (look === "plain" ? -3 : -2)) problems.push(`${label} ${look}: 足し算の輪が地面を暗くした (${dark})`);
    console.log(`${label} ${look}: 地面 ${rgb(mean(ground, parts[1]))}、輪 ${parts.map((m) => rgb(mean(rings, m))).join("・")} (${sizes.join("・")} 画素)`);
  }
}
const [reference, ...others] = pictures;
for (const { label, shots } of others) {
  for (const look of LOOKS) {
    const want = masks(reference.shots[`ground_${look}`], reference.shots[`rings_${look}`]);
    const got = masks(shots[`ground_${look}`], shots[`rings_${look}`]);
    const offs = [];
    for (let r = 0; r < 3; r += 1) {
      const a = mean(reference.shots[`rings_${look}`], want[r]);
      const b = mean(shots[`rings_${look}`], want[r]);
      const off = Math.max(...b.map((v, c) => Math.abs(v - a[c])));
      offs.push(off.toFixed(1));
      if (off > 3) problems.push(`${label} ${look}: 輪 ${r + 1} の所の色が ${reference.label} と ${off.toFixed(1)} 違う (${rgb(b)} と ${rgb(a)})`);
      const n = count(got[r]);
      const m = count(want[r]);
      if (Math.abs(n - m) > 0.15 * m) problems.push(`${label} ${look}: 輪 ${r + 1} が明るくする画素の数が ${reference.label} と違う (${n} と ${m})`);
    }
    console.log(`${label} と ${reference.label} (${look}): 輪の所の色の差 ${offs.join("・")}`);
  }
}
if (problems.length > 0) {
  for (const p of problems) console.error(`shape_add_look: ${p}`);
  process.exit(1);
}
