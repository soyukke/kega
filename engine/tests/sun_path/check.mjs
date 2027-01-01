import fs from "node:fs";
import path from "node:path";

const [out, ...hosts] = process.argv.slice(2);
const WIDE = 640;
const HIGH = 360;
const STEPS = 4;
const STYLES = ["standard", "physical", "compatibility", "reflect"];
const POST = STYLES.length * STEPS;
const DUSK = POST + 4;
const DISK = DUSK + 9;
const BETWEEN = DISK + 2;
const ROUND = 2;
const COARSE = 4;
const REBUILDS = { sun: 13, sky: 13 };
const APART = [6, 4];
const wrong = [];
const notes = [];
const expect = (ok, text) => ok || wrong.push(text);
const load = (host, name) => {
  const data = fs.readFileSync(path.join(out, host, `${name}.raw`));
  if (data.length !== WIDE * HIGH * 4) throw new Error(`${host}/${name}: ${data.length} bytes`);
  return data;
};
const light = (data, x, y) => {
  const at = (Math.round(y) * WIDE + Math.round(x)) * 4;
  return (data[at] + data[at + 1] + data[at + 2]) / 3;
};
function compare(a, b) {
  let most = 0;
  let sum = 0;
  for (let k = 0; k < a.length; k += 4) {
    const gap = Math.max(Math.abs(a[k] - b[k]), Math.abs(a[k + 1] - b[k + 1]), Math.abs(a[k + 2] - b[k + 2]));
    most = Math.max(most, gap);
    sum += gap;
  }
  return { most, mean: sum / (WIDE * HIGH) };
}
function patch(data, x, y, reach) {
  let sum = 0;
  for (let v = y - reach; v <= y + reach; v += 1) for (let u = x - reach; u <= x + reach; u += 1) sum += light(data, u, v);
  return sum / (2 * reach + 1) ** 2;
}
const radians = (degrees) => (degrees * Math.PI) / 180;

function calls(host) {
  STYLES.forEach((style, k) => {
    const [plain, same, moved, written] = [0, 1, 2, 3].map((step) => load(host, k * STEPS + step));
    const back = load(host, `back${k}`);
    const near = host === "mac" ? 0 : ROUND;
    const gaps = { same: compare(plain, same), written: compare(moved, written), back: compare(plain, back) };
    for (const [name, gap] of Object.entries(gaps)) expect(gap.most <= near, `${host} ${style}: ${name} differs by ${gap.most}`);
    const turn = compare(plain, moved).mean;
    expect(turn > 4, `${host} ${style}: the call hardly changes the picture (${turn.toFixed(2)})`);
    notes.push(`${host} ${style}: same ${gaps.same.most} written ${gaps.written.most} back ${gaps.back.most} moved ${turn.toFixed(1)}`);
  });
}

const POSTS = [[45, 0], [45, 90], [30, 200], [60, -70]];
function shadows(host) {
  const metre = HIGH / 2 / Math.tan(0.35) / 30;
  POSTS.forEach(([up, turn], k) => {
    const data = load(host, POST + k);
    const ground = light(data, 40, 40);
    const way = [-Math.sin(radians(turn)), -Math.cos(radians(turn))];
    let far = 0;
    let side = 0;
    let count = 0;
    for (let y = 0; y < HIGH; y += 1) {
      for (let x = 0; x < WIDE; x += 1) {
        const at = (y * WIDE + x) * 4;
        if (data[at] - data[at + 2] < 24) continue;
        const u = (x + 0.5 - WIDE / 2) / metre;
        const v = (y + 0.5 - HIGH / 2) / metre;
        far = Math.max(far, u * way[0] + v * way[1]);
        side += u * way[1] - v * way[0];
        count += 1;
      }
    }
    const long = 4 / Math.tan(radians(up));
    notes.push(`${host} post ${up},${turn}: ${count} pixels, ${far.toFixed(2)} m (${long.toFixed(2)}), aside ${(side / count).toFixed(2)}, ground ${ground.toFixed(0)}`);
    expect(count > 150, `${host} post ${k}: no shadow`);
    expect(Math.abs(far - long) < 0.45, `${host} post ${k}: the shadow is ${far.toFixed(2)} m long, not ${long.toFixed(2)}`);
    expect(Math.abs(side / count) < 0.1, `${host} post ${k}: the shadow leans ${(side / count).toFixed(2)} m aside`);
  });
}

function dusk(host) {
  const pictures = Array.from({ length: 9 }, (_, k) => load(host, DUSK + k));
  const wall = pictures.map((data) => patch(data, 320, 90, 12));
  const ground = pictures.map((data) => patch(data, 320, 320, 12));
  notes.push(`${host} dusk: wall ${wall.map((v) => v.toFixed(1)).join(" ")} ground ${ground.map((v) => v.toFixed(1)).join(" ")}`);
  for (let k = 1; k < 7; k += 1) expect(wall[k] <= wall[k - 1] + 1 && wall[k - 1] - wall[k] < 24, `${host} dusk ${k}: the wall jumps from ${wall[k - 1]} to ${wall[k]}`);
  expect(wall[0] - wall[6] > 25, `${host} dusk: the sun does not leave the wall`);
  expect(Math.abs(wall[6] - wall[8]) < 1 && Math.abs(ground[6] - ground[8]) < 1, `${host} dusk: the night still has a sun`);
  expect(ground[7] - ground[6] > 25, `${host} dusk: noon does not light the ground`);
  pictures.forEach((data, k) => expect(patch(data, 320, 90, 12) > 60 && patch(data, 320, 20, 8) > 60, `${host} dusk ${k}: black`));
}

const DISKS = [[9, 190], [4, 165]];
function disks(host) {
  DISKS.forEach(([up, turn], k) => {
    const data = load(host, DISK + k);
    const [a, b] = [radians(up), radians(turn)];
    const toward = [Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b)];
    const lens = HIGH / 2 / Math.tan(0.4);
    const spot = [WIDE / 2 + (toward[0] / -toward[2]) * lens, HIGH / 2 - (toward[1] / -toward[2]) * lens];
    let top = 0;
    for (let y = 2; y < HIGH - 2; y += 1) for (let x = 2; x < WIDE - 2; x += 1) top = Math.max(top, light(data, x, y));
    let [x0, y0, count] = [0, 0, 0];
    for (let y = 0; y < HIGH; y += 1) for (let x = 0; x < WIDE; x += 1) if (light(data, x, y) > top - 3) [x0, y0, count] = [x0 + x + 0.5, y0 + y + 0.5, count + 1];
    const gap = Math.hypot(x0 / count - spot[0], y0 / count - spot[1]);
    notes.push(`${host} disk ${up},${turn}: ${(x0 / count).toFixed(1)},${(y0 / count).toFixed(1)} want ${spot.map((v) => v.toFixed(1))} (${count} pixels)`);
    expect(gap < 3, `${host} disk ${k}: the sun is ${gap.toFixed(1)} pixels away`);
  });
}

function reflections(host) {
  const near = host === "mac" ? 0 : ROUND;
  const between = compare(load(host, BETWEEN), load(host, BETWEEN + 1));
  const sky = compare(load(host, BETWEEN + 2), load(host, BETWEEN + 3));
  notes.push(`${host} between: ${between.most} (${between.mean.toFixed(2)}), sky alone: ${sky.most} (${sky.mean.toFixed(2)})`);
  expect(between.most <= (host === "mac" ? 0 : COARSE), `${host}: the sun between two reflection maps differs by ${between.most}`);
  expect(sky.most <= near, `${host}: set_sky without set_sun differs by ${sky.most}`);
}

function rebuilds(host) {
  const made = JSON.parse(fs.readFileSync(path.join(out, host, "rebuilds.json"), "utf8"));
  notes.push(`${host} rebuilds: sun ${made.sun}, sun and sky ${made.sky}`);
  for (const [name, most] of Object.entries(REBUILDS)) expect(made[name] > 0 && made[name] <= most, `${host}: a moving ${name} rebuilds the reflection map ${made[name]} times, not ${most}`);
}

function parity(host) {
  const gaps = Array.from({ length: DISK + 2 }, (_, k) => compare(load(hosts[0], k), load(host, k)).mean);
  notes.push(`${host} against ${hosts[0]}: ${gaps.map((gap) => gap.toFixed(2)).join(" ")}`);
  gaps.forEach((gap, k) => expect(gap < (k < POST ? APART[0] : APART[1]), `${host} picture ${k}: ${gap.toFixed(2)} away from ${hosts[0]}`));
  for (let k = 0; k < POST; k += STEPS) expect(gaps[k + 2] < gaps[k + 3] + 0.3, `${host} picture ${k + 2}: the call moves the hosts apart`);
}

for (const host of hosts) {
  calls(host);
  shadows(host);
  dusk(host);
  disks(host);
  reflections(host);
  if (host === "chrome" || host === "webkit") rebuilds(host);
  if (host !== hosts[0]) parity(host);
}
if (process.env.KEGA_SUN_NOTES || wrong.length) console.log(notes.join("\n"));
if (wrong.length) {
  console.error(wrong.join("\n"));
  process.exit(1);
}
console.log(`sun_path: ok (${hosts.join(", ")})`);
