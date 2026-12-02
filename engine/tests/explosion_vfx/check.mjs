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

function warmFirePixels(buf) {
  let count = 0;
  for (let y = 120; y < 310; y += 1) {
    for (let x = 180; x < 460; x += 1) {
      const k = (y * W + x) * 4;
      const b = buf[k];
      const g = buf[k + 1];
      const r = buf[k + 2];
      if (r > 170 && r > b + 60 && g > b + 20) count += 1;
    }
  }
  return count;
}

function darkSmokePixels(buf) {
  let count = 0;
  for (let y = 80; y < 290; y += 1) {
    for (let x = 170; x < 470; x += 1) {
      const k = (y * W + x) * 4;
      const b = buf[k];
      const g = buf[k + 1];
      const r = buf[k + 2];
      if (r < 75 && g < 75 && b < 80) count += 1;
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
  const legacy = readRaw(dir, "legacy.raw");
  const fireball = readRaw(dir, "fireball.raw");
  const smoke = readRaw(dir, "smoke.raw");
  const rep = readRaw(dir, "fireball_repeat.raw");
  assert.ok(exactEqual(fireball, rep), `${label}: fireball.raw and fireball_repeat.raw must be 100% pixel-identical`);
  const beforeAfterDiff = meanDiff(legacy, fireball, 140, 90, 500, 320);
  const coolDiff = meanDiff(fireball, smoke, 140, 80, 500, 320);
  const firePx = warmFirePixels(fireball);
  const smokeDarkPx = darkSmokePixels(smoke);
  const fireDarkPx = darkSmokePixels(fireball);
  console.log(`${label}: determinism=exact, before-vs-after=${beforeAfterDiff.toFixed(2)}, cool-delta=${coolDiff.toFixed(2)}, fire-px=${firePx}, smoke-dark-px=${smokeDarkPx}, fire-dark-px=${fireDarkPx}`);
  assert.ok(beforeAfterDiff > 10.0, `${label}: volumetric explosion should strongly differ from legacy puff (got ${beforeAfterDiff.toFixed(2)})`);
  assert.ok(coolDiff > 8.0, `${label}: fireball should cool into billowing black smoke (got ${coolDiff.toFixed(2)})`);
  assert.ok(firePx > 800, `${label}: fireball should have strong incandescent blackbody orange/gold core (got ${firePx})`);
  assert.ok(smokeDarkPx > 2500, `${label}: cooled plume should produce dense dark charcoal volumetric smoke (got ${smokeDarkPx})`);
  sets.set(label, { legacy, fireball, smoke });
}

if (sets.has("mac")) {
  const ref = sets.get("mac");
  for (const [label, cur] of sets) {
    if (label === "mac") continue;
    const legDelta = meanDiff(ref.legacy, cur.legacy);
    const fireDelta = meanDiff(ref.fireball, cur.fireball);
    const smokeDelta = meanDiff(ref.smoke, cur.smoke);
    console.log(`${label} vs mac: legacy-diff=${legDelta.toFixed(2)}, fireball-diff=${fireDelta.toFixed(2)}, smoke-diff=${smokeDelta.toFixed(2)}`);
    assert.ok(legDelta < 18.0, `${label} vs mac legacy diff too large: ${legDelta.toFixed(2)}`);
    assert.ok(fireDelta < 24.0, `${label} vs mac fireball diff too large: ${fireDelta.toFixed(2)}`);
    assert.ok(smokeDelta < 24.0, `${label} vs mac smoke diff too large: ${smokeDelta.toFixed(2)}`);
  }
}
console.log("explosion_vfx parity & determinism ok");
