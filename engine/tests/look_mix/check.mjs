import fs from "node:fs";
import path from "node:path";

const [out, ...hosts] = process.argv.slice(2);
const [WIDE, HIGH] = [640, 360];
const STYLES = ["standard", "compatibility", "compatibility_shadow", "physical", "compatibility_shadow with post"];
const BITS = ["plain", "near", "canopy", "near and canopy"];
const HAZE = 20;
const CALLS = [["set_env", 2, 25], ["set_sky", 3, 26], ["set_env, set_sky and set_sun", 4, 27]];
const UNLIT = [[165, 110, 14], [320, 118, 14]];
const MIX_APART = 4;
const HAZE_APART = 3;
const wrong = [];
const notes = [];
const expect = (ok, text) => ok || wrong.push(text);
const load = (host, name) => {
  const data = fs.readFileSync(path.join(out, host, `${name}.raw`));
  if (data.length !== WIDE * HIGH * 4) throw new Error(`${host}/${name}: ${data.length} bytes`);
  return data;
};

function compare(a, b) {
  let [most, sum] = [0, 0];
  for (let k = 0; k < a.length; k += 4) {
    const gap = Math.max(Math.abs(a[k] - b[k]), Math.abs(a[k + 1] - b[k + 1]), Math.abs(a[k + 2] - b[k + 2]));
    most = Math.max(most, gap);
    sum += gap;
  }
  return { most, mean: sum / (WIDE * HIGH) };
}

function patch(data, [x, y, reach]) {
  const sum = [0, 0, 0];
  for (let v = y - reach; v <= y + reach; v += 1) for (let u = x - reach; u <= x + reach; u += 1) for (let c = 0; c < 3; c += 1) sum[c] += data[(v * WIDE + u) * 4 + 2 - c];
  return sum.map((value) => value / (2 * reach + 1) ** 2);
}
const far = (a, b) => Math.max(...a.map((value, c) => Math.abs(value - b[c])));

const base = Array.from({ length: 28 }, (_, k) => load(hosts[0], k));
for (const host of hosts) {
  const shots = Array.from({ length: 28 }, (_, k) => load(host, k));
  const first = host === hosts[0];
  for (let style = 0; style < STYLES.length; style += 1) {
    for (let bits = 0; bits < 4; bits += 1) {
      const k = style * 4 + bits;
      const { mean } = compare(shots[k], base[k]);
      const moved = compare(shots[k], shots[style * 4]).mean;
      notes.push(`${host} ${STYLES[style]}, ${BITS[bits]}: ${mean.toFixed(2)} from ${hosts[0]}, ${moved.toFixed(2)} from plain`);
      expect(mean < MIX_APART, `${host} ${STYLES[style]}, ${BITS[bits]}: ${mean.toFixed(2)} away from ${hosts[0]}`);
      if (bits) expect(moved > 0.05, `${host} ${STYLES[style]}, ${BITS[bits]}: the picture does not change`);
    }
  }
  const near = first ? 0 : 2;
  const same = compare(shots[HAZE], shots[HAZE + 1]).most;
  expect(same <= near, `${host} haze: the Look's own values differ by ${same}`);
  const back = compare(shots[HAZE], load(host, "back")).most;
  expect(back <= near, `${host} haze: the calls do not stop (${back})`);
  for (const [name, step, written] of CALLS) {
    const { most } = compare(shots[HAZE + step], shots[written]);
    const spots = UNLIT.map((spot) => far(patch(shots[HAZE + step], spot), patch(base[HAZE + step], spot)));
    const turned = UNLIT.map((spot) => far(patch(shots[HAZE + step], spot), patch(shots[HAZE], spot)));
    const { mean } = compare(shots[HAZE + step], base[HAZE + step]);
    notes.push(`${host} haze, ${name}: written ${most}, unlit ${spots.map((v) => v.toFixed(1))} and ${mean.toFixed(2)} from ${hosts[0]}, unlit moved ${turned.map((v) => v.toFixed(1))}`);
    expect(most <= near, `${host} haze, ${name}: ${most} away from the same values in the Look`);
    expect(Math.max(...spots) < HAZE_APART && mean < HAZE_APART, `${host} haze, ${name}: unlit faces ${spots.map((v) => v.toFixed(1))} and the picture ${mean.toFixed(2)} away from ${hosts[0]}`);
    expect(Math.min(...turned) > 8, `${host} haze, ${name}: unlit faces do not change`);
  }
}
if (process.env.KEGA_MIX_NOTES || wrong.length) console.log(notes.join("\n"));
if (wrong.length) {
  console.error(wrong.join("\n"));
  process.exit(1);
}
console.log(`look_mix: ok (${hosts.join(", ")})`);
