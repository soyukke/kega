import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [root, looks, pixels, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT] = [640, 360];
const LOOKS = ["bloom", "classic soft light", "classic screen", "godot soft light", "godot screen", "compatibility"];
const BROKEN = (179 - 5) * WIDTH + (320 - 7);
const NEAR = (179 - 5) * WIDTH + (320 - 13);
const FAR = 20 * WIDTH + 600;
assert.deepEqual([Number(looks), Number(pixels)], [LOOKS.length, 8]);

function gap(shot, base) {
  const found = { count: 0, most: 0 };
  for (let at = 0; at < WIDTH * HEIGHT; at += 1) {
    if (at === BROKEN) continue;
    let far = 0;
    for (let k = 4 * at; k < 4 * at + 3; k += 1) far = Math.max(far, Math.abs(shot[k] - base[k]));
    if (far > 0) found.count += 1;
    found.most = Math.max(found.most, far);
  }
  return found;
}

const light = (shot, at) => shot[4 * at] + shot[4 * at + 1] + shot[4 * at + 2];
const whole = (shot) => Array.from({ length: WIDTH * HEIGHT }, (_, at) => light(shot, at)).reduce((a, b) => a + b) / (WIDTH * HEIGHT);
const problems = [];
for (const host of hosts) {
  for (const [look, name] of LOOKS.entries()) {
    const shots = Array.from({ length: 8 }, (_, k) => readFileSync(`${root}/${host}/${look * 8 + k}.raw`));
    assert(shots.every((shot) => shot.length === WIDTH * HEIGHT * 4));
    const [zero, nan, negative, below, black, allNan, large, above] = shots;
    const say = (text) => problems.push(`${host} ${name}: ${text}`);
    if (light(zero, NEAR) < light(zero, FAR) + 30) say(`no glow beside the bright spot: ${light(zero, NEAR)} and ${light(zero, FAR)}`);
    const pairs = [["NaN in red and green", nan, zero], ["-1000", negative, zero], ["-1000000", below, zero], ["NaN", allNan, black], ["1000000 against 60000", above, large]];
    for (const [label, shot, base] of pairs) {
      const { count, most } = gap(shot, base);
      if (most > 1) say(`one pixel of ${label} changes ${count} others, by up to ${most}`);
    }
    if (whole(large) < whole(zero) - 1) say(`one pixel of 60000 darkens the picture: ${whole(large)} and ${whole(zero)}`);
  }
  console.log(`glow broken: ${host} ${problems.some((line) => line.startsWith(`${host} `)) ? "failed" : "ok"}`);
}
if (problems.length > 0) {
  for (const line of problems) console.error(`glow broken: ${line}`);
  process.exitCode = 1;
}
