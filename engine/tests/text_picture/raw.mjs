// raw (1280x720) の絵を check.mjs で比べる。
// node raw.mjs check <dir> <bgra|rgba> <label>: 1 つの host の pic と vec。
// node raw.mjs cross <dirA> <orderA> <dirB> <orderB> <label>: 2 つの host。
import { readFileSync } from "node:fs";
import { checkPictures, crossPictures, W } from "./check.mjs";

const load = (dir, order) => (name) => {
  const bytes = readFileSync(`${dir}/${name}.raw`);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => { const k = (y * W + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; };
};
const [mode, ...rest] = process.argv.slice(2);
if (mode === "check") console.log(checkPictures(load(rest[0], rest[1]), rest[2]));
else console.log(crossPictures(load(rest[0], rest[1]), load(rest[2], rest[3]), rest[4]));
