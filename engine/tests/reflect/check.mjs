import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [root, ...hosts] = process.argv.slice(2);
const [WIDTH, HEIGHT, LOOKS] = [640, 360, 12];
const BALLS = Array.from({ length: 24 }, (_, k) => ({ row: Math.floor(k / 6), column: k % 6, x: 320 + ((k % 6) - 2.5) * 92, y: 50 + Math.floor(k / 6) * 86.7 }));
const SHAPE = 23;
const DARK = [8, 9];

function inside(ball, visit) {
  for (let y = Math.ceil(ball.y - 34); y <= Math.min(ball.y + 34, HEIGHT - 1); y += 1) {
    for (let x = Math.ceil(ball.x - 34); x <= ball.x + 34; x += 1) {
      if ((x - ball.x) ** 2 + (y - ball.y) ** 2 < 34 ** 2) visit((y * WIDTH + x) * 4, x - ball.x);
    }
  }
}

function gap(a, b, ball) {
  let sum = 0, count = 0;
  inside(ball, (at) => {
    for (let c = 0; c < 3; c += 1) sum += Math.abs(a[at + c] - b[at + c]);
    count += 3;
  });
  return sum / count;
}

function most(a, b) {
  return a.reduce((far, value, at) => Math.max(far, Math.abs(value - b[at])), 0);
}

function light(shot, ball) {
  const values = [];
  inside(ball, (at) => values.push(shot[at] * 0.0722 + shot[at + 1] * 0.7152 + shot[at + 2] * 0.2126));
  const mean = values.reduce((a, b) => a + b) / values.length;
  return { mean, spread: Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) };
}

function blueSide(shot, ball) {
  let sum = 0;
  inside(ball, (at, x) => { sum += Math.sign(x) * (shot[at] - shot[at + 2]); });
  return sum;
}

let reference;
for (const host of hosts) {
  const shots = Array.from({ length: LOOKS }, (_, k) => readFileSync(`${root}/${host}/${k}.raw`));
  reference ??= shots;
  for (const look of [10, 11]) assert(most(shots[look], shots[0]) <= (host === "win-hardware" ? 1 : 0), `${host}: an unusable picture must leave the image as it is without one`);
  const metals = BALLS.slice(0, 6);
  for (const ball of metals) assert(gap(shots[0], shots[1], ball) > 8, `${host}: the picture is not reflected at column ${ball.column}`);
  const spreads = metals.map((ball) => light(shots[8], ball).spread);
  assert(spreads.every((spread, k) => k === 0 || spread < spreads[k - 1]), `${host}: a rougher metal must blur the picture more: ${spreads}`);
  assert(blueSide(shots[8], BALLS[0]) < 0 && blueSide(shots[9], BALLS[0]) > 0, `${host}: reflect_turn does not turn the picture`);
  for (const ball of metals) assert(light(shots[3], ball).mean < light(shots[1], ball).mean - 8, `${host}: sky_reflect does not dim the picture`);
  const plain = BALLS[11];
  assert(gap(shots[1], shots[4], plain) > 3 && metals.every((ball) => gap(shots[1], shots[4], ball) < 1), `${host}: reflect_ambient must change the diffuse light alone`);
  if (shots === reference) continue;
  for (let look = 1; look < 10; look += 1) {
    const gaps = BALLS.filter((_, k) => DARK.includes(look) || k !== SHAPE).map((ball) => gap(shots[look], reference[look], ball));
    const worst = Math.max(...gaps);
    console.log(`${host} look ${look}: at most ${worst.toFixed(2)} from ${hosts[0]}, mean ${(gaps.reduce((a, b) => a + b) / gaps.length).toFixed(2)}`);
    assert(worst < (DARK.includes(look) ? 1 : 4), `${host} look ${look}: too far from ${hosts[0]}`);
  }
}
console.log("reflect: ok");
