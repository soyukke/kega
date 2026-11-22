import assert from "node:assert/strict";
import { loadWasm } from "./wasm.mjs";
import { appendRawBytes, fillText } from "../web/overlay.js";

const [dist] = process.argv.slice(2);
if (!dist) {
  console.error("usage: node engine/tests/raw_text_wasm.mjs <dist>");
  process.exit(2);
}

const items = [];

const wasm = await loadWasm(dist, {
  draw_overlay: (host, kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW, clipH) => {
    const item = { kind, key, x, y, w, h, rot, color: color >>> 0, alpha, alpha2, line, line2, stroke: stroke >>> 0, dash, align, text, name, a, b, c, button, shadow: shadow >>> 0, shadowX, shadowY, flip, clipX, clipY, clipW, clipH };
    if (kind === 4 && text === -1 && name === -2) item.rawBytes = [];
    items.push(item);
  },
  draw_arg: (host, kind, high, low, negative, extra) => {
    const it = items[items.length - 1];
    if (!it) return;
    const value = (negative ? -1 : 1) * (high * 67108864 + low);
    if (kind === 7) appendRawBytes(it, value, extra);
  },
});

const fp = wasm.probe_draw_raw();
assert.ok(fp !== 0, "fingerprint should be non-zero");
assert.equal(items.length, 4, "expected 4 overlay items");

const byId = ["Score: {0}"];
assert.equal(items[0].rawBytes, undefined, "normal text must not set rawBytes");
assert.equal(fillText(byId, items[0]), "Score: 99");

assert.equal(fillText(byId, items[1]), "Track 01: Piano");
assert.equal(items[1].align, 0);
assert.equal(items[1].w, 300);
assert.equal(items[1].shadowX, 20);
assert.equal(items[1].shadowY, 20);
assert.equal(items[1].clipX, 90);
assert.equal(items[1].clipY, 180);
assert.equal(items[1].clipW, 200);
assert.equal(items[1].clipH, 40);
assert.equal(items[1].button, 41);

assert.equal(fillText(byId, items[2]), "トラック01: {0} {name}");
assert.equal(items[2].dash, 1);
assert.equal(items[2].w, 240);
assert.equal(items[2].rot, 250);

assert.equal(fillText(byId, items[3]), "");

console.log("raw-text wasm ok");
