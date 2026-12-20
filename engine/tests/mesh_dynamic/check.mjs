import { existsSync, readFileSync } from "node:fs";

const W = 640, H = 360;
const FRAME_BYTES = W * H * 4;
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
const diffRatio = (a, b, threshold = 18) => {
  let changed = 0;
  for (let k = 0; k < W * H; k += 1) {
    const d = Math.max(
      Math.abs(a[k * 4] - b[k * 4]),
      Math.abs(a[k * 4 + 1] - b[k * 4 + 1]),
      Math.abs(a[k * 4 + 2] - b[k * 4 + 2]),
    );
    if (d > threshold) changed += 1;
  }
  return changed / (W * H);
};
const lumaSpread = (bytes, [x0, y0, x1, y1]) => {
  let lo = 255, hi = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const l = (bytes[(y * W + x) * 4] + bytes[(y * W + x) * 4 + 1] + bytes[(y * W + x) * 4 + 2]) / 3;
      if (l < lo) lo = l;
      if (l > hi) hi = l;
    }
  }
  return hi - lo;
};
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));

const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) {
  const dir = args[i];
  pictures.push({
    dir,
    label: args[i + 1],
    flat: read(dir, "flat"),
    wave: read(dir, "wave"),
    shifted: read(dir, "shifted"),
    glb: read(dir, "glb"),
  });
}

const problems = [];
for (const pic of pictures) {
  const waveChange = diffRatio(pic.flat, pic.wave, 15);
  const shiftChange = diffRatio(pic.flat, pic.shifted, 15);
  const flatCenter = mean(pic.flat, [240, 145, 420, 225]);
  const upperBandFlat = mean(pic.flat, [260, 55, 420, 115]);
  const upperBandShift = mean(pic.shifted, [260, 55, 420, 115]);
  const waveShade = lumaSpread(pic.wave, [240, 145, 420, 225]);
  const flatShade = lumaSpread(pic.flat, [240, 145, 420, 225]);
  const glbLeft = mean(pic.glb, [185, 215, 285, 255]);
  const glbRight = mean(pic.glb, [360, 215, 455, 255]);
  const glbBg = mean(pic.glb, [20, 215, 80, 255]);
  console.log(
    `${pic.label}: flat-red=${(flatCenter[2] - flatCenter[0]).toFixed(1)} wave-change=${(waveChange * 100).toFixed(1)}% shift-change=${(shiftChange * 100).toFixed(1)}% wave-spread=${waveShade.toFixed(1)} (flat ${flatShade.toFixed(1)}) upper-blue=${(upperBandShift[0] - upperBandShift[2]).toFixed(1)} glb-L=${apart(glbLeft, glbBg).toFixed(1)} glb-R=${apart(glbRight, glbBg).toFixed(1)}`,
  );
  if (flatCenter[2] - flatCenter[0] < 35) problems.push(`${pic.label}: 旗が描かれていない`);
  if (waveChange < 0.02) problems.push(`${pic.label}: 波打ち更新で絵が変わっていない (${(waveChange * 100).toFixed(1)}%)`);
  if (shiftChange < 0.08) problems.push(`${pic.label}: 視錐台外からの移動更新で絵が変わっていない (${(shiftChange * 100).toFixed(1)}%)`);
  if (apart(upperBandFlat, upperBandShift) < 35 || upperBandShift[0] - upperBandShift[2] < 35) {
    problems.push(`${pic.label}: 視錐台外から中央上部へ動かした青い旗が描かれていない`);
  }
  if (waveShade < flatShade + 12) problems.push(`${pic.label}: 法線更新による陰影の差が小さい (${waveShade.toFixed(1)} vs ${flatShade.toFixed(1)})`);
  if (apart(glbLeft, glbBg) < 25) problems.push(`${pic.label}: 複数部品 GLB の左部品が描かれていない`);
  if (apart(glbRight, glbBg) < 20) problems.push(`${pic.label}: 複数部品 GLB の右半透明部品が描かれていない`);
  const ringPath = `${pic.dir}/ring.bgra`;
  if (existsSync(ringPath)) {
    const ring = readFileSync(ringPath);
    if (ring.length !== FRAME_BYTES * 6) {
      problems.push(`${pic.label}: ring.bgra の長さが不正 (${ring.length} != ${FRAME_BYTES * 6})`);
    } else {
      const f0 = ring.subarray(0, FRAME_BYTES);
      const f1 = ring.subarray(FRAME_BYTES, FRAME_BYTES * 2);
      const f2 = ring.subarray(FRAME_BYTES * 2, FRAME_BYTES * 3);
      const f3 = ring.subarray(FRAME_BYTES * 3, FRAME_BYTES * 4);
      const f4 = ring.subarray(FRAME_BYTES * 4, FRAME_BYTES * 5);
      const f5 = ring.subarray(FRAME_BYTES * 5, FRAME_BYTES * 6);
      const d4 = diffRatio(f4, pic.wave, 4);
      const d5 = diffRatio(f5, pic.flat, 4);
      const wrap0 = diffRatio(f0, f4, 15);
      const wrap1 = diffRatio(f1, f5, 15);
      const seq12 = diffRatio(f1, f2, 15);
      const seq23 = diffRatio(f2, f3, 15);
      console.log(`${pic.label}: async ring reuse f4-vs-wave=${(d4 * 100).toFixed(3)}% f5-vs-flat=${(d5 * 100).toFixed(3)}% wrap0=${(wrap0 * 100).toFixed(1)}% wrap1=${(wrap1 * 100).toFixed(1)}%`);
      if (d4 > 0.001 || d5 > 0.001 || wrap0 < 0.02 || wrap1 < 0.03 || seq12 < 0.02 || seq23 < 0.02) {
        problems.push(`${pic.label}: リング再利用フレームが一致しない (f4=${(d4 * 100).toFixed(3)}%, f5=${(d5 * 100).toFixed(3)}%, wrap0=${(wrap0 * 100).toFixed(1)}%, wrap1=${(wrap1 * 100).toFixed(1)}%)`);
      }
    }
  }
}

if (pictures.length > 1) {
  const ref = pictures[0];
  for (const other of pictures.slice(1)) {
    for (const key of ["flat", "wave", "shifted", "glb"]) {
      const ratio = diffRatio(ref[key], other[key], 32);
      console.log(`compare ${ref.label} vs ${other.label} (${key}): diff=${(ratio * 100).toFixed(2)}%`);
      if (ratio > 0.05) problems.push(`${other.label} (${key}): ${ref.label} との差が大きい (${(ratio * 100).toFixed(2)}%)`);
    }
  }
}

if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}
console.log("mesh_dynamic: ok");
