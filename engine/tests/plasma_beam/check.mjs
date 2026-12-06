import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const names = ["ground", "one", "two", "plain", "normal"];
const args = process.argv.slice(2);
assert.ok(args.length >= 2, "at least one renderer output required");
const images = [];
for (let i = 0; i < args.length; i += 2) {
  const shots = names.map(n => readFileSync(`${args[i]}/${n}.raw`));
  shots.forEach(b => assert.equal(b.length, 640 * 360 * 4));
  assert.deepEqual(shots[1], shots[4], `${args[i+1]} repeat frame`);
  const changed = (a,b) => {
    let count = 0;
    for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]) > 20) count++;
    return count;
  };
  assert.ok(changed(shots[0], shots[1]) > 1000, "beam must be visible");
  assert.ok(changed(shots[1], shots[3]) > 100, "phase must animate plasma");
  let darkened = 0;
  for (let y = 100; y < 220; y++) for (let x = 300; x < 340; x++) {
    const k = (y*640+x)*4;
    if (shots[1][k] - shots[2][k] > 40) darkened++;
  }
  assert.ok(darkened > 100, "foreground wall must occlude beam");
  console.log(`${args[i+1]}: visible, animated, repeatable, depth occluded (${darkened})`);
  images.push(shots);
}
for (const shots of images.slice(1)) {
  let sum = 0;
  for (let k = 0; k < shots[1].length; k += 4) for (let c = 0; c < 3; c++) sum += Math.abs(shots[1][k+c] - images[0][1][k+c]);
  const mean = sum / (640*360*3);
  console.log(`backend mean pixel error: ${mean}`);
  assert.ok(mean < 3, "backend parity");
}
