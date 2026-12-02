// 解析水面 (water.kizu) の 4 枚 (lagoon・grazing・calm・ripples) を検証する:
// 1. Beer-Lambert 水深吸収: 浅瀬 (右) が深場 (左) より明るく緑〜ターコイズ寄りになる
// 2. 水底コースティクス: 浅瀬の水中に空間的な明暗模様 (集光網目) が出る
// 3. Schlick フレネル反射 + 太陽 GGX 煌めき: 浅い視線角 (grazing) で空の反射と太陽の強いハイライトが出る
// 4. O(1) インタラクティブ波紋: ripples が calm と比べて波紋リング領域のピクセルを大きく変化させる
// 5. Mac (Metal) と Web (Three.js/WebGL) で色・光学表現が揃う
import { readFileSync } from "node:fs";

const W = 640, H = 360;
const read = (dir, name) => readFileSync(`${dir}/${name}.raw`);
const mean = (bytes, [x0, y0, x1, y1]) => {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      for (let c = 0; c < 3; c += 1) sum[c] += bytes[(y * W + x) * 4 + c];
    }
  }
  return sum.map((v) => v / ((x1 - x0) * (y1 - y0)));
};
const luma = (bytes, x, y) => (bytes[(y * W + x) * 4] + bytes[(y * W + x) * 4 + 1] + bytes[(y * W + x) * 4 + 2]) / 3;
const brightness = (c) => (c[0] + c[1] + c[2]) / 3;
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
const textureVariance = (bytes, [x0, y0, x1, y1]) => {
  let diff = 0;
  let count = 0;
  for (let y = y0; y < y1 - 1; y += 1) {
    for (let x = x0; x < x1 - 1; x += 1) {
      const c = luma(bytes, x, y);
      diff += Math.abs(luma(bytes, x + 1, y) - c) + Math.abs(luma(bytes, x, y + 1) - c);
      count += 1;
    }
  }
  return diff / Math.max(count, 1);
};
const maxLuma = (bytes, [x0, y0, x1, y1]) => {
  let hi = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) hi = Math.max(hi, luma(bytes, x, y));
  return hi;
};
const diffMean = (a, b, [x0, y0, x1, y1]) => {
  let sum = 0;
  let peak = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const k = (y * W + x) * 4;
      const d = (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2])) / 3;
      sum += d;
      peak = Math.max(peak, d);
      count += 1;
    }
  }
  return { mean: sum / Math.max(count, 1), peak };
};

const SHALLOW = [120, 215, 240, 315];
const DEEP = [430, 215, 590, 315];
const GRAZING_WATER = [180, 185, 460, 330];
const GLINT_BAND = [240, 175, 430, 310];
const RIPPLE_ZONE = [190, 150, 450, 310];

const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) {
  const dir = args[i];
  pictures.push({
    label: args[i + 1],
    lagoon: read(dir, "lagoon"),
    grazing: read(dir, "grazing"),
    calm: read(dir, "calm"),
    ripples: read(dir, "ripples"),
  });
}

for (const { label, lagoon, grazing, calm, ripples } of pictures) {
  const deepCol = mean(lagoon, DEEP);
  const shallowCol = mean(lagoon, SHALLOW);
  const depthLift = brightness(shallowCol) - brightness(deepCol);
  const shallowVar = textureVariance(lagoon, SHALLOW);
  const grazingCol = mean(grazing, GRAZING_WATER);
  const glintPeak = maxLuma(grazing, GLINT_BAND);
  const ripDiff = diffMean(calm, ripples, RIPPLE_ZONE);
  console.log(
    `${label}: 深場=${deepCol.map((v) => v.toFixed(0)).join(",")} 浅瀬=${shallowCol.map((v) => v.toFixed(0)).join(",")} (明度差 ${depthLift.toFixed(1)}, 浅瀬模様 ${shallowVar.toFixed(2)}), grazing 輝度=${brightness(grazingCol).toFixed(1)} 煌めき最大=${glintPeak.toFixed(0)}, 波紋変化 avg=${ripDiff.mean.toFixed(2)} peak=${ripDiff.peak.toFixed(0)}`,
  );
  if (depthLift < 15) problems.push(`${label}: Beer-Lambert 水深吸収による浅瀬〜深場の明度差が弱い (${depthLift.toFixed(1)})`);
  if (shallowVar < 1.2) problems.push(`${label}: 浅瀬の水底コースティクス・屈折模様が弱い (${shallowVar.toFixed(2)})`);
  if (glintPeak < 210) problems.push(`${label}: grazing の太陽 GGX 煌めき・反射ハイライトが弱い (max=${glintPeak.toFixed(0)})`);
  if (ripDiff.peak < 25 || ripDiff.mean < 1.2) problems.push(`${label}: インタラクティブ波紋の見た目の変化が弱い (mean=${ripDiff.mean.toFixed(2)}, peak=${ripDiff.peak.toFixed(0)})`);
}

const [reference, ...others] = pictures;
for (const { label, lagoon, grazing, calm, ripples } of others) {
  const checks = [
    ["lagoon-deep", mean(lagoon, DEEP), mean(reference.lagoon, DEEP), 24],
    ["lagoon-shallow", mean(lagoon, SHALLOW), mean(reference.lagoon, SHALLOW), 28],
    ["grazing", mean(grazing, GRAZING_WATER), mean(reference.grazing, GRAZING_WATER), 26],
    ["calm", mean(calm, RIPPLE_ZONE), mean(reference.calm, RIPPLE_ZONE), 24],
    ["ripples", mean(ripples, RIPPLE_ZONE), mean(reference.ripples, RIPPLE_ZONE), 24],
  ];
  const report = [];
  for (const [name, got, want, tol] of checks) {
    const off = apart(got, want);
    report.push(`${name} ${off.toFixed(1)}`);
    if (off > tol) problems.push(`${label}: ${name} の色が ${reference.label} と ${off.toFixed(1)} 違う (上限 ${tol})`);
  }
  console.log(`${label} と ${reference.label}: 色の差 ${report.join("・")}`);
}

if (problems.length > 0) {
  for (const p of problems) console.error(`water_look: ${p}`);
  process.exit(1);
}
