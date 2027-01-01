import assert from "node:assert/strict";
import { test } from "node:test";
import { bindKeyboard, bindInputFocus, pressedButton } from "../web/host.js";
import { ENGINE_NOTE_MIN, FEATURE_ON_NOTE, createHostNotes, isStageOverlayTarget, isStageSurface } from "../web/host-notes.js";
import { textInput } from "../web/text-input.js";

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

class FakeNode extends EventTarget {
  constructor(name) {
    super();
    this.name = name;
    this.nodeType = 1;
  }
}

class FakeWindow extends EventTarget {
  constructor() {
    super();
    this.window = this;
  }
}

function makeStrictStage(descendants, { withOwnerDocument = true } = {}) {
  let containsCalls = 0;
  const stage = new FakeNode("stage");
  if (withOwnerDocument) {
    stage.ownerDocument = { defaultView: { Node: FakeNode } };
  }
  stage.contains = (node) => {
    containsCalls += 1;
    if (!(node instanceof FakeNode)) {
      throw new TypeError("Failed to execute 'contains' on 'Node': parameter 1 is not of type 'Node'.");
    }
    return node === stage || descendants.has(node);
  };
  return { stage, getCalls: () => containsCalls };
}

function withGlobalNode(ctor, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, "Node");
  const prev = globalThis.Node;
  if (ctor === undefined) delete globalThis.Node;
  else globalThis.Node = ctor;
  try {
    return fn();
  } finally {
    if (had) globalThis.Node = prev;
    else delete globalThis.Node;
  }
}

test("isStageOverlayTarget returns false without calling stage.contains for window and non-Node targets", () => {
  const fakeWindow = new FakeWindow();
  const nonNodeTarget = new EventTarget();
  const canvas = new FakeNode("webgl");
  const layer = new FakeNode("overlay");
  const overlayButton = new FakeNode("button");
  const body = new FakeNode("body");

  withGlobalNode(FakeNode, () => {
    const { stage, getCalls } = makeStrictStage(new Set([canvas, layer, overlayButton]));
    assert.equal(isStageOverlayTarget(fakeWindow, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(nonNodeTarget, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget({ nodeType: 1 }, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(null, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(undefined, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget("text", stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(stage, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(canvas, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(layer, stage, canvas, layer), false);
    assert.equal(getCalls(), 0);

    assert.equal(isStageOverlayTarget(body, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(overlayButton, stage, canvas, layer), true);
    assert.equal(getCalls(), 2);
  });

  withGlobalNode(undefined, () => {
    const { stage, getCalls } = makeStrictStage(new Set([canvas, layer, overlayButton]), { withOwnerDocument: false });
    assert.equal(isStageOverlayTarget(fakeWindow, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget(nonNodeTarget, stage, canvas, layer), false);
    assert.equal(isStageOverlayTarget({ plain: true }, stage, canvas, layer), false);
    assert.equal(getCalls(), 0);
    assert.equal(isStageOverlayTarget(overlayButton, stage, canvas, layer), true);
    assert.equal(getCalls(), 1);
  });
});

test("host.js bindKeyboard forwards keydown/keyup from window and non-Node EventTarget while isolating stage overlays", () => {
  const fakeWindow = new FakeWindow();
  const nonNodeTarget = new EventTarget();
  const canvas = new FakeNode("webgl");
  const layer = new FakeNode("overlay");
  const overlayButton = new FakeNode("button");
  const body = new FakeNode("body");
  const { stage, getCalls } = makeStrictStage(new Set([canvas, layer, overlayButton]));

  const sent = [];
  let unlocks = 0;
  let captured = false;

  withGlobalNode(FakeNode, () => {
    bindKeyboard({
      targetWindow: fakeWindow,
      editor: textInput(() => {}),
      isCaptured: () => captured,
      stage,
      canvas,
      layer,
      watch: { guard: (_name, fn) => fn },
      unlock: () => {
        unlocks += 1;
      },
      send: (...args) => sent.push(args),
    });

    const keyDown = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), {
      code: "ArrowRight",
      key: "ArrowRight",
      shiftKey: false,
      repeat: false,
    });
    fakeWindow.dispatchEvent(keyDown);
    assert.equal(keyDown.defaultPrevented, true);

    const keyUp = Object.assign(new Event("keyup", { bubbles: true }), {
      code: "ArrowRight",
      key: "ArrowRight",
    });
    fakeWindow.dispatchEvent(keyUp);

    assert.equal(getCalls(), 0);
    assert.equal(unlocks, 1);
    assert.deepEqual(sent, [
      [1, 39, 0],
      [11, 39],
    ]);

    const listeners = new Map();
    const proxyWindow = {
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    };
    const dispatchWithTarget = (type, target, init) => {
      const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init);
      Object.defineProperty(event, "target", { value: target, configurable: true });
      for (const listener of listeners.get(type) ?? []) listener(event);
      return event;
    };

    sent.length = 0;
    bindKeyboard({
      targetWindow: proxyWindow,
      editor: textInput(() => {}),
      isCaptured: () => captured,
      stage,
      canvas,
      layer,
      watch: { guard: (_name, fn) => fn },
      unlock: () => {
        unlocks += 1;
      },
      send: (...args) => sent.push(args),
    });

    dispatchWithTarget("keydown", nonNodeTarget, { code: "KeyA", key: "A", shiftKey: true, repeat: false });
    dispatchWithTarget("keyup", nonNodeTarget, { code: "KeyA", key: "A" });
    assert.equal(getCalls(), 0);
    assert.deepEqual(sent, [
      [1, 65, 1],
      [11, 65],
    ]);

    sent.length = 0;
    dispatchWithTarget("keydown", overlayButton, { code: "Space", key: " ", shiftKey: false, repeat: false });
    dispatchWithTarget("keyup", overlayButton, { code: "Space", key: " " });
    assert.deepEqual(sent, []);

    captured = true;
    dispatchWithTarget("keydown", overlayButton, { code: "Space", key: " ", shiftKey: false, repeat: false });
    dispatchWithTarget("keyup", overlayButton, { code: "Space", key: " " });
    assert.deepEqual(sent, [
      [1, 32, 0],
      [11, 32],
    ]);

    captured = false;
    sent.length = 0;
    dispatchWithTarget("keydown", body, { code: "KeyD", key: "d", shiftKey: false, repeat: false });
    dispatchWithTarget("keyup", body, { code: "KeyD", key: "d" });
    assert.deepEqual(sent, [
      [1, 68, 0],
      [11, 68],
    ]);

    sent.length = 0;
    dispatchWithTarget("keydown", body, { code: "Enter", key: "Enter", shiftKey: false, altKey: true, repeat: false });
    dispatchWithTarget("keydown", body, { code: "Enter", key: "Enter", shiftKey: true, altKey: true, repeat: false });
    dispatchWithTarget("keydown", body, { code: "F11", key: "F11", shiftKey: false, altKey: false, repeat: false });
    assert.deepEqual(sent, [
      [1, 13, 2],
      [1, 13, 3],
    ]);
  });
});

function keyboardHarness(editor = { takesKey: () => false }) {
  const listeners = new Map();
  const sent = [];
  bindKeyboard({
    targetWindow: { addEventListener: (type, fn) => listeners.set(type, fn) },
    editor,
    isCaptured: () => true,
    watch: { guard: (_name, fn) => fn },
    unlock: () => {},
    send: (...args) => sent.push(args),
  });
  const fire = (type, code, key, mods = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, key, repeat: false, ...mods });
    listeners.get(type)(event);
    return event.defaultPrevented;
  };
  return { sent, press: (...args) => fire("keydown", ...args), release: (...args) => fire("keyup", ...args), blur: () => listeners.get("blur")(new Event("blur")) };
}

const taken = (run) => {
  const { sent, ...keys } = keyboardHarness();
  run(keys);
  return sent;
};

test("event_key carries Shift 1, Alt 2, Ctrl 4 and Meta 8, and Delete is key_delete", () => {
  const names = ["shiftKey", "altKey", "ctrlKey", "metaKey"];
  for (let mods = 0; mods < 16; mods++) {
    const held = Object.fromEntries(names.map((name, k) => [name, (mods >> k) % 2 === 1]));
    assert.deepEqual(taken(({ press }) => press("KeyZ", "z", held)), [[1, 90, mods]]);
    assert.deepEqual(taken(({ press }) => press("Delete", "Delete", held)), [[1, 127, mods]]);
  }
  assert.deepEqual(taken(({ press, release }) => {
    press("Delete", "Delete");
    release("Delete", "Delete");
    press("NumpadDecimal", "Delete");
    release("NumpadDecimal", "Delete");
    press("NumpadDecimal", ".");
    press("Period", ".");
    press("Backspace", "Backspace");
  }), [[1, 127, 0], [11, 127], [1, 127, 0], [11, 127], [1, 46, 0], [1, 46, 0], [1, 8, 0]]);
});

test("undo and redo keys stay in the game while other browser shortcuts stay with the browser", () => {
  const { press } = keyboardHarness();
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { metaKey: true, shiftKey: true }]) {
    assert.equal(press("KeyZ", "z", mods), true);
    assert.equal(press("KeyY", "y", mods), true);
    for (const [code, key] of [["KeyC", "c"], ["KeyR", "r"], ["KeyW", "w"], ["KeyL", "l"], ["Digit1", "1"]]) assert.equal(press(code, key, mods), false);
  }
  assert.equal(press("KeyZ", "z"), false);
  const typing = keyboardHarness({ takesKey: () => true });
  assert.equal(typing.press("KeyZ", "z", { ctrlKey: true }), false);
  assert.equal(typing.press("Delete", "Delete"), false);
  assert.deepEqual(typing.sent, []);
});

test("letting go of Meta releases the keys whose keyup macOS browsers never send", () => {
  assert.deepEqual(taken(({ press, release }) => {
    press("KeyW", "w");
    press("KeyZ", "z", { metaKey: true });
    release("MetaLeft", "Meta");
    release("KeyW", "w");
    release("MetaLeft", "Meta");
  }), [[1, 87, 0], [1, 90, 8], [11, 90], [11, 87]]);
  assert.deepEqual(taken(({ press, release }) => {
    press("ShiftLeft", "Shift", { metaKey: true, shiftKey: true });
    press("KeyZ", "z", { metaKey: true, shiftKey: true });
    release("KeyZ", "z", { metaKey: true, shiftKey: true });
    release("MetaLeft", "Meta", { shiftKey: true });
    release("ShiftLeft", "Shift");
  }), [[1, 16, 9], [1, 90, 9], [11, 90], [11, 16]]);
  assert.deepEqual(taken(({ press, release, blur }) => {
    press("KeyZ", "z", { metaKey: true });
    blur();
    release("MetaLeft", "Meta");
  }), [[1, 90, 8], [11, 90]]);
});

test("only the main mouse button presses a button on the stage, as on Mac and Windows", () => {
  assert.deepEqual([0, 1, 2].map((mouseButton) => pressedButton(mouseButton, () => 7)), [7, -1, -1]);
});

test("focus, blur and page visibility deliver a single input edge per transition", () => {
  const browser = new EventTarget();
  const tab = new EventTarget();
  let focused = true;
  tab.hidden = false;
  tab.hasFocus = () => focused;
  const events = [];
  bindInputFocus(browser, tab, (...args) => events.push(args));
  browser.dispatchEvent(new Event("focus"));
  browser.dispatchEvent(new Event("blur"));
  focused = false;
  tab.hidden = true;
  tab.dispatchEvent(new Event("visibilitychange"));
  browser.dispatchEvent(new Event("focus"));
  tab.hidden = false;
  tab.dispatchEvent(new Event("visibilitychange"));
  focused = true;
  browser.dispatchEvent(new Event("focus"));
  browser.dispatchEvent(new Event("focus"));
  tab.hidden = true;
  tab.dispatchEvent(new Event("visibilitychange"));
  tab.hidden = false;
  tab.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(events, [[39, 0, 0, 0], [39, 1, 0, 0], [39, 0, 0, 0], [39, 1, 0, 0]]);
});

test("Backspace never takes the browser back to the previous page, held or not, and still edits a text field", () => {
  const targetWindow = new EventTarget();
  const sent = [];
  const bound = { targetWindow, editor: textInput(() => {}), isCaptured: () => false, stage: {}, canvas: {}, layer: {}, watch: { guard: (_name, fn) => fn }, unlock: () => {}, send: (...args) => sent.push(args) };
  bindKeyboard(bound);
  const press = (target, repeat) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { code: "Backspace", key: "Backspace", repeat });
    Object.defineProperty(event, "target", { value: target });
    targetWindow.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(press({ tagName: "BODY" }, false), true);
  assert.equal(press({ tagName: "BODY" }, true), true);
  assert.deepEqual(sent, [[1, 8, 0]]);
  for (const field of [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "DIV", isContentEditable: true }]) assert.equal(press(field, false), false);
});
