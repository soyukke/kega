import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createViews, VIEW_IMAGE_BASE } from "../web/view.js";
import { createPhotos, NOTE_PHOTO, PHOTO_FAILED } from "../web/photo.js";
import { decodeSubmitFrame } from "../web/host.js";

const threeRoot = new URL("../web/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "three") {
      return { url: new URL("build/three.module.js", threeRoot).href, shortCircuit: true };
    }
    if (specifier.startsWith("three/addons/")) {
      return { url: new URL(`examples/jsm/${specifier.slice("three/addons/".length)}`, threeRoot).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { disposeBatchSource } = await import("../web/look.js");

let drawCalls = 0;
const makeCanvas = (width, height) => ({
  width,
  height,
  getContext: () => ({
    drawImage: () => {
      drawCalls += 1;
      throw new Error("drawImage must not be called for 0x0");
    },
  }),
});

const views = createViews({ makeCanvas });
let renderCalls = 0;
views.take(
  [{ slot: 0, eye: [0, 0, 5000], target: [0, 0, 0], fov: 1000, width: 160, height: 90 }],
  { aim: () => {}, render: () => { renderCalls += 1; }, source: { width: 0, height: 0 } },
);
if (renderCalls !== 0 || drawCalls !== 0 || views.picture(VIEW_IMAGE_BASE) !== null) {
  console.error("audit_critical_web: view 0x0 guard failed");
  process.exit(1);
}

const photos = createPhotos({ makeCanvas });
const res = photos.take({ width: 0, height: 0 }, [{ kind: NOTE_PHOTO, a: 0, b: 160, c: 90 }]);
if (drawCalls !== 0 || res.length !== 1 || res[0][1] !== PHOTO_FAILED) {
  console.error("audit_critical_web: photo 0x0 guard failed", res);
  process.exit(1);
}

function makeSubmitCtx() {
  const state = {
    usedSubmitFrame: false,
    ovH1: 0,
    ovH2: 0,
    ovH3: 0,
    ovH4: 0,
    ovWordLen: 0,
    resetCount: 0,
    playSoundCalls: 0,
    camera: null,
    cursor: 0,
    cursorPicture: null,
    grid: 0,
    textCell: 0,
    notes: [],
  };
  const ctx = {
    boxes: [],
    lights: [],
    meshes: [],
    bursts: [],
    puffs: [],
    waters: [],
    waterRipples: [],
    waterObstacles: [],
    shockwaves: [],
    shaderRows: [[], [], []],
    contacts: [],
    shafts: [],
    motes: [],
    coats: new Map(),
    sways: new Map(),
    viewList: [],
    overlay: [],
    layerVolumesBuf: [0, 0, 0, 0, 0, 0, 0, 0],
    reset() {
      state.resetCount += 1;
      state.usedSubmitFrame = false;
      state.ovH1 = 0;
      state.ovH2 = 0;
      state.ovH3 = 0;
      state.ovH4 = 0;
      state.ovWordLen = 0;
      ctx.boxes.length = 0;
      ctx.lights.length = 0;
      ctx.meshes.length = 0;
      ctx.bursts.length = 0;
      ctx.puffs.length = 0;
      ctx.waters.length = 0;
      ctx.waterRipples.length = 0;
      ctx.waterObstacles.length = 0;
      ctx.shockwaves.length = 0;
      for (const rows of ctx.shaderRows) rows.length = 0;
      ctx.contacts.length = 0;
      ctx.shafts.length = 0;
      ctx.motes.length = 0;
      ctx.coats.clear();
      ctx.sways.clear();
      ctx.viewList.length = 0;
      ctx.overlay.length = 0;
      state.notes.length = 0;
    },
    placeModel() {},
    markModel() {},
    addOverlayArg() {},
    onShapesLost() {},
    onMeshesLost() {},
    onAurasLost() {},
    onMorphsLost() {},
    onBurstsLost() {},
    onShadersLost() {},
    setEnv() {},
    setSky() {},
    setClouds() {},
    setFog() {},
    setSun(v) { state.sun = v; },
    setOptics() {},
    setResonance() {},
    setFilmLens() {},
    setCamera(v) { state.camera = v; },
    setGrid(v) { state.grid = v; },
    setTextCell(v) { state.textCell = v; },
    setCursor(v) { state.cursor = v; },
    setCursorPicture(v) { state.cursorPicture = v; },
    setOverlayHash(h1, h2, h3, h4, len) {
      state.ovH1 = h1;
      state.ovH2 = h2;
      state.ovH3 = h3;
      state.ovH4 = h4;
      state.ovWordLen = len;
    },
    setUsedSubmitFrame(v) { state.usedSubmitFrame = v; },
    onPlaySound() { state.playSoundCalls += 1; },
    onMusic() {},
    onLayerVolumes() {},
    onWatchMusic() {},
    onSoundSpeed() {},
    onLoop() {},
    onNote(kind, a, b, c) { state.notes.push({ kind, a, b, c }); },
  };
  return { ctx, state };
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    console.error(`audit_critical_web: ${label} expected ${expected}, got ${actual}`);
    process.exit(1);
  }
}

{
  const { ctx, state } = makeSubmitCtx();
  const mem = new Int32Array(32);
  assertEq(decodeSubmitFrame(mem, 0, 0, ctx), 1, "probe");
  assertEq(state.usedSubmitFrame, false, "probe must not set usedSubmitFrame");
  assertEq(decodeSubmitFrame(mem, 1, 2, ctx), 0, "unaligned ptr 1");
  assertEq(decodeSubmitFrame(mem, 2, 2, ctx), 0, "unaligned ptr 2");
  assertEq(decodeSubmitFrame(mem, 3, 2, ctx), 0, "unaligned ptr 3");
  assertEq(decodeSubmitFrame(mem, 4, -1, ctx), 0, "negative words");
  assertEq(decodeSubmitFrame(mem, 4, 1.5, ctx), 0, "fractional words");
  assertEq(decodeSubmitFrame(mem, 4, Number.NaN, ctx), 0, "NaN words");
  assertEq(decodeSubmitFrame(mem, 0, 33, ctx), 0, "words past view");
  assertEq(decodeSubmitFrame(mem, 4, 32, ctx), 0, "offset + words past view");
  assertEq(decodeSubmitFrame(mem, -4, 1, ctx), 0, "negative ptr overflow");
  assertEq(state.usedSubmitFrame, false, "invalid calls must not set usedSubmitFrame");
}

{
  const { ctx, state } = makeSubmitCtx();
  const zeroStride = new Int32Array([21, 0, 1, 0]);
  assertEq(decodeSubmitFrame(zeroStride, 0, zeroStride.length, ctx), 0, "op 21 stride=0");
  assertEq(state.usedSubmitFrame, false, "op 21 stride=0 usedSubmitFrame");
  const negStride = new Int32Array([21, 0, 1, -4]);
  assertEq(decodeSubmitFrame(negStride, 0, negStride.length, ctx), 0, "op 21 stride<0");
  const tinyStride = new Int32Array([21, 7, 1, 2, 0, 0]);
  assertEq(decodeSubmitFrame(tinyStride, 0, tinyStride.length, ctx), 0, "op 21 kind 7 tiny stride");
  const unknownOp = new Int32Array([999]);
  assertEq(decodeSubmitFrame(unknownOp, 0, unknownOp.length, ctx), 0, "unknown op");
}

{
  const { ctx, state } = makeSubmitCtx();
  const truncatedSound = new Int32Array([25, 1, 0, 1000, 1000, 0, 0, 0]);
  assertEq(decodeSubmitFrame(truncatedSound, 0, truncatedSound.length, ctx), 0, "op 25 truncated");
  assertEq(state.playSoundCalls, 0, "op 25 truncated must not play sound");
}

{
  const { ctx, state } = makeSubmitCtx();
  const partialThenTruncated = new Int32Array([
    2, 1, 0, 10, 20, 30, 100, 200, 300, 0, 0, 0, 0xffffff, 1, 0, 1000,
    24, 0, 0, 0,
    22, 1, 2, 3,
  ]);
  assertEq(decodeSubmitFrame(partialThenTruncated, 0, partialThenTruncated.length, ctx), 0, "truncated frame returns 0");
  assertEq(ctx.boxes.length, 0, "truncated frame clears boxes");
  assertEq(state.ovWordLen, 0, "truncated frame clears ovWordLen");
  assertEq(state.ovH1, 0, "truncated frame clears ovH1");
  assertEq(state.usedSubmitFrame, false, "truncated frame leaves usedSubmitFrame false");
  assertEq(state.resetCount, 1, "truncated frame called reset");
  ctx.boxes.push({ x: 1, y: 2, z: 3 });
  assertEq(ctx.boxes.length, 1, "fallback emit works cleanly after reset");
}

{
  const { ctx, state } = makeSubmitCtx();
  const valid = new Int32Array([
    2, 1, 0, 10, 20, 30, 100, 200, 300, 0, 0, 0, 0x112233, 1, 0, 1000,
    22, 0, 1000, 5000, 0, 0, 0, 1000,
    24, 0, 0, 0,
    26, 2, -1, 0, 0, 1,
    27, 1, 1001, 5, 6, 7,
  ]);
  assertEq(decodeSubmitFrame(valid, 0, valid.length, ctx), 1, "valid frame returns 1");
  assertEq(ctx.boxes.length, 1, "valid frame decoded box");
  assertEq(state.usedSubmitFrame, true, "valid frame sets usedSubmitFrame");
  assertEq(state.ovWordLen, 3, "valid frame recorded overlay words");
  assertEq(state.cursor, 2, "valid frame decoded cursor");
  assertEq(state.notes.length, 1, "valid frame decoded note");
}

{
  const { ctx, state } = makeSubmitCtx();
  const sun = new Int32Array([28, -3000000, 250000000, 500000]);
  assertEq(decodeSubmitFrame(sun, 0, sun.length, ctx), 1, "op 28 sun");
  assertEq([state.sun.elevation, state.sun.azimuth, state.sun.fade].join(), "-3000000,250000000,500000", "op 28 values");
  assertEq(decodeSubmitFrame(sun, 0, sun.length - 1, makeSubmitCtx().ctx), 0, "op 28 truncated");
}

{
  const { ctx } = makeSubmitCtx();
  const packed = new Int32Array([7, 3, ...Array(54).fill(0), 21, 16, 1, 4, 1, 3, 250, 1500]);
  assertEq(decodeSubmitFrame(packed, 0, packed.length, ctx), 1, "mesh fade range");
  assertEq(ctx.meshes[0].nearFade, undefined, "mesh before the range");
  assertEq(ctx.meshes[1].nearFade[0], 0.25, "hidden distance in metres");
  assertEq(ctx.meshes[2].nearFade[1], 1.5, "opaque distance in metres");
  for (const row of [[-1, 1, 0, 1], [0, 4, 0, 1], [1, 1, 0, 1], [0, 1, 4, 4]]) {
    const invalid = new Int32Array([7, 3, ...Array(54).fill(0), 21, 16, 1, 4, ...row]);
    assertEq(decodeSubmitFrame(invalid, 0, invalid.length, makeSubmitCtx().ctx), 0, "invalid mesh fade range");
  }
}

{
  const batchSources = [];
  const meshBatchPools = new Map();
  const meshBatchUsed = new Map();
  const removed = [];
  const disposedObjects = [];
  const disposedMaterials = [];
  const fakeScene = { remove(obj) { removed.push(obj); } };
  const source = { id: "mesh-source" };
  const objA = { name: "a", dispose() { disposedObjects.push("a"); } };
  const objB = { name: "b", dispose() { disposedObjects.push("b"); } };
  const mat1 = { dispose() { disposedMaterials.push("m1"); } };
  const mat2 = { dispose() { disposedMaterials.push("m2"); } };
  batchSources[3] = source;
  meshBatchPools.set(source, [
    { object: objA, materials: [{ material: mat1 }, { material: mat2 }] },
    { object: objB, materials: null },
  ]);
  meshBatchUsed.set(source, 2);
  disposeBatchSource(batchSources, meshBatchPools, meshBatchUsed, fakeScene, 3);
  assertEq(batchSources[3], undefined, "dropBatchSource clears batchSources slot");
  assertEq(meshBatchPools.has(source), false, "dropBatchSource deletes pool");
  assertEq(meshBatchUsed.has(source), false, "dropBatchSource deletes used count");
  assertEq(removed.length, 2, "dropBatchSource removes all pooled objects");
  assertEq(disposedObjects.join(","), "a,b", "dropBatchSource disposes all objects");
  assertEq(disposedMaterials.join(","), "m1,m2", "dropBatchSource disposes all materials");
}

{
  const lookSrc = readFileSync(new URL("../web/look.js", import.meta.url), "utf8");
  const dropCalls = lookSrc.match(/dropBatchSource\(id\)/g) ?? [];
  if (dropCalls.length < 3) {
    console.error("audit_critical_web: expected dropBatchSource(id) in loadMesh/addMesh/updateMeshVertices", dropCalls.length);
    process.exit(1);
  }
  if (lookSrc.includes("SRGB_LUT[channel & 255]") || lookSrc.includes("SRGB_LUT[c & 255]")) {
    console.error("audit_critical_web: un-clamped SRGB_LUT indexing remains in look.js");
    process.exit(1);
  }
  if (!lookSrc.includes("finally {\n        opticsPass.depthReady = false;")) {
    console.error("audit_critical_web: composer.render() try/finally depthReady reset missing");
    process.exit(1);
  }
}

console.log("audit_critical_web: ok");
