// main.kizu の wasm を node で読み、engine/web/font-widths.js の sendWidths で送った幅と並びで wasm の measure_lines を数え、
// engine/web/overlay.js の countedLines で同じ字を行に分けて、Mac の出力と同じ形の行を出す。
import { loadWasm } from "../wasm.mjs";
import { appendRawBytes, countedLines } from "../../web/overlay.js";
import { readMetrics, sendWidths } from "../../web/font-widths.js";
import { readFileSync } from "node:fs";

const [dist, font] = process.argv.slice(2);
const metrics = [font ? readMetrics(new Uint8Array(readFileSync(font))) : null];
const decoder = new TextDecoder();
const items = [];
const words = [];
const wasm = await loadWasm(dist, {
  draw_overlay: (host, kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW, clipH) => {
    const item = { kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW, clipH };
    if (kind === 4 && text === -1 && name === -2) item.rawBytes = [];
    items.push(item);
  },
  draw_arg: (host, kind, high, low, negative, extra) => {
    const it = items[items.length - 1];
    const value = (negative ? -1 : 1) * (high * 67108864 + low);
    if (kind === 7) return appendRawBytes(it, value, extra);
    it.args ??= [];
    if (kind === 4) it.args.at(-1)?.chunks.push(value);
    else it.args.push({ kind, value, extra, chunks: [] });
  },
  draw_font: (host, font) => {
    items[items.length - 1].font = font;
  },
  give_text: (host, kp, kl, jp, jl) => words.push(decoder.decode(host.readBytes(jp, jl))),
});
wasm.tables();
const at = wasm.widths_new();
sendWidths((kind, a, b, c) => wasm.measure(at, kind, a, b, c), 1, words, metrics, [], () => 0);
wasm.draw_lines();
const style = { metrics, imageNames: [], iconRatio: () => 0 };
const out = [];
items.forEach((it, i) => {
  if (it.kind !== 4) return;
  const lines = countedLines(words, it, 1, style);
  out.push(`lines ${it.key} ${wasm.counted(at, i)}${lines.map((l) => `|${l}`).join("")}`);
});
console.log(out.join("\n"));
