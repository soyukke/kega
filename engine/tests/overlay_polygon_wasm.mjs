import assert from "node:assert/strict";
import { loadWasm } from "./wasm.mjs";

const [dist] = process.argv.slice(2);
if (!dist) {
  console.error("usage: node engine/tests/overlay_polygon_wasm.mjs <dist>");
  process.exit(2);
}

const items = [];

const wasm = await loadWasm(dist, {
  draw_overlay: (host, kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW, clipH) => {
    items.push({ kind, key, x, y, w, h, rot, color: color >>> 0, alpha, alpha2, line, line2, stroke: stroke >>> 0, dash, align, text, name, a, b, c, button, shadow: shadow >>> 0, shadowX, shadowY, flip, clipX, clipY, clipW, clipH });
  },
  draw_arg: (host, kind, high, low, negative, extra) => {
    const it = items[items.length - 1];
    if (!it) return;
    const value = (negative ? -1 : 1) * (high * 67108864 + low);
    if (it.kind === 8 || it.kind === 9) {
      it.vertices ??= [];
      if (kind === 5) it.vertices.push({ x: value, y: extra });
      if (kind === 6) Object.assign(it.vertices.at(-1), { u: value / 10000, v: extra / 10000 });
    }
  },
});

assert.equal(wasm.probe_growth(), 1);
const fp = wasm.probe_draw_polygons();
assert.ok(fp !== 0, "fingerprint should be non-zero");
assert.equal(items.length, 2, "expected 2 polygon items");

const p1 = items[0];
assert.equal(p1.kind, 9);
assert.equal(p1.key, 10);
assert.equal(p1.x, 200);
assert.equal(p1.y, 300);
assert.equal(p1.color, 0x3366ff);
assert.equal(p1.alpha, 400);
assert.equal(p1.alpha2, 1000);
assert.equal(p1.line, 35);
assert.equal(p1.stroke, 0xffffff);
assert.equal(p1.rot, 500);
assert.equal(p1.clipX, 150);
assert.equal(p1.clipY, 250);
assert.equal(p1.clipW, 100);
assert.equal(p1.clipH, 100);
assert.deepEqual(p1.vertices, [
  { x: -40, y: -30 },
  { x: 40, y: -30 },
  { x: 40, y: 30 },
  { x: 0, y: 0 },
  { x: -40, y: 30 },
  { x: -20, y: 0 },
]);

const p2 = items[1];
assert.equal(p2.kind, 9);
assert.equal(p2.key, 11);
assert.equal(p2.alpha, 0);
assert.equal(p2.alpha2, 750);
assert.equal(p2.line, 50);
assert.equal(p2.stroke, 0xffaa00);
assert.equal(p2.dash, 12);
assert.equal(p2.vertices.length, 32);
assert.deepEqual(p2.vertices[0], { x: 50, y: 0 });
assert.deepEqual(p2.vertices[8], { x: 0, y: 50 });
assert.deepEqual(p2.vertices[16], { x: -50, y: 0 });
assert.deepEqual(p2.vertices[24], { x: 0, y: -50 });

console.log("overlay-polygon wasm ok");
