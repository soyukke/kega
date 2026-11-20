import assert from "node:assert/strict";
import { test } from "node:test";
import { ENGINE_NOTE_MIN, FEATURE_ON_NOTE, createHostNotes, isStageOverlayTarget, isStageSurface } from "../web/host-notes.js";

test("createHostNotes disables feature bit and delivery when no callback or in preview", () => {
  const none = createHostNotes();
  assert.equal(none.enabled, false);
  assert.equal(none.featureBit(), 0);
  none.deliver([{ kind: 1, a: 1, b: 0, c: 0 }]);

  const seen = [];
  const inPreview = createHostNotes({
    onNote: (...args) => seen.push(args),
    preview: true,
    context: () => ({ lang: "ja" }),
  });
  assert.equal(inPreview.enabled, false);
  assert.equal(inPreview.featureBit(), 0);
  inPreview.deliver([{ kind: 1, a: 1, b: 780, c: 220 }]);
  assert.deepEqual(seen, []);
});

test("createHostNotes delivers only game notes (< 1000) in order with live host context", () => {
  const seen = [];
  let lang = "ja";
  let aspect = 1778;
  const stage = { id: "stage" };
  const send = () => {};
  const notes = createHostNotes({
    onNote: (kind, a, b, c, host) => seen.push({ kind, a, b, c, lang: host.lang, aspect: host.aspect, stage: host.stage, send: host.send }),
    preview: false,
    context: () => ({ stage, lang, aspect, send }),
  });
  assert.equal(notes.enabled, true);
  assert.equal(notes.featureBit(), FEATURE_ON_NOTE);

  notes.deliver([
    { kind: 1, a: 1, b: 780, c: 220 },
    { kind: ENGINE_NOTE_MIN, a: 0, b: 0, c: 0 },
    { kind: 1001, a: 0, b: 5, c: 0 },
    { kind: 1010, a: 0, b: 0, c: 0 },
    { kind: 2, a: 42, b: -3, c: 7 },
  ]);
  assert.deepEqual(seen, [
    { kind: 1, a: 1, b: 780, c: 220, lang: "ja", aspect: 1778, stage, send },
    { kind: 2, a: 42, b: -3, c: 7, lang: "ja", aspect: 1778, stage, send },
  ]);

  lang = "en";
  aspect = 1000;
  notes.deliver([{ kind: 1, a: 0, b: 0, c: 0 }]);
  assert.deepEqual(seen[2], { kind: 1, a: 0, b: 0, c: 0, lang: "en", aspect: 1000, stage, send });
});

test("isStageSurface and isStageOverlayTarget separate stage canvases from custom DOM overlays", () => {
  const body = { name: "body" };
  const canvas = { name: "webgl" };
  const layer = { name: "overlay" };
  const cardLink = { name: "a" };
  const stage = {
    name: "stage",
    contains(node) {
      return node === stage || node === canvas || node === layer || node === cardLink;
    },
  };

  assert.equal(isStageSurface(null, stage, canvas, layer), true);
  assert.equal(isStageSurface(stage, stage, canvas, layer), true);
  assert.equal(isStageSurface(canvas, stage, canvas, layer), true);
  assert.equal(isStageSurface(layer, stage, canvas, layer), true);
  assert.equal(isStageSurface(cardLink, stage, canvas, layer), false);

  assert.equal(isStageOverlayTarget(body, stage, canvas, layer), false);
  assert.equal(isStageOverlayTarget(stage, stage, canvas, layer), false);
  assert.equal(isStageOverlayTarget(canvas, stage, canvas, layer), false);
  assert.equal(isStageOverlayTarget(layer, stage, canvas, layer), false);
  assert.equal(isStageOverlayTarget(cardLink, stage, canvas, layer), true);
});
