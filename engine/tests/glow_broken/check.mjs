import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [root, looks, pixels, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT] = [640, 360];
const LOOKS = ["bloom", "classic soft light", "classic screen", "godot soft light", "godot screen", "compatibility"];
const CAPPED = [0, 2, 4, 5];
const PIXELS = 11;
const BROKEN = (179 - 5) * WIDTH + (320 - 7);
const NEAR = (179 - 5) * WIDTH + (320 - 13);
const FAR = 20 * WIDTH + 600;
assert.deepEqual([Number(looks), Number(pixels)], [LOOKS.length + CAPPED.length, PIXELS]);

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
  const shoot = (look) => Array.from({ length: PIXELS }, (_, k) => readFileSync(`${root}/${host}/${look * PIXELS + k}.raw`));
  for (let look = 0; look < LOOKS.length + CAPPED.length; look += 1) {
    const kind = look < LOOKS.length ? look : CAPPED[look - LOOKS.length];
    const shots = shoot(look);
    assert(shots.every((shot) => shot.length === WIDTH * HEIGHT * 4));
    const [zero, nan, negative, below, black, allNan, large, above, full, over, hot] = shots;
    const say = (text) => problems.push(`${host} ${LOOKS[kind]}${look === kind ? "" : " with glow_cap 4"}: ${text}`);
    if (light(zero, NEAR) < light(zero, FAR) + 5) say(`no glow beside the bright spot: ${light(zero, NEAR)} and ${light(zero, FAR)}`);
    const pairs = [["NaN in red and green", nan, zero], ["-1000", negative, zero], ["-1000000", below, zero], ["NaN", allNan, black], ["1000000 against 60000", above, large]];
    if (look !== kind) {
      const [freeZero, , , , , , , , freeFull] = shoot(kind);
      pairs.push(["3 against no cap", zero, freeZero], ["4 against no cap", full, freeFull], ["6 against 4", over, full], ["3072 against 4", hot, full]);
    } else if (CAPPED.includes(kind) && gap(hot, full).most <= 1) {
      say("one pixel of 3072 glows as one of 4 does, so the looks with glow_cap prove nothing");
    }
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
