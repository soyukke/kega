import assert from "node:assert/strict";
import { test } from "node:test";
import { byteInput } from "../web/byte-input.js";
import { HTTP_RESULT, httpInput } from "../web/http-input.js";

const origin = "https://game.example";
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

function setup(t, preview = false) {
  const requests = [];
  const events = [];
  const input = byteInput((kind, id, status, length) => {
    const bytes = new Uint8Array(length);
    const memory = { writeBytes(at, part) { bytes.set(part, at); return part.length; } };
    assert.equal(input.read(memory, 0, 0, length), length);
    events.push({ kind, id, status, bytes: [...bytes] });
  });
  t.mock.method(globalThis, "fetch", (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, options, resolve, reject });
  }));
  const http = httpInput(input.deliver, preview);
  return { requests, events, http };
}

globalThis.document = { baseURI: origin + "/play/" };
globalThis.location = new URL(origin);

test("POST waits for a frame, preserves bytes and IDs, and completes once", async (t) => {
  const { requests, events, http } = setup(t);
  const draft = new TextEncoder().encode('{"text":"🍋"}');
  assert.ok(http.post(81, "turn", draft));
  assert.equal(http.post(81, "turn", draft), false);
  assert.ok(http.post(82, "/turn", draft));
  for (let frame = 0; frame < 60; ++frame) http.drain();
  assert.deepEqual(events, []);
  const first = requests[0];
  assert.equal(first.url.href, origin + "/play/turn");
  assert.deepEqual(first.options.body, draft);
  assert.equal(first.options.method, "POST");
  assert.equal(first.options.mode, "same-origin");
  assert.equal(first.options.redirect, "error");
  assert.equal(first.options.headers["Content-Type"], "application/json");
  requests[1].resolve(new Response(Uint8Array.of(1, 0, 255), { status: 200 }));
  await nextTurn();
  assert.deepEqual(events, []);
  assert.equal(http.post(82, "/turn", draft), false);
  http.drain();
  first.resolve(new Response("retry", { status: 429 }));
  await nextTurn();
  http.drain();
  http.drain();
  assert.deepEqual(events, [
    { kind: HTTP_RESULT, id: 82, status: 200, bytes: [1, 0, 255] },
    { kind: HTTP_RESULT, id: 81, status: 429, bytes: [...new TextEncoder().encode("retry")] },
  ]);
  assert.ok(http.post(81, "/turn", draft));
  requests[2].reject(new TypeError("connection lost"));
  await nextTurn();
  http.drain();
  assert.deepEqual(events.at(-1), { kind: HTTP_RESULT, id: 81, status: 0, bytes: [] });
  assert.deepEqual(requests[2].options.body, draft);
});

test("foreign URLs fail locally and replay discards even late or already queued replies", async (t) => {
  const { requests, events, http } = setup(t);
  http.post(1, "//other.example/api", "{}");
  http.drain();
  assert.deepEqual(events, [{ kind: HTTP_RESULT, id: 1, status: 0, bytes: [] }]);
  assert.equal(requests.length, 0);
  http.post(2, "/api", "{}");
  http.post(3, "/api", "{}");
  requests[0].resolve(new Response("queued"));
  await nextTurn();
  http.setLive(false);
  assert.ok(requests[1].options.signal.aborted);
  assert.equal(http.post(4, "/api", "{}"), false);
  http.setLive(true);
  http.post(3, "/api", "{}");
  requests[1].resolve(new Response("old"));
  requests[2].resolve(new Response(null, { status: 204 }));
  await nextTurn();
  http.drain();
  assert.deepEqual(events.slice(1), [{ kind: HTTP_RESULT, id: 3, status: 204, bytes: [] }]);
});

test("rendering a replay never enables live POST", (t) => {
  const { http, requests } = setup(t, true);
  http.setLive(true);
  assert.equal(http.post(1, "/api", "{}"), false);
  assert.equal(requests.length, 0);
});
