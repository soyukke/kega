import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const W = 640;
const H = 360;

function readRaw(dir, name) {
  const buf = readFileSync(path.join(dir, name));
  assert.equal(buf.length, W * H * 4, `${dir}/${name}: expected 640x360 BGRA`);
  return buf;
}

function meanDiff(a, b, x0 = 0, y0 = 0, x1 = W, y1 = H) {
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const k = (y * W + x) * 4;
      sum += (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2])) / 3;
      count += 1;
    }
  }
  return sum / Math.max(count, 1);
}

function exactEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function warmGlowPixels(buf) {
  let count = 0;
  for (let y = 70; y < 340; y += 1) {
    for (let x = 60; x < 580; x += 1) {
      const k = (y * W + x) * 4;
      const b = buf[k];
      const g = buf[k + 1];
      const r = buf[k + 2];
      if (r > 175 && r > b + 55 && g > b + 15) count += 1;
    }
  }
  return count;
}

const args = process.argv.slice(2);
const entries = [];
for (let i = 0; i < args.length; i += 2) entries.push({ dir: args[i], label: args[i + 1] });
assert.ok(entries.length >= 1, "at least one renderer output required");

const sets = new Map();
for (const { dir, label } of entries) {
  const intact = readRaw(dir, "intact.raw");
  const crack = readRaw(dir, "crack.raw");
  const shatter = readRaw(dir, "shatter.raw");
  const rubble = readRaw(dir, "rubble.raw");
  const rep = readRaw(dir, "shatter_repeat.raw");
  assert.ok(exactEqual(shatter, rep), `${label}: shatter.raw and shatter_repeat.raw must be 100% pixel-identical`);
  const crackDelta = meanDiff(intact, crack, 80, 90, 560, 340);
  const shatterDelta = meanDiff(intact, shatter, 60, 70, 580, 340);
  const rubbleDelta = meanDiff(intact, rubble, 60, 90, 580, 350);
  const coolDelta = meanDiff(shatter, rubble, 60, 70, 580, 340);
  const crackGlow = warmGlowPixels(crack);
  const shatterGlow = warmGlowPixels(shatter);
  const rubbleGlow = warmGlowPixels(rubble);
  console.log(`${label}: determinism=exact, crack-delta=${crackDelta.toFixed(2)}, shatter-delta=${shatterDelta.toFixed(2)}, rubble-delta=${rubbleDelta.toFixed(2)}, cool-delta=${coolDelta.toFixed(2)}, glow=(crack:${crackGlow}, shatter:${shatterGlow}, rubble:${rubbleGlow})`);
  assert.ok(crackDelta > 1.8, `${label}: crack flash should visibly light up intact seams (got ${crackDelta.toFixed(2)})`);
  assert.ok(shatterDelta > 10.0, `${label}: shatter+explosion must strongly transform scene (got ${shatterDelta.toFixed(2)})`);
  assert.ok(rubbleDelta > 4.5, `${label}: settled rubble must clearly differ from intact objects (got ${rubbleDelta.toFixed(2)})`);
  assert.ok(coolDelta > 8.0, `${label}: rubble must cool & disperse from shatter peak (got ${coolDelta.toFixed(2)})`);
  assert.ok(crackGlow > 120, `${label}: crack flash should emit visible warm seams (got ${crackGlow})`);
  assert.ok(shatterGlow > 1000, `${label}: shatter+explosion should emit strong ember/fireball glow (got ${shatterGlow})`);
  assert.ok(rubbleGlow < shatterGlow * 0.35, `${label}: cooled rubble should drop ember glow significantly (rubble=${rubbleGlow} vs shatter=${shatterGlow})`);
  sets.set(label, { intact, crack, shatter, rubble });
}

if (sets.has("mac")) {
  const ref = sets.get("mac");
  for (const [label, cur] of sets) {
    if (label === "mac") continue;
    const d0 = meanDiff(ref.intact, cur.intact);
    const d1 = meanDiff(ref.crack, cur.crack);
    const d2 = meanDiff(ref.shatter, cur.shatter);
    const d3 = meanDiff(ref.rubble, cur.rubble);
    console.log(`${label} vs mac: intact=${d0.toFixed(2)}, crack=${d1.toFixed(2)}, shatter=${d2.toFixed(2)}, rubble=${d3.toFixed(2)}`);
    assert.ok(d0 < 18.0, `${label} vs mac intact diff too large: ${d0.toFixed(2)}`);
    assert.ok(d1 < 22.0, `${label} vs mac crack diff too large: ${d1.toFixed(2)}`);
    assert.ok(d2 < 26.0, `${label} vs mac shatter diff too large: ${d2.toFixed(2)}`);
    assert.ok(d3 < 20.0, `${label} vs mac rubble diff too large: ${d3.toFixed(2)}`);
  }
}
console.log("voronoi_destruction parity & determinism ok");
