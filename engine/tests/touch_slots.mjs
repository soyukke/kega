import test from "node:test";
import assert from "node:assert/strict";
import { createTouchSlots } from "../web/host.js";

test("createTouchSlots assigns lowest free slot and reuses released slots", () => {
  const slots = createTouchSlots(4);
  assert.equal(slots.down(10), 0);
  assert.equal(slots.down(20), 1);
  assert.equal(slots.down(10), 0);
  assert.equal(slots.slotOf(20), 1);
  assert.equal(slots.slotOf(99), -1);

  assert.equal(slots.up(10), 0);
  assert.equal(slots.up(10), -1);
  assert.equal(slots.slotOf(10), -1);

  assert.equal(slots.down(30), 0);
  assert.equal(slots.down(40), 2);
  assert.equal(slots.down(50), 3);
  assert.equal(slots.down(60), -1);

  assert.deepEqual(slots.clear(), [0, 1, 2, 3]);
  assert.equal(slots.slotOf(20), -1);
  assert.deepEqual(slots.clear(), []);
  assert.equal(slots.down(70), 0);
});
