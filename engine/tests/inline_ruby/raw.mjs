// 撮った raw を check.mjs で確かめる: node raw.mjs <ruby.raw> <label> [bgra|rgba]
// 2 つ渡して並べる時: node raw.mjs cross <a.raw> <a-order> <b.raw> <b-order>
import { readFileSync } from "node:fs";
import { checkRuby, measureRuby } from "./check.mjs";

function reader(file, order) {
  const bytes = readFileSync(file);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => {
    const k = (y * 1280 + x) * 4;
    return [bytes[k + r], bytes[k + 1], bytes[k + b]];
  };
}

if (process.argv[2] === "cross") {
  const [, , , fileA, orderA, fileB, orderB] = process.argv;
  const a = measureRuby(reader(fileA, orderA), "a");
  const b = measureRuby(reader(fileB, orderB), "b");
  const keys = ["r1CenterRuby", "r1CenterBase", "mixRuby", "wideRuby", "fitRuby", "picRuby"];
  for (const key of keys) {
    for (const prop of ["cx", "cy"]) {
      const diff = Math.abs(a[key][prop] - b[key][prop]);
      if (diff > 5.0) {
        throw new Error(`cross parity ${key}.${prop}: ${a[key][prop].toFixed(1)} vs ${b[key][prop].toFixed(1)} (diff ${diff.toFixed(1)} > 5.0)`);
      }
    }
  }
  console.log("cross parity ok (Mac vs Web ruby positions within 5 px)");
} else {
  const [file, label, order = "bgra"] = process.argv.slice(2);
  console.log(checkRuby(reader(file, order), label));
}
