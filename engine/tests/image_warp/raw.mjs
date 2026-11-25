// raw (1280x720) の絵を check.mjs で比べる。
// node raw.mjs check <dir> <bgra|rgba> <label>: 1 つの host。
// node raw.mjs studio <dir> <x> <y> <w> <h> <label>: Mac の開発ウィンドウ (舞台の置き場は百万分の 1 画素)。
// node raw.mjs cross <dirA> <orderA> <dirB> <orderB> <label>: 2 つの host。
import { readFileSync } from "node:fs";
import { checkHost, checkStudio, crossHosts, W } from "./check.mjs";

const load = (dir, order) => (name) => {
  const bytes = readFileSync(`${dir}/${name}.raw`);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => { const k = (y * W + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; };
};
const [mode, ...rest] = process.argv.slice(2);
if (mode === "studio") {
  const [x, y, w, h] = rest.slice(1, 5).map((v) => Number(v) / 1000000);
  console.log(checkStudio((name) => load(rest[0], "bgra")(`studio-${name}`), { x, y, w, h }, rest[5]));
} else if (mode === "check") console.log(checkHost(load(rest[0], rest[1]), rest[2]));
else console.log(crossHosts(load(rest[0], rest[1]), load(rest[2], rest[3]), rest[4]));
