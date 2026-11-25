// 撮った絵 (640x360 の BGRA の raw) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、筋の太さ 0 と glow 0 を指定した絵 (same) は指定しない絵 (base) とバイトまで同じ。横へ飛ぶ粒は、筋 (lines) なら
// 光る画素の横の並びが縦の並びの 3 倍より長く、玉 (dots) なら 2 倍より短い。筋の火花 (streak) は玉 (base) と違う絵になり、足し算で
// glow を掛けた筋 (glow) は空の絵より明るい分が 1.5 倍より増える。ほかの host の絵は、40 画素の升ごとの色と、粒の画素の行の重心と数が基準 (Mac) と揃う
// (Web は細い粒の縁の画素が Mac より多く、数は 2.5 倍まで許す)。
import { readFileSync } from "node:fs";

const W = 640, H = 360, CELL = 40;
const NAMES = ["base", "same", "streak", "glow", "dots", "lines", "empty"];
const read = (dir) => Object.fromEntries(NAMES.map((name) => [name, readFileSync(`${dir}/${name}.raw`)]));
const largest = (a, b) => {
  let max = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) max = Math.max(max, Math.abs(a[4 * k + c] - b[4 * k + c]));
  return max;
};
const lit = (bytes, empty, k) => Math.abs(bytes[4 * k] - empty[4 * k]) + Math.abs(bytes[4 * k + 1] - empty[4 * k + 1]) + Math.abs(bytes[4 * k + 2] - empty[4 * k + 2]) > 60;
const cells = (bytes) => {
  const out = [];
  for (let y0 = 0; y0 < H; y0 += CELL) {
    for (let x0 = 0; x0 < W; x0 += CELL) {
      const sum = [0, 0, 0];
      for (let y = y0; y < y0 + CELL; y += 1) for (let x = x0; x < x0 + CELL; x += 1) for (let c = 0; c < 3; c += 1) sum[c] += bytes[(y * W + x) * 4 + c];
      out.push(sum.map((v) => v / (CELL * CELL)));
    }
  }
  return out;
};
const grains = (bytes, empty) => {
  let count = 0, rows = 0;
  for (let k = 0; k < W * H; k += 1) {
    if (!lit(bytes, empty, k)) continue;
    count += 1;
    rows += Math.floor(k / W);
  }
  return { count, row: rows / Math.max(count, 1) };
};
const runs = (bytes, empty) => {
  let across = 0, down = 0;
  for (let y = 0; y < H; y += 1) {
    let n = 0;
    for (let x = 0; x < W; x += 1) {
      n = lit(bytes, empty, y * W + x) ? n + 1 : 0;
      across = Math.max(across, n);
    }
  }
  for (let x = 0; x < W; x += 1) {
    let n = 0;
    for (let y = 0; y < H; y += 1) {
      n = lit(bytes, empty, y * W + x) ? n + 1 : 0;
      down = Math.max(down, n);
    }
  }
  return { across, down };
};
const light = (bytes, empty) => {
  let sum = 0;
  for (let k = 0; k < W * H; k += 1) sum += Math.max(0, bytes[4 * k] + bytes[4 * k + 1] + bytes[4 * k + 2] - empty[4 * k] - empty[4 * k + 1] - empty[4 * k + 2]);
  return sum;
};

const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shots: read(args[i]) });
for (const { label, shots } of pictures) {
  const same = largest(shots.base, shots.same);
  if (same > 0) problems.push(`${label}: 太さ 0 と glow 0 を指定した絵が指定しない絵と違う (最大 ${same})`);
  const changed = largest(shots.base, shots.streak);
  if (!(changed > 60)) problems.push(`${label}: 筋の絵が玉の絵と変わらない (最大 ${changed})`);
  const lines = runs(shots.lines, shots.empty);
  const dots = runs(shots.dots, shots.empty);
  if (!(lines.across >= 3 * lines.down && lines.across >= 10)) problems.push(`${label}: 横へ飛ぶ筋が横に伸びない (横 ${lines.across}・縦 ${lines.down} 画素)`);
  if (!(dots.across < 2 * dots.down && dots.down > 0)) problems.push(`${label}: 横へ飛ぶ玉が丸くない (横 ${dots.across}・縦 ${dots.down} 画素)`);
  const glow = light(shots.glow, shots.empty) / Math.max(light(shots.streak, shots.empty), 1);
  if (!(glow > 1.5)) problems.push(`${label}: glow を掛けても明るくならない (${glow.toFixed(2)} 倍)`);
  console.log(`${label}: same と base の差 最大 ${same}、筋 横 ${lines.across}・縦 ${lines.down}、玉 横 ${dots.across}・縦 ${dots.down}、glow の明るさ ${glow.toFixed(2)} 倍`);
}
const [reference, ...others] = pictures;
for (const { label, shots } of others) {
  const notes = [];
  for (const name of ["base", "streak", "glow", "lines"]) {
    const want = cells(reference.shots[name]);
    const got = cells(shots[name]);
    const offs = want.map((w, i) => Math.max(...w.map((v, c) => Math.abs(v - got[i][c]))));
    const worst = Math.max(...offs);
    const mean = offs.reduce((a, b) => a + b, 0) / offs.length;
    if (worst > 16 || mean > 4) problems.push(`${label}: ${name} の升の色が ${reference.label} と違う (最大 ${worst.toFixed(1)}・平均 ${mean.toFixed(2)})`);
    const a = grains(reference.shots[name], reference.shots.empty);
    const b = grains(shots[name], shots.empty);
    const ratio = b.count / Math.max(a.count, 1);
    const shift = b.row - a.row;
    if (!(ratio >= 0.5 && ratio <= 2.5) || Math.abs(shift) > 4) problems.push(`${label}: ${name} の粒の画素が ${reference.label} と違う (数 ${b.count} と ${a.count}、行の重心 ${b.row.toFixed(1)} と ${a.row.toFixed(1)})`);
    notes.push(`${name} 升の差 最大 ${worst.toFixed(1)}・平均 ${mean.toFixed(2)}、粒の数の比 ${ratio.toFixed(2)}・重心のずれ ${shift.toFixed(1)} 行`);
  }
  console.log(`${label} と ${reference.label}: ${notes.join("、")}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`burst_streak: ${p}`);
  process.exit(1);
}
