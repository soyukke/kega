import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_STEP_MICROS, createTimeline, parseRecording, serializeRecording } from "../web/dev-recording.js";

test("parseRecording accepts kega play format and signed events", () => {
  const sample = [
    "# kega play compatible",
    "gap 6",
    "event 1 13 0 0",
    "frames 6",
    "shot ignored.png",
    "text",
    "marker start",
    "event 18 0 -750 0",
    "frames 10",
    "event 12 -42 15 0",
    "frames 2",
  ].join("\n");

  const parsed = parseRecording(sample);
  assert.equal(parsed.stepMicros, DEFAULT_STEP_MICROS);
  assert.equal(parsed.totalFrames, 18);
  assert.deepEqual(parsed.eventsByFrame.get(0), [[1, 13, 0, 0]]);
  assert.deepEqual(parsed.eventsByFrame.get(6), [[18, 0, -750, 0]]);
  assert.deepEqual(parsed.eventsByFrame.get(16), [[12, -42, 15, 0]]);
  assert.deepEqual(parsed.markers, [{ frame: 6, label: "start" }]);
});

test("serializeRecording round-trips metadata, negative args, custom dt, and markers", () => {
  const tl = createTimeline();
  tl.setMeta({
    stepMicros: 16667,
    aspect: 1778,
    pixels: [1280, 720],
    lang: "ja",
    save: { 0: 7, 3: -4 },
    open: { theme: 0, text: "RRDD" },
  });
  tl.recordEvent(0, 1, 13, 0, 0);
  for (let f = 0; f < 5; f += 1) tl.advanceFrame(f, 16667);
  tl.addMarker(5, "midpoint");
  tl.recordEvent(5, 18, 1, -1000, 0);
  tl.advanceFrame(5, 20000);
  tl.advanceFrame(6, 16667);

  const text = tl.toText();
  const reparsed = parseRecording(text);
  assert.equal(reparsed.aspect, 1778);
  assert.deepEqual(reparsed.pixels, [1280, 720]);
  assert.equal(reparsed.lang, "ja");
  assert.deepEqual(reparsed.save, { 0: 7, 3: -4 });
  assert.deepEqual(reparsed.open, { theme: 0, text: "RRDD" });
  assert.equal(reparsed.totalFrames, 7);
  assert.deepEqual(reparsed.eventsByFrame.get(0), [[1, 13, 0, 0]]);
  assert.deepEqual(reparsed.eventsByFrame.get(5), [[18, 1, -1000, 0]]);
  assert.equal(reparsed.frameMicros.get(5), 20000);
  assert.deepEqual(reparsed.markers, [{ frame: 5, label: "midpoint" }]);
  assert.equal(serializeRecording(reparsed), text);
});

test("timeline coalesces consecutive pointerMove on same frame and truncates cleanly on takeover", () => {
  const tl = createTimeline(parseRecording("event 1 39 0 0\nframes 4\nmarker late\nevent 1 37 0 0\nframes 6\n"));
  assert.equal(tl.totalFrames, 10);
  tl.truncateAfter(3);
  assert.equal(tl.totalFrames, 3);
  assert.equal(tl.eventsAt(4).length, 0);
  assert.equal(tl.markers.length, 0);

  tl.recordEvent(3, 3, 100, 200, 0);
  tl.recordEvent(3, 3, 150, 220, 0);
  tl.recordEvent(3, 4, 150, 220, 0);
  assert.deepEqual(tl.eventsAt(3), [
    [3, 150, 220, 0],
    [4, 150, 220, 0],
  ]);
});
