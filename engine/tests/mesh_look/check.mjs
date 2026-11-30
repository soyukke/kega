// 撮った絵 (640x360 の BGRA の raw。shapes) を確かめる: node check.mjs <基準の dir> <名前> [<比べる dir> <名前>]...
// どの host でも、4 つの形 (回転体のドーム・面取りした押し出しの板・先細りの角丸箱・管) が地面と違う色で描かれ、
// ドームと角丸箱の面の中で隣の画素との明るさの段が小さい (面が角ばって見えない)。ほかの host は、形ごとの色と、
// 絵全体で大きく違う画素の割合が基準 (Mac) と揃う (金属の管は映り込みの分だけ幅を広く見る)。
// 2 枚目 (factors) は同じドームを 4 つ: 頂点の色の係数を半分だけ下げた物 (その半分が暗い)、粗さの係数を半分だけ下げた金属 (半分ずつ違う絵)、
// 地の色を黒にして光らせた物 (光る色の青)、地が白のまま同じ色で光らせた物 (白っぽい)。どれもほかの host で基準と同じ色。
// 3 枚目 (detail) は同じドームを 4 つ: 粒・一方向の筋 (金属)・まばらな傷の細部を付けた物と、付けない物。細部を付けた面は隣の画素との
// 明るさの差が付けない面より大きく、筋は横の差が縦より大きい。ほかの host は、細かい明るさの模様が基準と同じ所に出る (相関)。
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
const FACTORS = {
  dark: [90, 165, 108, 195],
  bright: [125, 165, 160, 195],
  smooth: [222, 165, 240, 195],
  rough: [262, 165, 290, 195],
  lamp: [362, 165, 408, 195],
  pale: [488, 165, 535, 195],
};
const DETAIL = {
  grain: [103, 150, 153, 190],
  streak: [232, 150, 282, 190],
  scratch: [358, 150, 408, 190],
  plain: [485, 150, 535, 190],
};
const read = (dir, name = "shapes") => readFileSync(`${dir}/${name}.raw`);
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
for (let i = 0; i < args.length; i += 2) {
  const dir = args[i];
  pictures.push({
    label: args[i + 1],
    shot: read(dir),
    factors: read(dir, "factors"),
    detail: read(dir, "detail"),
    before: read(dir, "before"),
    pbr: read(dir, "pbr"),
    emissionOff: read(dir, "emission-off"),
  });
}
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
const brightness = (c) => (c[0] + c[1] + c[2]) / 3;
for (const { label, factors } of pictures) {
  const at = Object.fromEntries(Object.entries(FACTORS).map(([name, region]) => [name, mean(factors, region)]));
  const dim = brightness(at.dark) / brightness(at.bright);
  if (dim > 0.75) problems.push(`${label}: 色の係数を下げた半分が暗くない (明るさの比 ${dim.toFixed(2)})`);
  const sheen = apart(at.smooth, at.rough);
  if (sheen < 15) problems.push(`${label}: 粗さの係数を下げた半分が残りと同じ絵 (色の差 ${sheen.toFixed(1)})`);
  const lamp = at.lamp[0] - at.lamp[2];
  const pale = at.pale[0] - at.pale[2];
  if (lamp < 80) problems.push(`${label}: 地の色を黒にして光らせた形が光る色になっていない (青 - 赤 ${lamp.toFixed(1)})`);
  if (pale > 40) problems.push(`${label}: 地が白のまま光らせた形が白っぽくない (青 - 赤 ${pale.toFixed(1)})`);
  console.log(`${label}: 色の係数の明るさの比 ${dim.toFixed(2)}、粗さの係数の色の差 ${sheen.toFixed(1)}、光る形の青 - 赤 黒い地 ${lamp.toFixed(0)}・白い地 ${pale.toFixed(0)}`);
}
const rough = (bytes, [x0, y0, x1, y1]) => {
  let across = 0, down = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    across += Math.abs(light(bytes, x + 1, y) - light(bytes, x, y));
    down += Math.abs(light(bytes, x, y + 1) - light(bytes, x, y));
  }
  const count = (x1 - x0) * (y1 - y0);
  return [across / count, down / count];
};
const fine = (bytes, [x0, y0, x1, y1]) => {
  const out = [];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) out.push(light(bytes, x, y) - (light(bytes, x - 3, y) + light(bytes, x + 3, y) + light(bytes, x, y - 3) + light(bytes, x, y + 3)) / 4);
  return out;
};
const alike = (a, b) => {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i += 1) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return ab / Math.sqrt(aa * bb);
};
for (const { label, detail } of pictures) {
  const at = Object.fromEntries(Object.entries(DETAIL).map(([name, region]) => [name, rough(detail, region)]));
  const plain = at.plain[0] + at.plain[1];
  for (const [name, least] of [["grain", 3], ["streak", 2], ["scratch", 1.5]]) {
    const ratio = (at[name][0] + at[name][1]) / plain;
    if (ratio < least) problems.push(`${label}: detail の ${name} の面が細部の無い面と同じ滑らかさ (明るさの差の比 ${ratio.toFixed(2)})`);
  }
  const lined = at.streak[0] / at.streak[1];
  if (lined < 1.2) problems.push(`${label}: 筋の細部が一方向に伸びていない (横と縦の明るさの差の比 ${lined.toFixed(2)})`);
  console.log(`${label}: 細部の明るさの差 (細部の無い面との比) ${["grain", "streak", "scratch"].map((name) => `${name} ${((at[name][0] + at[name][1]) / plain).toFixed(1)}`).join("・")}、筋の横と縦の比 ${lined.toFixed(2)}`);
}
const [reference, ...others] = pictures;
for (const { label, detail } of others) {
  const seen = [];
  for (const [name, least] of [["grain", 0.85], ["streak", 0.85], ["scratch", 0.8]]) {
    const same = alike(fine(detail, DETAIL[name]), fine(reference.detail, DETAIL[name]));
    seen.push(`${name} ${same.toFixed(2)}`);
    if (same < least) problems.push(`${label}: detail の ${name} の模様が ${reference.label} と違う所に出る (相関 ${same.toFixed(2)})`);
    const off = apart(mean(detail, DETAIL[name]), mean(reference.detail, DETAIL[name]));
    if (off > 14) problems.push(`${label}: detail の ${name} の色が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
  console.log(`${label} と ${reference.label} (detail): 模様の相関 ${seen.join("・")}`);
}
for (const { label, factors } of others) {
  const worst = [];
  for (const name of Object.keys(FACTORS)) {
    const off = apart(mean(factors, FACTORS[name]), mean(reference.factors, FACTORS[name]));
    worst.push(`${name} ${off.toFixed(1)}`);
    if (off > (name === "smooth" || name === "rough" || name === "lamp" ? 14 : 8)) problems.push(`${label}: factors の ${name} の色が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
  console.log(`${label} と ${reference.label} (factors): 色の差 ${worst.join("・")}`);
}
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
const brassKey = [176, 154, 205, 182];
const brassShade = [107, 194, 137, 214];
const ceramicFace = [345, 151, 414, 250];
const eye = [432, 186, 461, 211];
const nearEye = [485, 188, 502, 211];
const spread = (shot) => brightness(mean(shot, brassKey)) - brightness(mean(shot, brassShade));
for (const { label, before, pbr, emissionOff } of pictures) {
  const reflection = spread(pbr) - spread(before);
  const panel = rough(pbr, ceramicFace).reduce((a, b) => a + b);
  const smoothPanel = rough(before, ceramicFace).reduce((a, b) => a + b);
  const grooves = panel / Math.max(smoothPanel, 0.1);
  const [blue, , red] = mean(pbr, eye);
  const halo = mean(pbr, nearEye)[0] - mean(emissionOff, nearEye)[0];
  console.log(`${label}: PBR 反射差 ${reflection.toFixed(1)}、溝の明るさの差の比 ${grooves.toFixed(2)}、発光の青 - 赤 ${(blue - red).toFixed(1)}、周囲の青の増分 ${halo.toFixed(1)}`);
  if (reflection < 9) problems.push(`${label}: 真鍮にスタジオ反射の明暗が出ない`);
  if (grooves < 1.8) problems.push(`${label}: セラミックの溝が見えない`);
  if (blue - red < 15) problems.push(`${label}: レンズが青く光らない`);
  if (halo < 3) problems.push(`${label}: 発光した青が周囲ににじまない`);
  for (const region of [brassKey, brassShade, ceramicFace, eye, nearEye]) {
    const off = apart(mean(pbr, region), mean(reference.pbr, region));
    if (off > 18) problems.push(`${label}: PBR の領域 ${region.join(",")} が ${reference.label} と ${off.toFixed(1)} 違う`);
  }
}
if (problems.length > 0) {
  for (const p of problems) console.error(`mesh_look: ${p}`);
  process.exit(1);
}
