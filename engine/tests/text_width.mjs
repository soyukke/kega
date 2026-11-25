// engine/web/font-widths.js で text_width.py の文言を測り、kizu の text_width.kizu と同じ形の行を出す。
// 使い方: node engine/tests/text_width.mjs <書体 | -> <文言 (0 で区切る)> <絵の縦横比の JSON>
//         node engine/tests/text_width.mjs drawn <書体> <文言 (0 で区切る)>  (Web の埋め方で埋めた文言の幅。text_width.kizu の drawn と同じ値を埋める)
import { readFileSync } from "node:fs";
//         node engine/tests/text_width.mjs many <書体> <文言の数>  (sendWidths が送る event。text_width.kizu の many と同じ文言)
//         node engine/tests/text_width.mjs crowded <書体 1> <書体 2> <書体 3> <文言の数>  (3 つの書体で、text_width.kizu の crowded と同じ文言)
import { charWidth, readMetrics, sendWidths, shapeEvents, templateShape, templateWidth } from "../web/font-widths.js";
import { fillText } from "../web/overlay.js";

if (process.argv[2] === "many") {
  const metrics = readMetrics(new Uint8Array(readFileSync(process.argv[3])));
  const count = Number(process.argv[4]);
  const text = (id) => ([5, 2000, 2050].includes(id) ? "ABC {0} AVA" : [2010, 2060, 4000].includes(id) ? "Alpha beta, gamma {0}" : id === 4095 ? "Last" : "");
  const byId = Array.from({ length: count }, (_, id) => text(id));
  const lines = [];
  const warn = console.warn;
  console.warn = (message) => lines.push(`warn ${message}`);
  sendWidths((kind, a, b, c) => lines.push(`event ${kind} ${a} ${BigInt(b) * 4294967296n + BigInt(c)}`), 1, byId, [metrics]);
  console.warn = warn;
  console.log(lines.join("\n"));
  process.exit(0);
}

if (process.argv[2] === "crowded") {
  const metrics = process.argv.slice(3, 6).map((path) => readMetrics(new Uint8Array(readFileSync(path))));
  const count = Number(process.argv[6]);
  const text = (id) => (id % 8 === 2 ? "Alpha beta, gamma {0}" : ["{0}", "{0} pts", "{0}個", "Plain"][id % 4]);
  const lines = [];
  sendWidths((kind, a, b, c) => lines.push(`event ${kind} ${a} ${BigInt(b) * 4294967296n + BigInt(c)}`), 1, Array.from({ length: count }, (_, id) => text(id)), metrics);
  await new Promise((done) => process.stdout.write(lines.join("\n") + "\n", done));
  process.exit(0);
}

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
