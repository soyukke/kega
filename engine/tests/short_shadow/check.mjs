import { readFileSync } from "node:fs";

const [root, looks, pictures, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT] = [640, 360];
const LOOKS = ["fine map", "coarse map", "physical"];
const PLACES = ["on the ground", "on a high floor"];
const SHADE = 195 * WIDTH + 285;
const LIT = 260 * WIDTH + 285;
const light = (shot, at) => shot[4 * at] + shot[4 * at + 1] + shot[4 * at + 2];

function apart(a, b) {
  const found = { count: 0, most: 0 };
  for (let at = 0; at < WIDTH * HEIGHT; at += 1) {
    let far = 0;
    for (let k = 4 * at; k < 4 * at + 3; k += 1) far = Math.max(far, Math.abs(a[k] - b[k]));
    if (far >= 3) found.count += 1;
    found.most = Math.max(found.most, far);
  }
  return found;
}

const problems = [];
if (Number(looks) !== 2 * LOOKS.length || Number(pictures) !== PLACES.length) problems.push("the looks and the places of check.mjs are not those of the pictures");
for (const host of hosts) {
  const seen = [];
  for (const [look, name] of LOOKS.entries()) {
    for (const [place, where] of PLACES.entries()) {
      const [full, short] = [2 * look, 2 * look + 1].map((which) => readFileSync(`${root}/${host}/${which * PLACES.length + place}.raw`));
      const say = (text) => problems.push(`${host} ${name} ${where}: ${text}`);
      for (const [label, shot] of [["the default shadow_far", full], ["shadow_far 12", short]]) {
        if (light(shot, SHADE) > light(shot, LIT) - 60) say(`no shadow with ${label}: ${light(shot, SHADE)} in the shade and ${light(shot, LIT)} in the sun`);
      }
      const { count, most } = apart(short, full);
      seen.push(`${count} (${most})`);
      if (count > 120) say(`shadow_far 12 changes ${count} pixels, by up to ${most}`);
    }
  }
  console.log(`short shadow: ${host} ${problems.some((line) => line.startsWith(`${host} `)) ? "failed" : "ok"}, pixels changed by shadow_far 12 (the most): ${seen.join(", ")}`);
}
if (problems.length > 0) {
  for (const line of problems) console.error(`short shadow: ${line}`);
  process.exitCode = 1;
}
