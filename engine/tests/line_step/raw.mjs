// raw (1280x720) の絵を check.mjs で測る。
// node raw.mjs check <file> <bgra|rgba> <label>: 1 つの host。
// node raw.mjs cross <fileA> <orderA> <fileB> <orderB> <label>: 2 つの host。
import { readFileSync } from "node:fs";
import { checkSteps, crossSteps, W } from "./check.mjs";

const load = (file, order) => {
  const bytes = readFileSync(file);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => { const k = (y * W + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; };
};
const [mode, ...rest] = process.argv.slice(2);
if (mode === "check") console.log(checkSteps(load(rest[0], rest[1]), rest[2]));
else console.log(crossSteps(load(rest[0], rest[1]), load(rest[2], rest[3]), rest[4]));
