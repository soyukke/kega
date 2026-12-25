import { bindKeyboard } from "../web/host.js";
import { createPcmAudio } from "../web/pcm-audio.js";
import { drawOverlay, untint } from "../web/overlay.js";
import { readFileSync } from "node:fs";

const listeners = new Map();
const docListeners = new Map();
const targetWindow = {
  addEventListener(type, fn) {
    listeners.set(type, fn);
  },
  document: {
    hidden: false,
    addEventListener(type, fn) {
      docListeners.set(type, fn);
    },
  },
};

const sent = [];
let released = 0;
bindKeyboard({
  targetWindow,
  editor: { takesKey: () => false },
  isCaptured: () => false,
  stage: {},
  canvas: {},
  layer: {},
  watch: { guard: (_name, fn) => fn },
  unlock: () => {},
  send: (kind, a, b) => sent.push([kind, a, b ?? 0]),
  onRelease: () => {
    released += 1;
  },
});

listeners.get("keydown")({ code: "Digit1", key: "!", shiftKey: true, altKey: false, repeat: false, target: {}, preventDefault() {} });
listeners.get("keyup")({ code: "Digit1", key: "1", shiftKey: false, altKey: false, target: {} });
if (sent.length !== 2 || sent[0][0] !== 1 || sent[0][1] !== 33 || sent[1][0] !== 11 || sent[1][1] !== 33) {
  console.error("audit_high_web: shift+symbol keyup mismatch", sent);
  process.exit(1);
}

sent.length = 0;
listeners.get("keydown")({ code: "KeyW", key: "w", shiftKey: false, altKey: false, repeat: false, target: {}, preventDefault() {} });
listeners.get("blur")();
if (sent.length !== 2 || sent[1][0] !== 11 || sent[1][1] !== 87 || released !== 1) {
  console.error("audit_high_web: blur release failed", sent, released);
  process.exit(1);
}

sent.length = 0;
listeners.get("keydown")({ code: "Space", key: " ", shiftKey: false, altKey: false, repeat: false, target: {}, preventDefault() {} });
targetWindow.document.hidden = true;
docListeners.get("visibilitychange")();
if (sent.length !== 2 || sent[1][0] !== 11 || sent[1][1] !== 32 || released !== 2) {
  console.error("audit_high_web: visibilitychange release failed", sent, released);
  process.exit(1);
}

sent.length = 0;
listeners.get("keydown")({ code: "", key: "!", shiftKey: false, altKey: false, repeat: false, target: {}, preventDefault() {} });
listeners.get("keyup")({ code: "", key: "!", shiftKey: false, altKey: false, target: {} });
listeners.get("blur")();
if (sent.length !== 2 || sent[0][0] !== 1 || sent[0][1] !== 33 || sent[1][0] !== 11 || sent[1][1] !== 33) {
  console.error("audit_high_web: empty event.code virtual keyboard release failed", sent);
  process.exit(1);
}

const pcm = createPcmAudio({
  getOutput: () => ({
    context: {
      state: "running",
      currentTime: 0,
      createBuffer() {
        throw new DOMException("unsupported sample rate", "NotSupportedError");
      },
    },
    destination: {},
  }),
});
if (!pcm.setSlot(0, new Float64Array([0.1, -0.1, 0.2, -0.2]), 192000)) {
  console.error("audit_high_web: pcm setSlot failed");
  process.exit(1);
}
pcm.play(0, 0, false);
if (pcm.isPlaying(0)) {
  console.error("audit_high_web: pcm should stop on createBuffer error");
  process.exit(1);
}

const madeCanvases = [];
globalThis.document = {
  createElement(tag) {
    if (tag !== "canvas") return {};
    const c = {
      width: 0,
      height: 0,
      getContext() {
        return {
          drawImage() {},
          getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w * h) * 4) }),
          putImageData() {},
        };
      },
    };
    madeCanvases.push(c);
    return c;
  },
};
const fakeSource = { width: 8, height: 8, naturalWidth: 8, naturalHeight: 8 };
const fakeG = {
  save() {},
  restore() {},
  translate() {},
  rotate() {},
  scale() {},
  drawImage() {},
  set globalAlpha(_v) {},
  get globalAlpha() { return 1; },
};
for (let k = 1; k <= 40; k += 1) {
  drawOverlay(
    fakeG,
    1280,
    720,
    [{ kind: 8, x: 100, y: 100, w: 50, h: 50, text: 0, color: k, alpha: 1000, align: 1 }],
    new Map(),
    { images: new Map([[0, fakeSource]]) },
  );
}
const alive = madeCanvases.filter((c) => c.width > 0 && c.height > 0).length;
if (alive > 24) {
  console.error("audit_high_web: tinted canvas cache exceeded cap", alive);
  process.exit(1);
}
untint(fakeSource);
const afterUntint = madeCanvases.filter((c) => c.width > 0 && c.height > 0).length;
if (afterUntint !== 0) {
  console.error("audit_high_web: untint did not clear backing stores", afterUntint);
  process.exit(1);
}

const lookSrc = readFileSync(new URL("../web/look.js", import.meta.url), "utf8");
if (!lookSrc.includes("const key = glow !== 0 ||")) {
  console.error("audit_high_web: look.js ember key fix missing");
  process.exit(1);
}

console.log("audit_high_web: ok");
