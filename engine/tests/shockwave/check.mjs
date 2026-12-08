import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const names = ["base", "blast", "implode", "pure", "repeat", "nodepth"];
const args = process.argv.slice(2);
assert.ok(args.length >= 2, "at least one renderer output required");
const images = [];
for (let i = 0; i < args.length; i += 2) {
  const shots = names.map(n => readFileSync(`${args[i]}/${n}.raw`));
  shots.forEach(b => assert.equal(b.length, 640 * 360 * 4));
  assert.deepEqual(shots[1], shots[4], `${args[i + 1]} repeat frame`);
  const changed = (a, b, x0 = 0, x1 = 640, y0 = 0, y1 = 360) => {
    let count = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const k = (y * 640 + x) * 4;
        if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 18) count++;
      }
    }
    return count;
  };
  const blastDiff = changed(shots[0], shots[1]);
  const implodeDiff = changed(shots[0], shots[2]);
  const pureDiff = changed(shots[0], shots[3]);
  const dirDiff = changed(shots[1], shots[2]);
  const depthDiff = changed(shots[1], shots[5]);
  assert.ok(blastDiff > 1500, `${args[i + 1]} blast must distort scene (${blastDiff})`);
  assert.ok(implodeDiff > 1500, `${args[i + 1]} implode must distort scene (${implodeDiff})`);
  assert.ok(pureDiff > 1200, `${args[i + 1]} pure refraction must distort scene without glow (${pureDiff})`);
  assert.ok(dirDiff > 1500, `${args[i + 1]} blast and implode must differ (${dirDiff})`);
  assert.ok(depthDiff > 200, `${args[i + 1]} depth mask must protect foreground pillar (${depthDiff})`);
  console.log(`${args[i + 1]}: blast=${blastDiff} implode=${implodeDiff} pure=${pureDiff} depth=${depthDiff}`);
  images.push(shots);
}
for (const shots of images.slice(1)) {
  for (const idx of [1, 2, 3, 5]) {
    let sum = 0;
    for (let k = 0; k < shots[idx].length; k += 4) {
      for (let c = 0; c < 3; c++) sum += Math.abs(shots[idx][k + c] - images[0][idx][k + c]);
    }
    const mean = sum / (640 * 360 * 3);
    console.log(`backend parity [${names[idx]}] mean error: ${mean.toFixed(3)}`);
    assert.ok(mean < 3.0, `backend parity failed for ${names[idx]}: ${mean}`);
  }
}
