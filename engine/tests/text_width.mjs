// engine/web/font-widths.js で text_width.py の文言を測り、kizu の text_width.kizu と同じ形の行を出す。
// 使い方: node engine/tests/text_width.mjs <書体 | -> <文言 (0 で区切る)> <絵の縦横比の JSON>
//         node engine/tests/text_width.mjs drawn <書体> <文言 (0 で区切る)>  (Web の埋め方で埋めた文言の幅。text_width.kizu の drawn と同じ値を埋める)
import { readFileSync } from "node:fs";
import { charWidth, readMetrics, shapeEvents, templateShape, templateWidth } from "../web/font-widths.js";
import { fillText } from "../web/overlay.js";

const drawn = process.argv[2] === "drawn";
const [fontPath, templatesPath, iconsJson] = process.argv.slice(drawn ? 3 : 2);
const metrics = fontPath === "-" ? null : readMetrics(new Uint8Array(readFileSync(fontPath)));
if (fontPath !== "-" && !metrics) {
  console.error("text-width: font not read");
  process.exit(1);
}
const templates = new TextDecoder().decode(readFileSync(templatesPath)).split("\0");
const lines = [];
if (drawn) {
  const args = [2026, 11, 23, 9, 5].map((value) => ({ kind: 1, value, extra: 0 }));
  for (let id = 0; id < 3; id += 1) {
    const filled = fillText(templates, { text: id, name: 3, args, a: 0, b: 0, c: 0 }, 1);
    lines.push(`drawn ${id} ${templateWidth(metrics, filled)}`);
  }
} else {
  const ratios = JSON.parse(iconsJson ?? "{}");
  const names = ["star.png", "wide.png"];
  const icons = (id) => ratios[id] ?? 0;
  for (let code = 32; code < 128; code += 1) lines.push(`char ${code} ${charWidth(metrics, code)} 0`);
  templates.forEach((template, id) => {
    if (!template) return;
    lines.push(`text ${id} ${templateWidth(metrics, template, names, icons)} 0`);
    for (const [b, c] of shapeEvents(templateShape(template))) lines.push(`shape ${id} ${b} ${c}`);
  });
}
console.log(lines.join("\n"));
