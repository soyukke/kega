export const W = 1280;
export const H = 720;
export const NAMES = ["front", "seam", "lookup", "lookdown", "diagonal", "full180"];

const lum = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114;
const diff3 = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

function checkStraightBeam(get, label) {
  const tanY = Math.tan((35 * Math.PI) / 180);
  const aspect = W / H;
  const tanX = tanY * aspect;
  let maxDev = 0;
  for (let x = 20; x <= W - 20; x += 20) {
    const nx = ((x + 0.5) / W) * 2 - 1;
    const absRx = Math.abs(nx * tanX);
    if (Math.abs(absRx - 1.0) < 0.05) continue;
    const expectedNy = absRx < 1.0 ? 0.5 / tanY : (0.5 * absRx) / tanY;
    const expectedY = ((1 - expectedNy) * 0.5) * H - 0.5;
    const lo = Math.max(2, Math.floor(expectedY - 24));
    const hi = Math.min(H - 3, Math.ceil(expectedY + 24));
    let sumY = 0;
    let sumW = 0;
    for (let y = lo; y <= hi; y += 1) {
      const l = lum(get(x, y));
      if (l > 210) {
        const w = l - 210;
        sumY += y * w;
        sumW += w;
      }
    }
    if (sumW <= 0) throw Error(`${label}: front beam missing at x=${x} (expected y=${expectedY.toFixed(2)})`);
    const centerY = sumY / sumW;
    const dev = Math.abs(centerY - expectedY);
    if (dev > maxDev) maxDev = dev;
  }
  if (maxDev > 1.5) throw Error(`${label}: straight beam bent (max deviation ${maxDev.toFixed(2)} px)`);
  return maxDev;
}

function checkSeam(get, label) {
  let maxSeamJump = 0;
  for (let y = 120; y <= H - 120; y += 4) {
    const left = get(639, y);
    const right = get(640, y);
    const refLeft = get(638, y);
    const seamDiff = diff3(left, right);
    const interiorDiff = diff3(refLeft, left);
    const excess = Math.max(0, seamDiff - interiorDiff);
    if (excess > maxSeamJump) maxSeamJump = excess;
  }
  if (maxSeamJump > 6) throw Error(`${label}: visible horizontal wrap seam at x=639..640 (excess diff ${maxSeamJump})`);
  const centerBeam = lum(get(640, 360));
  if (centerBeam < 220) throw Error(`${label}: seam center horizon beam missing (lum=${centerBeam.toFixed(1)})`);
  return maxSeamJump;
}

function checkCap(get, name, expectBlueOverRed, label) {
  let bright = 0;
  let body = 0;
  let dark = 0;
  for (let y = 180; y <= H - 180; y += 8) {
    for (let x = 380; x <= W - 380; x += 8) {
      const [r, g, b] = get(x, y);
      const l = lum([r, g, b]);
      if (l > 210) bright += 1;
      else if (l < 40) dark += 1;
      else if (l < 180) {
        body += 1;
        if (expectBlueOverRed && b + g <= r * 1.4) throw Error(`${label}: ${name} top cap unexpected tint (${r},${g},${b}) at ${x},${y}`);
        if (!expectBlueOverRed && r <= b + 15) throw Error(`${label}: ${name} bottom cap unexpected tint (${r},${g},${b}) at ${x},${y}`);
      }
    }
  }
  if (bright < 10 || body < 200) throw Error(`${label}: ${name} cap missing features (bright=${bright}, body=${body}, dark=${dark})`);
}

function checkFull180Clip(get, label) {
  const bg = [16, 32, 64];
  for (const [x, y] of [[100, 100], [280, 360], [1000, 360], [640, 120], [640, 600]]) {
    const px = get(x, y);
    if (diff3(px, bg) > 2) throw Error(`${label}: full180 leaked outside clip at ${x},${y}: ${px}`);
  }
  const inside = get(640, 360);
  if (diff3(inside, bg) < 25) throw Error(`${label}: full180 not visible inside clip at center: ${inside}`);
}

export function checkHost(shot, label) {
  const maxDev = checkStraightBeam(shot("front"), label);
  const seamJump = checkSeam(shot("seam"), label);
  checkCap(shot("lookup"), "lookup", true, label);
  checkCap(shot("lookdown"), "lookdown", false, label);
  const diagCenter = shot("diagonal")(640, 360);
  if (lum(diagCenter) < 10) throw Error(`${label}: diagonal shot blank at center`);
  checkFull180Clip(shot("full180"), label);
  return `${label}: ok (beam_dev=${maxDev.toFixed(2)}px seam_excess=${seamJump})`;
}

export function checkStudio(shot, stage, label) {
  const map = (name) => {
    const raw = shot(name);
    return (x, y) => raw(Math.round(stage.x + (x * stage.w) / W), Math.round(stage.y + (y * stage.h) / H));
  };
  const maxDev = checkStraightBeam(map("front"), label);
  const seamJump = checkSeam(map("seam"), label);
  checkCap(map("lookup"), "lookup", true, label);
  return `${label}: ok (beam_dev=${maxDev.toFixed(2)}px seam_excess=${seamJump})`;
}

export function crossHosts(shotA, shotB, label) {
  let worstMean = 0;
  let worstP99 = 0;
  let worstName = "";
  for (const name of NAMES) {
    const a = shotA(name);
    const b = shotB(name);
    const diffs = [];
    let sum = 0;
    for (let y = 4; y < H - 4; y += 2) {
      for (let x = 4; x < W - 4; x += 2) {
        const d = diff3(a(x, y), b(x, y));
        diffs.push(d);
        sum += d;
      }
    }
    diffs.sort((u, v) => u - v);
    const mean = sum / diffs.length;
    const p99 = diffs[Math.floor(diffs.length * 0.99)];
    if (mean > worstMean) {
      worstMean = mean;
      worstName = name;
    }
    if (p99 > worstP99) worstP99 = p99;
  }
  if (worstMean > 2.0 || worstP99 > 8) {
    throw Error(`${label}: host parity mismatch on ${worstName} (mean=${worstMean.toFixed(2)}, p99=${worstP99})`);
  }
  return `${label}: ok (max_mean=${worstMean.toFixed(2)} p99=${worstP99})`;
}
