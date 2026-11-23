// 撮った絵 (640x360 の BGRA の raw。shapes) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、4 つの形 (回転体のドーム・面取りした押し出しの板・先細りの角丸箱・管) が地面と違う色で描かれ、
// ドームと角丸箱の面の中で隣の画素との明るさの段が小さい (面が角ばって見えない)。ほかの host は、形ごとの色と、
// 絵全体で大きく違う画素の割合が基準 (Mac) と揃う (金属の管は映り込みの分だけ幅を広く見る)。
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const REGIONS = {
  dome: [100, 160, 160, 200],
  plate: [215, 178, 300, 200],
  box: [362, 150, 408, 205],
  tube: [478, 150, 492, 200],
  ground: [0, 260, 640, 350],
};
const SMOOTH = { dome: [95, 175, 165, 176], box: [360, 180, 410, 181] };
const read = (dir) => readFileSync(`${dir}/shapes.raw`);
const mean = (bytes, [x0, y0, x1, y1]) => {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) for (let c = 0; c < 3; c += 1) sum[c] += bytes[(y * W + x) * 4 + c];
  return sum.map((v) => v / ((x1 - x0) * (y1 - y0)));
};
const light = (bytes, x, y) => (bytes[(y * W + x) * 4] + bytes[(y * W + x) * 4 + 1] + bytes[(y * W + x) * 4 + 2]) / 3;
const step = (bytes, [x0, y0, x1, y1]) => {
  let max = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1 - 1; x += 1) max = Math.max(max, Math.abs(light(bytes, x + 1, y) - light(bytes, x, y)));
  return max;
};
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], shot: read(args[i]) });
for (const { label, shot } of pictures) {
  const ground = mean(shot, REGIONS.ground);
  const seen = [];
  for (const name of ["dome", "plate", "box", "tube"]) {
    const off = apart(mean(shot, REGIONS[name]), ground);
    seen.push(`${name} ${off.toFixed(0)}`);
    if (off < 25) problems.push(`${label}: ${name} が描かれていない (地面との色の差 ${off.toFixed(1)})`);
  }
  const steps = [];
  for (const [name, region] of Object.entries(SMOOTH)) {
    const jump = step(shot, region);
    steps.push(`${name} ${jump.toFixed(1)}`);
    if (jump > 12) problems.push(`${label}: ${name} の面に明るさの段がある (${jump.toFixed(1)})`);
  }
  console.log(`${label}: 地面との色の差 ${seen.join("・")}、面の中の段 ${steps.join("・")}`);
}
const [reference, ...others] = pictures;
for (const { label, shot } of others) {
  const worst = [];
  for (const name of Object.keys(REGIONS)) {
    const off = apart(mean(shot, REGIONS[name]), mean(reference.shot, REGIONS[name]));
    worst.push(`${name} ${off.toFixed(1)}`);
    if (off > (name === "tube" ? 14 : 8)) problems.push(`${label}: ${name} の色が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
  let far = 0;
  for (let k = 0; k < W * H; k += 1) {
    let off = 0;
    for (let c = 0; c < 3; c += 1) off = Math.max(off, Math.abs(shot[4 * k + c] - reference.shot[4 * k + c]));
    if (off > 48) far += 1;
  }
  const share = (far / (W * H)) * 100;
  if (share > 0.5) problems.push(`${label}: ${reference.label} と大きく違う画素が ${share.toFixed(2)}% ある`);
  console.log(`${label} と ${reference.label}: 色の差 ${worst.join("・")}、大きく違う画素 ${share.toFixed(2)}%`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`mesh_look: ${p}`);
  process.exit(1);
}
