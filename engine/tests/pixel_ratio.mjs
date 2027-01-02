import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { resolvePixelRatio, resolveSceneRatio } from "../web/host.js";

test("resolvePixelRatio keeps the cap of 2 when maxPixelRatio is not given", () => {
  for (const ratio of [0.5, 1, 1.25, 2, 3, 4]) assert.equal(resolvePixelRatio(ratio), Math.min(ratio, 2));
});

test("resolvePixelRatio follows the device up to maxPixelRatio", () => {
  assert.equal(resolvePixelRatio(3, 3), 3);
  assert.equal(resolvePixelRatio(2, 3), 2);
  assert.equal(resolvePixelRatio(2.625, 3), 2.625);
  assert.equal(resolvePixelRatio(3, 1.5), 1.5);
});

test("resolvePixelRatio clamps maxPixelRatio to 1..4 and ignores values that are not finite numbers", () => {
  assert.equal(resolvePixelRatio(5, 9), 4);
  assert.equal(resolvePixelRatio(3, 0), 1);
  assert.equal(resolvePixelRatio(3, -2), 1);
  for (const cap of [Number.NaN, Number.POSITIVE_INFINITY, null, "3"]) assert.equal(resolvePixelRatio(3, cap), 2);
});

test("resolvePixelRatio falls back to 1 for an unusable devicePixelRatio", () => {
  for (const ratio of [0, -1, Number.NaN, undefined]) assert.equal(resolvePixelRatio(ratio, 3), 1);
});

test("resolveSceneRatio follows the asked ratio between 0.5 and the overlay ratio", () => {
  assert.equal(resolveSceneRatio(1.5, 3), 1.5);
  assert.equal(resolveSceneRatio(9, 3), 3);
  assert.equal(resolveSceneRatio(0, 3), 0.5);
  assert.equal(resolveSceneRatio(0.1, 0.25), 0.25);
});

test("resolveSceneRatio is the overlay ratio when nothing usable is asked", () => {
  for (const asked of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, "2"]) assert.equal(resolveSceneRatio(asked, 2.625), 2.625);
});

test("host.js and look.js read devicePixelRatio only through resolvePixelRatio", () => {
  const source = (name) => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8");
  assert.equal(source("look.js").includes("devicePixelRatio"), false);
  assert.doesNotMatch(source("host.js"), /Math\.min\(\s*(window\.|globalThis\.)?devicePixelRatio\s*,\s*\d/);
});
