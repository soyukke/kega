import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [root, ...hosts] = process.argv.slice(2);
const SETS = ["full", "holes", "relief", "glass", "two sided", "odd glb", "game shaders", "crowd", "updated", "missing"];
const BARE = 20;
const KEPT = 21;

function compare(a, b) {
  let far = 0, most = 0, sum = 0;
  for (let k = 0; k < a.length; k += 4) {
    const gaps = [0, 1, 2].map((c) => Math.abs(a[k + c] - b[k + c]));
    const gap = Math.max(...gaps);
    far += gap > 2;
    most = Math.max(most, gap);
    sum += gaps[0] + gaps[1] + gaps[2];
  }
  return { far, most, mean: (sum * 4) / (a.length * 3) };
}

let reference;
for (const host of hosts) {
  const shots = Array.from({ length: KEPT + 1 }, (_, k) => readFileSync(`${root}/${host}/${k}.raw`));
  reference ??= shots;
  for (const [set, title] of SETS.entries()) {
    const [own, worn] = [shots[set * 2], shots[set * 2 + 1]];
    const seen = compare(own, shots[BARE]);
    const gap = compare(own, worn);
    const drift = compare(worn, reference[set * 2 + 1]);
    console.log(`${host} ${title}: covers ${seen.far} px, worn - glb ${gap.far} px (at most ${gap.most}), from ${hosts[0]} ${drift.mean.toFixed(2)}`);
    assert(seen.far > 10000, `${host} ${title}: the glb is not in the picture`);
    assert(gap.far <= 8, `${host} ${title}: the worn shape differs from its glb in ${gap.far} pixels`);
    assert(drift.mean < 6, `${host} ${title}: too far from ${hosts[0]}`);
  }
  const kept = compare(shots[17], shots[KEPT]);
  assert(kept.far <= 8, `${host}: an update is lost in ${kept.far} pixels`);
}
console.log("mesh_wear: ok");
