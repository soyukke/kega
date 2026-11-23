// 撮った raw を check.mjs で確かめる: node raw.mjs <icons.raw> <label> [bgra|rgba]。
import { readFileSync } from "node:fs";
import { checkIcons } from "./check.mjs";

const [file, label, order = "bgra"] = process.argv.slice(2);
const bytes = readFileSync(file);
const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
console.log(checkIcons((x, y) => { const k = (y * 1280 + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; }, label));
