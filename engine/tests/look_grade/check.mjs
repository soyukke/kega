import { readFileSync } from "node:fs";

const [root, looks, pictures, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT] = [640, 360];
const LOOKS = ["plain", "contrast 1.25", "saturation 1.4", "contrast 0.8 and saturation 0.5", "vignette and lift", "all of them", "a bloom", "a glow"];
const NEAR = 2;
const problems = [];
if (Number(looks) !== LOOKS.length || Number(pictures) !== 1) problems.push("the looks of check.mjs are not those of the pictures");

function gap(a, b) {
  const found = { most: 0, total: 0, at: [0, 0] };
  for (let row = 0; row < 6; row += 1) {
    for (let column = 0; column < 16; column += 1) {
      const at = 4 * ((row * 60 + 30) * WIDTH + column * 40 + 20);
      for (let k = 0; k < 3; k += 1) {
        const far = Math.abs(a[at + k] - b[at + k]);
        if (far > found.most) Object.assign(found, { most: far, at: [column, row] });
        found.total += far;
      }
    }
  }
  return found;
}

for (const host of hosts) {
  const shot = (from, look) => readFileSync(`${root}/${from}/${look}.raw`);
  const seen = [];
  for (const [look, name] of LOOKS.entries()) {
    const own = shot(host, look);
    if (own.length !== WIDTH * HEIGHT * 4) problems.push(`${host} ${name}: ${own.length} bytes`);
    const { most, at } = gap(own, shot(hosts[0], look));
    seen.push(`${name} ${most}`);
    if (most > NEAR) problems.push(`${host} ${name}: the patch ${at} is ${most} away from ${hosts[0]}`);
    if (look > 0 && gap(own, shot(host, 0)).total < 300) problems.push(`${host} ${name}: the picture does not change`);
  }
  console.log(`look grade: ${host} ${problems.some((line) => line.startsWith(`${host} `)) ? "failed" : "ok"}, the most away from ${hosts[0]}: ${seen.join(", ")}`);
}
if (problems.length > 0) {
  for (const line of problems) console.error(`look grade: ${line}`);
  process.exitCode = 1;
}
