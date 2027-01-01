import test from "node:test";
import assert from "node:assert/strict";
import { createPointerKind } from "../web/host.js";

const POINTER_KIND = 23;

function open(answers) {
  const sent = [];
  const pointer = createPointerKind((query) => ({ matches: answers.includes(query) }), (kind, a) => sent.push([kind, a]));
  return { pointer, sent };
}

test("a device whose main pointer is a finger is told before any event, and a finger is not told again", () => {
  const { pointer, sent } = open(["(hover: none)", "(pointer: coarse)"]);
  pointer.open();
  assert.deepEqual(sent, [[POINTER_KIND, 1]]);
  pointer.hear({ pointerType: "touch" });
  assert.deepEqual(sent, [[POINTER_KIND, 1]]);
  pointer.hear({ pointerType: "mouse" });
  pointer.hear({ pointerType: "mouse" });
  pointer.hear({ pointerType: "pen" });
  pointer.hear({ pointerType: "touch" });
  assert.deepEqual(sent.slice(1), [[POINTER_KIND, 0], [POINTER_KIND, 2], [POINTER_KIND, 1]]);
});

test("other devices are told nothing until the first event", () => {
  for (const answers of [[], ["(hover: none)"], ["(pointer: coarse)"]]) {
    const { pointer, sent } = open(answers);
    pointer.open();
    assert.deepEqual(sent, []);
    pointer.hear({ pointerType: "mouse" });
    pointer.hear({ pointerType: "mouse" });
    assert.deepEqual(sent, [[POINTER_KIND, 0]]);
  }
});

test("a new App is told the kind again by the next event", () => {
  const { pointer, sent } = open(["(hover: none)", "(pointer: coarse)"]);
  pointer.open();
  pointer.forget();
  pointer.hear({ pointerType: "touch" });
  assert.deepEqual(sent, [[POINTER_KIND, 1], [POINTER_KIND, 1]]);
});
