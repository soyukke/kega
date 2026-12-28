const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const root = process.argv[2];

function mae(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let j = i; j < i + 3; ++j) sum += Math.abs(a[j] - b[j]);
  }
  return sum / (640 * 360 * 3);
}

// WHY: real GPUs may round a few edge samples the other way between two identical frames.
function close(a, b) {
  return a.every((v, i) => Math.abs(v - b[i]) <= 1);
}

function rgb(frame, x, y) {
  const i = (640 * y + x) * 4;
  return [frame[i + 2], frame[i + 1], frame[i]];
}

let reference, fingerprints;
for (const name of process.argv.slice(3)) {
  const dir = path.join(root, name);
  const hashes = JSON.parse(fs.readFileSync(path.join(dir, "hashes.json")));
  fingerprints ??= hashes;
  assert.deepEqual(hashes, fingerprints, name + " fingerprint");
  assert.equal(new Set(hashes).size, 13);
  const frames = hashes.map((_, i) => {
    const frame = fs.readFileSync(path.join(dir, i + ".raw"));
    assert.equal(frame.length, 640 * 360 * 4);
    assert.deepEqual(rgb(frame, 32, 18), [255, 69, 120], name + " overlay");
    return frame;
  });
  const [off, iris, later, mist, grade, reverse, moving, normal, repeat, reset, still, lens, clear, bent, coordinates] = frames;
  const left = rgb(coordinates, 245, 180);
  const right = rgb(coordinates, 395, 180);
  const top = rgb(coordinates, 320, 105);
  const bottom = rgb(coordinates, 320, 255);
  const center = rgb(coordinates, 320, 180);
  assert(left[0] + 40 < center[0] && center[0] + 12 < right[0], name + " interpolated U");
  assert(top[1] + 60 < center[1] && center[1] + 12 < bottom[1], name + " interpolated V");
  assert(right[0] - left[0] > 85, name + " meshUV.x in surface " + [left, right]);
  assert(bottom[1] - top[1] > 125, name + " meshUV.y in material " + [top, bottom]);
  assert(close(off, reset) && close(repeat, grade), name + " reset/repeat");
  assert(mae(off, iris) > 15 && mae(iris, later) > 6, name + " animated material");
  assert(mae(iris, mist) > 12 && mae(grade, reverse) > 12, name + " depth/order");
  assert(mae(lens, grade) > 0.4, name + " pre-lens + FilmLens + post");
  const [red, green] = rgb(moving, 320, 180);
  assert(Math.abs(red - 219) <= 2 && Math.abs(green - 40) <= 2, name + " previous pose");
  assert(mae(moving, still) > 8, name + " object motion");
  assert.deepEqual(rgb(moving, 40, 130), rgb(still, 320, 180), name + " static background");
  assert(rgb(normal, 320, 180)[2] > 245 && rgb(normal, 423, 180)[0] > 133, name + " normal");
  assert(mae(clear, iris) < 0.35, name + " a surface that only shows what is behind it is not seen: " + mae(clear, iris));
  assert(mae(bent, iris) > 2, name + " bent and tinted view");
  reference ??= frames;
  const errors = frames.map((a, i) => mae(a, reference[i]));
  console.log(name, "RGB MAE vs Metal", errors.map(v => v.toFixed(3)).join(" "));
  assert(Math.max(...errors) < (name.startsWith("win") ? 2 : 7), name + " parity");
}
