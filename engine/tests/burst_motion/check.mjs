// 撮った絵 (640x360 の BGRA の raw。base・same・tuned・empty) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、既定の動きを指定した絵 (same) は指定しない絵 (base) とバイトまで同じ。tuned (重い破片が床で跳ね、炎が上へ流れて
// 足し算で光り、金の粒が床で止まる) は、黒と金の粒の画素 (粒の無い絵 empty より青が暗い所。炎のにじみは暗くしない) が床の上
// (FLOOR 行より下) だけに残り、光る画素が増える。ほかの host の base と tuned は、40 画素の升ごとの色と、粒の画素の行の重心と数が
// 基準 (Mac) と揃う (数は光のにじみの作り方の違いで少しずれる)。
import { readFileSync } from "node:fs";

const W = 640, H = 360, CELL = 40, FLOOR = 200;
const NAMES = ["base", "same", "tuned", "empty"];
const read = (dir) => Object.fromEntries(NAMES.map((name) => [name, readFileSync(`${dir}/${name}.raw`)]));
const largest = (a, b) => {
  let max = 0;
  for (let k = 0; k < W * H; k += 1) for (let c = 0; c < 3; c += 1) max = Math.max(max, Math.abs(a[4 * k + c] - b[4 * k + c]));
  return max;
};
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
  let count = 0, rows = 0, above = 0;
  for (let k = 0; k < W * H; k += 1) {
    if (empty[4 * k] - bytes[4 * k] <= 30) continue;
    const y = Math.floor(k / W);
    count += 1;
    rows += y;
    if (y < FLOOR) above += 1;
  }
  return { count, row: rows / Math.max(count, 1), above: above / Math.max(count, 1) };
};
const bright = (bytes) => {
  let n = 0;
  for (let k = 0; k < W * H; k += 1) if (bytes[4 * k] + bytes[4 * k + 1] + bytes[4 * k + 2] > 690) n += 1;
  return n;
};

const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shots: read(args[i]) });
for (const { label, shots } of pictures) {
  const same = largest(shots.base, shots.same);
  if (same > 0) problems.push(`${label}: 既定の動きを指定した絵が指定しない絵と違う (最大 ${same})`);
  const base = grains(shots.base, shots.empty);
  const tuned = grains(shots.tuned, shots.empty);
  if (!(base.above > 0.3)) problems.push(`${label}: base の粒が宙に無い (${FLOOR} 行より上 ${base.above.toFixed(2)})`);
  if (!(tuned.count > 200 && tuned.above < 0.05)) problems.push(`${label}: tuned の粒が床に落ちて残らない (${tuned.count} 画素、${FLOOR} 行より上 ${tuned.above.toFixed(2)})`);
  const glow = bright(shots.tuned) / Math.max(bright(shots.base), 1);
  if (!(glow > 20)) problems.push(`${label}: 足し算の炎で光る画素が増えない (${glow.toFixed(1)} 倍)`);
  console.log(`${label}: same と base の差 最大 ${same}、${FLOOR} 行より上の粒 base ${base.above.toFixed(2)}・tuned ${tuned.above.toFixed(2)}、光る画素 ${glow.toFixed(1)} 倍`);
}
const [reference, ...others] = pictures;
for (const { label, shots } of others) {
  const notes = [];
  for (const name of ["base", "tuned"]) {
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
    if (!(ratio >= 0.5 && ratio <= 2) || Math.abs(shift) > 4) problems.push(`${label}: ${name} の粒の画素が ${reference.label} と違う (数 ${b.count} と ${a.count}、行の重心 ${b.row.toFixed(1)} と ${a.row.toFixed(1)})`);
    notes.push(`${name} 升の差 最大 ${worst.toFixed(1)}・平均 ${mean.toFixed(2)}、粒の数の比 ${ratio.toFixed(2)}・重心のずれ ${shift.toFixed(1)} 行`);
  }
  console.log(`${label} と ${reference.label}: ${notes.join("、")}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`burst_motion: ${p}`);
  process.exit(1);
}
