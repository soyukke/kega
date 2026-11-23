// main.kizu の wasm を node で読み、出した overlay を engine/web/overlay.js の brokenText で分け、
// engine/web/font-widths.js の sendWidths で送る幅と区切りを wasm の measure_event に渡したのと同じ行を出す (Mac の出力と比べる)。
import { loadWasm } from "../wasm.mjs";
import { appendRawBytes, brokenText } from "../../web/overlay.js";
import { sendWidths, EVENT_TEXT_WIDTH, EVENT_TEXT_BREAK, templateWidth } from "../../web/font-widths.js";

const [dist] = process.argv.slice(2);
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
  give_text: (host, kp, kl, jp, jl) => words.push(decoder.decode(host.readBytes(jp, jl))),
});
wasm.tables();
wasm.draw();
const out = [];
sendWidths(
  (kind, a, b, c) => {
    if (kind === EVENT_TEXT_BREAK || (kind === EVENT_TEXT_WIDTH && b >= 0)) out.push(`event ${kind} ${a} ${b} ${c}`);
  },
  1,
  words,
  [null],
);
const widest = (text) => Math.max(...text.split("\n").map((line) => templateWidth(null, line)));
for (const it of items) {
  const text = brokenText(words, it, 1);
  out.push(text.replaceAll("\n", "|"));
  out.push(`width ${widest(text)} ${widest(text)} 0 0`);
}
console.log(out.join("\n"));
