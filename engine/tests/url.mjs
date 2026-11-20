import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_URL_BYTES, MAX_URLS, createUrlOpener, isAllowedUrl } from "../web/url.js";

function makeFakeWindow() {
  const listeners = new Map();
  const opened = [];
  return {
    opened,
    listeners,
    open(url, target, features) {
      opened.push({ url, target, features });
      return null;
    },
    addEventListener(kind, fn, capture) {
      const list = listeners.get(kind) ?? [];
      list.push({ fn, capture });
      listeners.set(kind, list);
    },
    removeEventListener(kind, fn, capture) {
      const list = listeners.get(kind) ?? [];
      listeners.set(kind, list.filter((entry) => entry.fn !== fn || entry.capture !== capture));
    },
    emit(kind) {
      for (const entry of [...(listeners.get(kind) ?? [])]) entry.fn();
    },
  };
}

test("isAllowedUrl accepts only clean http(s) ASCII URLs within the length limit", () => {
  assert.equal(isAllowedUrl("https://example.com"), true);
  assert.equal(isAllowedUrl("https://example.com/app/123/?a=1&b=2#top"), true);
  assert.equal(isAllowedUrl("http://localhost:8080/play"), true);
  assert.equal(isAllowedUrl("https://" + "a".repeat(MAX_URL_BYTES - 8)), true);

  for (const bad of [
    "",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "data:text/html,hi",
    "mailto:test@example.com",
    "HTTPS://example.com",
    "https://",
    "http://",
    "https:///path",
    "https://?query=1",
    "https://#hash",
    "https://example.com/a b",
    "https://example.com/\n",
    'https://example.com/"x"',
    "https://example.com/<x>",
    "https://example.com/\\x",
    "https://example.com/`x`",
    "https://example.com/日本語",
    "https://" + "a".repeat(MAX_URL_BYTES - 7),
  ]) {
    assert.equal(isAllowedUrl(bad), false, `expected rejected: ${JSON.stringify(bad)}`);
  }
});

test("createUrlOpener opens immediately with active userActivation and validates ids", () => {
  const win = makeFakeWindow();
  const opener = createUrlOpener({
    targetWindow: win,
    navigatorObject: { userActivation: { isActive: true } },
  });
  assert.equal(opener.hasAny(), false);
  opener.register(0, "javascript:alert(1)");
  opener.register(-1, "https://example.com/neg");
  opener.register(MAX_URLS, "https://example.com/over");
  assert.equal(opener.hasAny(), false);

  opener.register(0, "https://example.com/store");
  assert.equal(opener.hasAny(), true);
  assert.equal(opener.get(0), "https://example.com/store");
  assert.equal(opener.get(1), "");

  assert.equal(opener.open(1), false);
  assert.equal(opener.open(0), true);
  assert.deepEqual(win.opened, [
    { url: "https://example.com/store", target: "_blank", features: "noopener,noreferrer" },
  ]);

  // Subsequent pointerup/click must not double-open even though window.open returned null.
  win.emit("pointerup");
  win.emit("click");
  assert.equal(win.opened.length, 1);
  opener.dispose();
});

test("createUrlOpener defers until a gesture when userActivation is inactive, fires once, and expires", () => {
  const win = makeFakeWindow();
  let clock = 1000;
  const opener = createUrlOpener({
    targetWindow: win,
    navigatorObject: { userActivation: { isActive: false } },
    now: () => clock,
    keepMs: 5000,
  });
  opener.register(0, "https://example.com/demo");
  assert.equal(opener.open(0), false);
  assert.equal(win.opened.length, 0);

  clock += 100;
  win.emit("touchend");
  win.emit("pointerup");
  win.emit("click");
  assert.deepEqual(win.opened, [
    { url: "https://example.com/demo", target: "_blank", features: "noopener,noreferrer" },
  ]);

  // Expired pending URL is discarded.
  assert.equal(opener.open(0), false);
  clock += 5001;
  win.emit("click");
  assert.equal(win.opened.length, 1);

  opener.dispose();
  assert.equal(win.listeners.get("click")?.length ?? 0, 0);
});

test("createUrlOpener opens immediately without userActivation API and stays silent in preview mode", () => {
  const legacyWin = makeFakeWindow();
  const legacy = createUrlOpener({ targetWindow: legacyWin, navigatorObject: {} });
  legacy.register(0, "https://example.com/legacy");
  assert.equal(legacy.open(0), true);
  assert.equal(legacyWin.opened.length, 1);
  legacy.dispose();

  const previewWin = makeFakeWindow();
  const preview = createUrlOpener({
    preview: true,
    targetWindow: previewWin,
    navigatorObject: { userActivation: { isActive: true } },
  });
  preview.register(0, "https://example.com/preview");
  assert.equal(preview.hasAny(), true);
  assert.equal(preview.open(0), false);
  assert.equal(previewWin.opened.length, 0);
  assert.equal(previewWin.listeners.size, 0);
});
