// Mac・Windows の shot (BGRA の raw) を check.mjs で比べる: node raw.mjs <dir> <label> (dir に base.raw と lit.raw)。
import { readFileSync } from "node:fs";
import { checkBlend } from "./check.mjs";

const pixels = (path, width = 640) => {
  const bytes = readFileSync(path);
  return (x, y) => { const k = (y * width + x) * 4; return [bytes[k + 2], bytes[k + 1], bytes[k]]; };
};
const [dir, label] = process.argv.slice(2);
console.log(checkBlend(pixels(`${dir}/base.raw`), pixels(`${dir}/lit.raw`), label));
