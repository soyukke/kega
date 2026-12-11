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

const args = process.argv.slice(2);
const entries = [];
for (let i = 0; i < args.length; i += 2) entries.push({ dir: args[i], label: args[i + 1] });
assert.ok(entries.length >= 1, "at least one renderer output required");

const sets = new Map();
for (const { dir, label } of entries) {
  const off = readRaw(dir, "off.raw");
  const on1 = readRaw(dir, "optics.raw");
  const on2 = readRaw(dir, "optics_t2.raw");
  const rep = readRaw(dir, "optics_repeat.raw");
  assert.ok(exactEqual(on1, rep), `${label}: optics.raw and optics_repeat.raw must be 100% pixel-identical`);
  const onOffDiff = meanDiff(off, on1);
  const animDiff = meanDiff(on1, on2);
  const topBokehDiff = meanDiff(off, on1, 0, 0, W, 90);
  const groundDiff = meanDiff(off, on1, 140, 210, 500, 320);
  console.log(`${label}: determinism=exact, on-vs-off=${onOffDiff.toFixed(2)}, anim-delta=${animDiff.toFixed(2)}, top-band=${topBokehDiff.toFixed(2)}, ground=${groundDiff.toFixed(2)}`);
  assert.ok(onOffDiff > 5.0, `${label}: optics ON should visibly transform the scene (got ${onOffDiff.toFixed(2)})`);
  assert.ok(animDiff > 0.35, `${label}: resonance & wind-field motes should animate over time (got ${animDiff.toFixed(2)})`);
  assert.ok(groundDiff > 3.0, `${label}: contact AO + optics should visibly ground objects (got ${groundDiff.toFixed(2)})`);
  const film = (name) => readRaw(dir, name + ".raw");
  const base = film("base");
  const near = film("near");
  const far = film("far");
  const streak = film("streak");
  const chroma = film("chroma");
  const grain = film("grain");
  const motion = film("motion");
  const combined = film("combined");
  const left = (shot) => meanDiff(base, shot, 50, 80, 200, 280);
  const right = (shot) => meanDiff(base, shot, 440, 80, 590, 280);
  assert.ok(left(near) < 1 && right(near) > 10, label + ": 4 m focus must preserve the near chart only");
  assert.ok(right(far) < 1 && left(far) > 10, label + ": 10 m focus must preserve the far chart only");
  const horizontal = meanDiff(base, streak, 248, 176, 300, 184);
  const vertical = meanDiff(base, streak, 316, 108, 324, 160);
  assert.ok(horizontal > 2 && vertical < 1, label + ": highlight should spread horizontally");
  assert.ok(meanDiff(base, chroma, 30, 50, 180, 100) > 2 && meanDiff(base, chroma, 290, 150, 350, 210) < 1, label + ": chroma should be radial");
  assert.ok(exactEqual(grain, film("grain_repeat")), label + ": same grain seed must reproduce identical pixels");
  assert.ok(meanDiff(grain, film("seed")) > 2, label + ": grain must change with seed");
  assert.ok(left(motion) > right(motion) * 1.8 && right(motion) > 6, label + ": camera translation must blur nearer detail more");
  assert.ok(meanDiff(combined, motion) > 1 && meanDiff(combined, far) > 1, label + ": simultaneous lens and shutter");
  assert.ok(exactEqual(base, film("reset")), label + ": disabled lens and stationary camera must leave pixels unchanged");
  console.log(`${label}: film focus near/far=${right(near).toFixed(2)}/${left(far).toFixed(2)}, streak=${horizontal.toFixed(2)}, motion near/far=${left(motion).toFixed(2)}/${right(motion).toFixed(2)}`);
  sets.set(label, { off, on1, on2, combined });
}

if (sets.has("mac")) {
  const ref = sets.get("mac");
  for (const [label, cur] of sets) {
    if (label === "mac") continue;
    const offDelta = meanDiff(ref.off, cur.off);
    const onDelta = meanDiff(ref.on1, cur.on1);
    const filmDelta = meanDiff(ref.combined, cur.combined);
    assert.ok(filmDelta < 12, label + " vs mac combined film difference " + filmDelta.toFixed(2));
    console.log(`${label} vs mac: off-diff=${offDelta.toFixed(2)}, optics-on-diff=${onDelta.toFixed(2)}`);
    assert.ok(offDelta < 18.0, `${label} vs mac off diff too large: ${offDelta.toFixed(2)}`);
    assert.ok(onDelta < 22.0, `${label} vs mac optics-on diff too large: ${onDelta.toFixed(2)}`);
  }
}
console.log("optics parity & determinism ok");
