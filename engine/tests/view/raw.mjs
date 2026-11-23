// Mac・Windows の shot (BGRA の raw) を check.mjs で確かめる: node raw.mjs <dir> <label> [bgra|rgba]。
import { readFileSync } from "node:fs";
import { checkViews } from "./check.mjs";

const [dir, label, order = "bgra"] = process.argv.slice(2);
const shot = (name) => {
  const bytes = readFileSync(`${dir}/${name}.raw`);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => { const k = (y * 640 + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; };
};
console.log(checkViews(shot, label));
