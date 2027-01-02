import { readFileSync } from "node:fs";

const [root, looks, pictures, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT] = [640, 360];
const CASES = ["stretched", "mirrored", "leaning", "a game's shader", "in a row", "an aura", "one size"];
const SHADER = 2 * CASES.indexOf("a game's shader");
const WORN = ["a detail", "panels"];

function apart(a, b) {
  const found = { count: 0, most: 0, total: 0 };
  for (let at = 0; at < WIDTH * HEIGHT; at += 1) {
    let far = 0;
    for (let k = 4 * at; k < 4 * at + 3; k += 1) far = Math.max(far, Math.abs(a[k] - b[k]));
    if (far >= 4) found.count += 1;
    found.most = Math.max(found.most, far);
    found.total += far;
  }
  return found;
}

const problems = [];
if (Number(looks) !== 1 || Number(pictures) !== 2 * CASES.length + WORN.length) problems.push("the cases of check.mjs are not those of the pictures");
for (const host of hosts) {
  const shot = (from, which) => readFileSync(`${root}/${from}/${which}.raw`);
  const seen = [];
  for (const [which, name] of CASES.entries()) {
    const { count, most } = apart(shot(host, 2 * which), shot(host, 2 * which + 1));
    seen.push(`${name} ${count} (${most})`);
    if (count > 120) problems.push(`${host} ${name}: ${count} pixels are not those of the baked shape, by up to ${most}`);
  }
  for (const [k, name] of WORN.entries()) {
    const worn = shot(host, 2 * CASES.length + k);
    const plain = apart(worn, shot(host, SHADER));
    const { count, total } = apart(worn, shot(hosts[0], 2 * CASES.length + k));
    seen.push(`${name} ${count} (${(total / (WIDTH * HEIGHT)).toFixed(2)})`);
    if (plain.count < 3000) problems.push(`${host} ${name}: it does not turn the normals of the stretched ball (${plain.count} pixels)`);
    if (total > 0.5 * WIDTH * HEIGHT) problems.push(`${host} ${name}: ${count} pixels of the stretched ball are not those of ${hosts[0]}`);
  }
  console.log(`mesh stretch: ${host} ${problems.some((line) => line.startsWith(`${host} `)) ? "failed" : "ok"}, pixels apart (the most, or the mean): ${seen.join(", ")}`);
}
if (problems.length > 0) {
  for (const line of problems) console.error(`mesh stretch: ${line}`);
  process.exitCode = 1;
}
