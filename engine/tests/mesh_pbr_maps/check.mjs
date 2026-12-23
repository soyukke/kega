import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const W = 640, H = 360;
const NAMES = ["plain.raw", "normal.raw", "mr.raw", "ao.raw", "emissive.raw", "above.raw", "steep.raw", "relief.raw", "join.raw"];
const args = process.argv.slice(2);
assert(args.length >= 2 && args.length % 2 === 0, "usage: check.mjs <dir> <label> ...");

const sets = [];
for (let i = 0; i < args.length; i += 2) {
  const dir = args[i];
  const label = args[i + 1];
  const shots = {};
  for (const name of NAMES) {
    const buf = fs.readFileSync(path.join(dir, name));
    assert.equal(buf.length, W * H * 4, `${label}/${name} size`);
    shots[name] = buf;
  }
  sets.push({ label, shots });
}

function roiDiff(a, b, x0 = 220, y0 = 90, x1 = 420, y1 = 270) {
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const k = (y * W + x) * 4;
      sum += (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2])) / 3;
      count += 1;
    }
  }
  return sum / count;
}

// 1. Verify each PBR map visibly changes the rendered cube on every host
for (const { label, shots } of sets) {
  for (const name of NAMES.slice(1, 5)) {
    const d = roiDiff(shots["plain.raw"], shots[name]);
    console.log(`${label}: plain vs ${name} ROI mean diff = ${d.toFixed(2)}`);
    assert(d > 5.0, `${label}: ${name} did not visibly differ from plain (${d.toFixed(2)})`);
  }
}

// Pictures that follow a steep face change it near the rim and leave the flat top alone
for (const { label, shots } of sets) {
  const top = roiDiff(shots["above.raw"], shots["steep.raw"], 300, 100, 340, 112);
  const side = roiDiff(shots["above.raw"], shots["steep.raw"], 260, 200, 380, 235);
  console.log(`${label}: steep pictures: top ${top.toFixed(2)}, side ${side.toFixed(2)}`);
  assert(top < 1.5 && side > 8.0, `${label}: steep pictures landed in the wrong place`);
}

// A height picture shifts the pictures, and its low spots let a mesh just below show through
for (const { label, shots } of sets) {
  const shifted = roiDiff(shots["above.raw"], shots["relief.raw"], 240, 100, 400, 235);
  const joined = roiDiff(shots["relief.raw"], shots["join.raw"], 240, 100, 400, 235);
  console.log(`${label}: relief: shifted ${shifted.toFixed(2)}, joined ${joined.toFixed(2)}`);
  assert(shifted > 6.0 && joined > 3.0, `${label}: the height picture is not used`);
}

// 2. Verify cross-host parity against reference (sets[0] = mac)
const ref = sets[0];
for (const other of sets.slice(1)) {
  for (const name of NAMES) {
    const d = roiDiff(ref.shots[name], other.shots[name]);
    console.log(`${ref.label} vs ${other.label} [${name}] ROI mean diff = ${d.toFixed(2)}`);
    assert(d < 14.0, `${ref.label} vs ${other.label} [${name}] diverged too far (${d.toFixed(2)})`);
  }
}
console.log("mesh_pbr_maps: OK");
