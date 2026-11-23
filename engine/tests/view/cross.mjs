// host どうしで同じ絵か: node cross.mjs <基準の dir> <基準の並び> <比べる dir> <並び> <label>。
// 2 つ目のカメラの枠の中の差 (shown・moved) が、主の絵どうしの差 (base) より大きく離れないこと。
import { readFileSync } from "node:fs";

const [aDir, aOrder, bDir, bOrder, label] = process.argv.slice(2);
const load = (dir, order, name) => {
  const bytes = readFileSync(`${dir}/${name}.raw`);
  const [r, b] = order === "rgba" ? [0, 2] : [2, 0];
  return (x, y) => { const k = (y * 640 + x) * 4; return [bytes[k + r], bytes[k + 1], bytes[k + b]]; };
};
const mean = (name, x0, y0, x1, y1) => {
  const p = load(aDir, aOrder, name), q = load(bDir, bOrder, name);
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const s = p(x, y), t = q(x, y);
    sum += Math.max(Math.abs(s[0] - t[0]), Math.abs(s[1] - t[1]), Math.abs(s[2] - t[2]));
    count += 1;
  }
  return sum / count;
};
const main = mean("base", 0, 0, 640, 360);
const lines = [`${label}: main ${main.toFixed(2)}`];
for (const name of ["shown", "moved"]) {
  const inside = mean(name, 420, 40, 590, 165);
  lines.push(`${name} view ${inside.toFixed(2)}`);
  if (inside > main + 3) throw new Error(`${label}: ${name} view differs by ${inside.toFixed(2)} (main pictures differ by ${main.toFixed(2)})`);
}
console.log(lines.join(", "));
