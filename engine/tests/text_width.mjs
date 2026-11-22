// engine/web/font-widths.js で text_width.py の文言を測り、kizu の text_width.kizu と同じ形の行を出す。
// 使い方: node engine/tests/text_width.mjs <書体 | -> <文言 (0 で区切る)> <絵の縦横比の JSON>
import { readFileSync } from "node:fs";
import { charWidth, readMetrics, templateShape, templateWidth } from "../web/font-widths.js";

const [fontPath, templatesPath, iconsJson] = process.argv.slice(2);
const metrics = fontPath === "-" ? null : readMetrics(new Uint8Array(readFileSync(fontPath)));
if (fontPath !== "-" && !metrics) {
  console.error("text-width: font not read");
  process.exit(1);
}
const ratios = JSON.parse(iconsJson ?? "{}");
const names = ["star.png", "wide.png"];
const icons = (id) => ratios[id] ?? 0;
const templates = new TextDecoder().decode(readFileSync(templatesPath)).split("\0");
const lines = [];
for (let code = 32; code < 128; code += 1) lines.push(`char ${code} ${charWidth(metrics, code)} 0`);
templates.forEach((template, id) => {
  if (!template) return;
  lines.push(`text ${id} ${templateWidth(metrics, template, names, icons)} 0`);
  const [first, second, found] = templateShape(template);
  if (found > 0) lines.push(`shape ${id} ${first} ${second}`);
});
console.log(lines.join("\n"));
