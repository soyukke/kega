import * as THREE from "three";
import { instantiateKizu } from "./dist/app.mjs";

const query = new URLSearchParams(location.search);
const { createLook, patterned } = await import(`./${query.get("look")}.js`);
const LIGHT = Number(query.get("light"));
const W = 480;
const H = 270;
const M = 0.001;
const MODELS = ["crate", "pair", "shared", "nest", "glass", "bend", "leaf", "sided", "rich"];
const [CRATE, PAIR, SHARED, NEST, GLASS, , LEAF, SIDED, RICH, SOLID, GRAIN, SHEET, SLOTS] = Array(13).keys();
const LATE = 13;
const LATE_MODEL = 14;
const [BLOCK, BALL, CYLINDER, RING] = [0, 1, 2, 3];
const COLORS = [0xffffff, 0xffffff, 0xffffff, 0xff4040, 0x40c040, 0x4060ff, 0xffc030, 0x8040c0];
const NONE = {
  meshes: 0, shapes: 0, spots: 0, points: 0, wide: 4, ids: null, mirror: false, turn: 0, bare: 0.3, glow: 0.1,
  morph: 0, coat: 0, sway: 0, clip: 0, melt: 0, aura: 0, previous: 0, forms: [BALL, CYLINDER, RING, RING, BLOCK], kinds: [0, 0, 1, 3],
  surface: 0.3, clear: 0, add: 0, resonance: 0, stream: false, renew: false, motion: false, lateRelay: false, strictLoose: false,
};
const KINDS = [0, 1, 2, 3, 16, 17, 18];
const DRESSED = { meshes: 140, morph: 0.15, coat: 0.08, sway: 0.1, clip: 0.05, melt: 0.05, aura: 0.08, mirror: true, bare: 0.5 };
const EVERYTHING = {
  meshes: 120, shapes: 120, spots: 3, points: 2, morph: 0.05, coat: 0.05, sway: 0.05, clip: 0.03, aura: 0.05,
  mirror: true, clear: 0.05, add: 0.05, kinds: KINDS, stream: true,
};
const SCENES = {
  shapes: { shapes: 220 },
  rings: { shapes: 260, forms: [RING], surface: 0, wide: 5 },
  materials: { shapes: 200, clear: 0.15, add: 0.1, coat: 0.08, sway: 0.08, kinds: KINDS },
  models: { meshes: 160, ids: [CRATE, PAIR, SIDED, SOLID] },
  bare: { meshes: 160, ids: [CRATE, PAIR, SHARED, SOLID], bare: 1, glow: 0 },
  mirrored: { meshes: 160, ids: [CRATE, PAIR, SHARED, NEST, SIDED, SOLID], mirror: true, bare: 0.7 },
  nested: { meshes: 140, ids: [SHARED, NEST], mirror: true, bare: 0.5 },
  loose: { meshes: 120, ids: [GLASS, RICH, CRATE], bare: 0.5 },
  leaves: { meshes: 120, ids: [LEAF, CRATE, SIDED], bare: 0.6 },
  streams: { meshes: 120, ids: [SOLID, GRAIN, SHEET, SLOTS, CRATE], bare: 0.5, stream: true },
  dressed: DRESSED,
  everything: EVERYTHING,
  resonant: { meshes: 100, shapes: 80, mirror: true, resonance: 2, coat: 0.05, sway: 0.1, bare: 0.6 },
  renewed: { meshes: 140, shapes: 40, mirror: true, renew: true, stream: true, bare: 0.6 },
  sparse: { meshes: 40, shapes: 40, spots: 1, wide: 12, turn: 0.5, mirror: true, bare: 0.4 },
  crowded: { meshes: 400, shapes: 100, ids: [CRATE, PAIR, SHARED, NEST], wide: 20, turn: 0.2, bare: 0.5 },
  movingShapes: { shapes: 200, kinds: KINDS, motion: true },
  movingModels: { ...DRESSED, previous: 0.4, motion: true },
  movingLeaves: { meshes: 120, ids: [LEAF, CRATE, SIDED], bare: 0.6, previous: 0.4, motion: true },
  movingEverything: { ...EVERYTHING, previous: 0.2, motion: true },
  relayed: { meshes: 90, ids: [SOLID], spots: 2, wide: 5, bare: 0.4, lateRelay: true },
  strictLoose: { meshes: 0, wide: 4, strictLoose: true },
};

function dice(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (count) => Math.floor(next() * count);
  return { next, below, pick: (list) => list[below(list.length)], often: (chance) => next() < chance };
}

const TURNS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].flatMap((axes) =>
  Array.from({ length: 8 }, (_, bits) => {
    const turn = Array(9).fill(0);
    axes.forEach((axis, row) => { turn[row * 3 + axis] = bits & (1 << row) ? -1 : 1; });
    return turn;
  }));
const flips = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]) < 0;
const STRAIGHT = TURNS.filter((turn) => !flips(turn));

const place = (r, wide) => (r.below(wide * 2 + 1) - wide) * 500;

function paint(mesh, r, rules) {
  mesh.color = r.often(rules.bare) ? 0xffffff : r.pick(COLORS);
  mesh.glow = r.often(rules.glow) ? r.pick([300, -601, -1001]) : 0;
}

function randomMesh(r, rules, count) {
  const mesh = {
    id: rules.ids ? r.pick(rules.ids) : r.below(count),
    x: place(r, rules.wide),
    y: r.below(4) * 250,
    z: place(r, rules.wide),
    basis: r.pick(rules.mirror ? TURNS : STRAIGHT).map((value) => value * 100000),
    scale: r.pick([1000, 1000, 1000, 500, 2000]),
  };
  if (r.often(rules.turn)) {
    const yaw = r.next() * 6.28;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)].map((value) => Math.round(value * 100000));
    mesh.basis = [c, 0, s, 0, 100000, 0, -s, 0, c];
  }
  paint(mesh, r, rules);
  mesh.specular = r.often(0.1) ? 300 : 1000;
  mesh.fresnel = r.often(0.1) ? 200 : mesh.specular;
  if (r.often(rules.morph)) mesh.morphs = [{ target: r.below(2), weight: r.pick([500, 1000, -500]) }];
  if (r.often(rules.coat)) mesh.coat = { clearcoat: r.pick([500, 900]), rough: 200, subsurface: r.pick([0, 400]), color: 0xff8050 };
  if (r.often(rules.sway)) mesh.sway = { sway: r.pick([200, 800]), pulse: 100, anchor: r.pick([-500, 0]) };
  if (r.often(rules.clip)) mesh.clip = [0, 1, 0, r.pick([0, 0.25]), 0];
  if (r.often(rules.melt)) mesh.melts = [[0, 0.5, 0, 0, 0.2, 0, 0.3, 0.3, 0.1]];
  if (r.often(rules.aura)) mesh.auras = [{ color: 0x60a0ff, strength: 1500, width: 80, mode: 0, blend: r.below(2), time: 400 }];
  if (r.often(rules.previous)) mesh.previous = [mesh.x - 100, mesh.y, mesh.z, ...mesh.basis, mesh.scale];
  return mesh;
}

function randomShape(r, rules) {
  const size = () => r.pick([500, 500, 1000, 1500, 250]);
  const form = r.pick(rules.forms);
  const shape = {
    shape: form, x: place(r, rules.wide), y: r.below(4) * 250, z: place(r, rules.wide), w: size(), h: size(), d: size(),
    yaw: r.pick([0, 0, 1571, 785]), pitch: r.pick([0, 0, 1571]), roll: r.pick([0, 0, 0, 1571]),
    alpha: 1000, material: r.pick(rules.kinds), color: r.pick(COLORS),
  };
  if (form === BALL) shape.h = shape.d = shape.w;
  if (form === RING) {
    Object.assign(shape, { y: 20 + r.below(2) * r.below(4), w: r.pick([1000, 1500, 2500]), d: 0, yaw: 0, pitch: 0, roll: 0 });
    if (r.often(0.4)) shape.d = shape.w / 2;
  }
  if (r.often(rules.surface)) shape.surface = { rough: r.pick([-1, 100, 900, 600]), specular: r.pick([1000, 1000, 200]), fresnel: r.pick([1000, 1000, 500]) };
  if (r.often(rules.clear)) shape.alpha = r.pick([300, 700]);
  if (r.often(rules.add)) shape.add = true;
  if (r.often(rules.coat)) shape.coat = { clearcoat: 700, rough: 200, subsurface: 0, color: 0xff8050 };
  if (r.often(rules.sway)) shape.sway = { sway: 400, pulse: 100, anchor: 0 };
  return shape;
}

async function readLook() {
  const bytes = await (await fetch("./dist/app.wasm")).arrayBuffer();
  const bits = new DataView(new ArrayBuffer(8));
  const values = [];
  const made = [];
  const calls = {
    give_look(_, at, high, low) {
      bits.setUint32(0, high >>> 0);
      bits.setUint32(4, low >>> 0);
      values[at] = bits.getFloat64(0);
    },
    give_mesh_data(host, id, vertices, vertexCount, indices, indexCount, metallic, roughness, twoSided, color, scale, bump, rough, kind) {
      made[id] = {
        id,
        vertices: new Float32Array(host.readBytes(vertices, vertexCount * 32).slice().buffer),
        indices: new Uint32Array(host.readBytes(indices, indexCount * 4).slice().buffer),
        metallic: metallic * M,
        roughness: roughness * M,
        twoSided: twoSided === 1,
        color: color >>> 0,
        detail: [scale / 1000, bump / 1000000, rough / 1000000, kind],
      };
    },
  };
  const names = WebAssembly.Module.imports(new WebAssembly.Module(bytes)).filter(({ module }) => module === "host").map(({ name }) => name);
  const program = await instantiateKizu(bytes, { host: Object.fromEntries(names.map((name) => [name, calls[name] ?? (() => {})])), write: () => true });
  program.start();
  program.exports.look(LIGHT);
  return { values, made };
}

const { values, made } = await readLook();
const models = new URL("./models/", location.href).href;

async function open(name, seed) {
  const rules = { ...NONE, ...SCENES[name] };
  document.querySelector("#stage canvas")?.remove();
  const waving = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  waving.customProgramCacheKey = () => "waving";
  waving.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.y += 0.2 * sin(position.x * 9.0);");
  };
  const striped = patterned(new THREE.MeshStandardMaterial({ roughness: 0.7 }), "diffuseColor.rgb *= 0.7 + 0.3 * step(0.5, fract(vWorld.x * 4.0));");
  const look = createLook(document.querySelector("#stage"), {
    16: { material: striped, casts: true, receives: true },
    17: { material: waving, casts: true, receives: true },
    18: { material: new THREE.MeshStandardMaterial(), top: true },
  }, [...values]);
  for (const [id, model] of MODELS.entries()) await look.loadMesh(models, id, model);
  for (const mesh of made) if (mesh && mesh.id !== LATE) look.addMesh({ ...mesh, vertices: mesh.vertices.slice() });
  look.setSize(W, H, 1);
  look.renderer.info.autoReset = false;
  const r = dice(seed * 7919 + Object.keys(SCENES).indexOf(name) * 104729);
  const count = MODELS.length + 4 + (rules.renew ? 2 : 0);
  const meshes = rules.strictLoose
    ? Array.from({ length: 16 }, (_, k) => ({
      id: PAIR,
      x: ((k % 4) - 1.5) * 1500,
      y: Math.floor(k / 4) * 1200,
      z: 1500,
      basis: [100000, 0, 0, 0, 100000, 0, 0, 0, 100000],
      scale: 1000,
      color: 0xff4040,
      glow: 0,
      specular: 1000,
      fresnel: 1000,
    }))
    : Array.from({ length: rules.meshes }, () => randomMesh(r, rules, count));
  if (rules.meshes > 60) meshes.sort((a, b) => (r.often(0.5) ? 0 : a.id - b.id));
  return { rules, look, r, count, meshes, shapes: Array.from({ length: rules.shapes }, () => randomShape(r, rules)), step: 0 };
}

function change({ rules, r, count, meshes, shapes }) {
  for (let k = 0; k < meshes.length; k += 1) {
    if (r.often(0.15)) paint(meshes[k], r, rules);
    if (r.often(0.1)) meshes[k] = randomMesh(r, rules, count);
    if (r.often(0.05)) meshes.splice(k, 1);
  }
  for (let k = 0; k < shapes.length; k += 1) {
    if (r.often(0.15)) shapes[k] = randomShape(r, rules);
    if (r.often(0.05)) shapes.splice(k, 1);
  }
  for (let k = 0; k < rules.meshes / 12; k += 1) meshes.splice(r.below(meshes.length + 1), 0, randomMesh(r, rules, count));
  for (let k = 0; k < rules.shapes / 12; k += 1) shapes.splice(r.below(shapes.length + 1), 0, randomShape(r, rules));
}

function wave(look, r) {
  for (const mesh of made) {
    if (!mesh || mesh.id === LATE || !r.often(0.7)) continue;
    const lean = r.pick([0, 0.5, 0.25]);
    const count = mesh.vertices.length / 8;
    const moved = new Float32Array(count * 6);
    for (let k = 0; k < count; k += 1) {
      moved.set(mesh.vertices.subarray(k * 8, k * 8 + 6), k * 6);
      if (moved[k * 6 + 1] > 0) moved[k * 6] += lean;
    }
    look.updateMeshVertices(mesh.id, moved, count);
  }
}

function lamps({ spots, points }, step) {
  const found = [];
  for (let k = 0; k < spots; k += 1) {
    if (step === 3 && k === 0) continue;
    found.push({ cone: 500, power: 1500, x: k * 3000 - 3000, y: 5000, z: 2000, dx: 0, dy: -5000, dz: -1500, color: [0xffd0a0, 0xa0d0ff, 0xffffff][k], range: 20000, shadow: k < 2 ? 1 : 0 });
  }
  for (let k = 0; k < points; k += 1) found.push({ cone: 0, power: 300, x: 2000 - k * 4000, y: 1500, z: 1000, color: 0x80ffb0, range: 9000 });
  return found;
}

const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
const pen = canvas.getContext("2d", { willReadFrequently: true });

function hash(bytes) {
  let sum = 2166136261;
  for (const word of new Uint32Array(bytes.buffer)) sum = Math.imul(sum ^ word, 16777619) ^ (sum >>> 13);
  return sum >>> 0;
}

async function frame(state) {
  const { rules, look, r, step, meshes, shapes } = state;
  if (step > 0 && !rules.strictLoose) change(state);
  if (rules.renew && step === 2) {
    look.addMesh({ ...made[LATE] });
    await look.loadMesh(models, LATE_MODEL, "nest");
  }
  if (rules.strictLoose && step === 1) {
    await look.loadMesh(models, LATE_MODEL, "split");
    for (let k = 0; k < 16; k += 1) {
      meshes.push({
        id: LATE_MODEL,
        x: ((k % 4) - 1.5) * 1500,
        y: Math.floor(k / 4) * 1200,
        z: -1500,
        basis: [100000, 0, 0, 0, 100000, 0, 0, 0, 100000],
        scale: 1000,
        color: 0xffffff,
        glow: 0,
        specular: 1000,
        fresnel: 1000,
      });
    }
    for (let k = 0; k < 16; k += 1) {
      meshes.push({
        id: PAIR,
        x: ((k % 4) - 1.5) * 1500,
        y: Math.floor(k / 4) * 1200,
        z: -1500,
        basis: [100000, 0, 0, 0, 100000, 0, 0, 0, 100000],
        scale: 1000,
        color: 0xff4040,
        glow: 0,
        specular: 1000,
        fresnel: 1000,
      });
    }
  }
  if (rules.stream && step > 0) wave(look, r);
  const angle = step * 0.9 + 0.3;
  const far = (rules.wide * (step % 2 ? 0.55 : 1.1) + 2) * 1000;
  const camera = { eye: [Math.sin(angle) * far, (1.2 + (step % 3)) * rules.wide * 300, Math.cos(angle) * far], target: [0, 300, 0], fov: 0.9 };
  const resonance = [1200, 0, 300, 500, 400, 300, 700, 200, 900, 800, 200];
  look.setResonance((rules.resonance > 0 && step >= rules.resonance) || (rules.lateRelay && step > 0) ? resonance : null);
  look.setOptics(null);
  look.setPasses(rules.motion ? [[1, 0, 0, 0, 0, 3]] : []);
  look.setBoxes([{ shape: BLOCK, x: 0, y: -50, z: 0, w: 60000, h: 100, d: 60000, yaw: 0, pitch: 0, roll: 0, alpha: 1000, material: 0, color: 0xb8c0a8 }, ...shapes]);
  look.setLights(lamps(rules, step));
  look.setMeshes(meshes);
  if (rules.lateRelay && step === 0) look.setResonance(resonance);
  if (rules.lateRelay && step === 2) look.addMesh({ ...made[SOLID], vertices: made[SOLID].vertices.slice() });
  if (rules.lateRelay && step === 4) {
    const bulb = new THREE.PointLight(0xffffff, 2, 20, 1.5);
    bulb.position.set(1.5, 4, 1.5);
    bulb.castShadow = true;
    look.scene.add(bulb);
    look.addMesh({ ...made[SOLID], vertices: made[SOLID].vertices.slice() });
  }
  look.setBursts([]);
  look.setEnv(null);
  look.setSky(null);
  look.setFog(null);
  look.setPuffs([], camera);
  look.view.position.set(...camera.eye.map((value) => value * M));
  look.view.lookAt(...camera.target.map((value) => value * M));
  look.view.fov = camera.fov * (180 / Math.PI);
  look.view.updateProjectionMatrix();
  look.follow(camera.target[0] * M, camera.target[2] * M);
  look.renderer.info.reset();
  look.render();
  state.step += 1;
  pen.clearRect(0, 0, W, H);
  pen.drawImage(look.renderer.domElement, 0, 0, W, H);
  return { pixels: pen.getImageData(0, 0, W, H).data, draws: look.renderer.info.render.calls };
}

let shots = [];
window.scenes = Object.keys(SCENES);
window.play = async (name, seed, steps) => {
  const state = await open(name, seed);
  shots = [];
  for (let k = 0; k < steps; k += 1) shots.push(await frame(state));
  state.look.renderer.dispose();
  state.look.renderer.forceContextLoss();
  return shots.map(({ pixels, draws }) => ({ hash: hash(pixels), draws }));
};
window.pixels = (step) => {
  const { pixels } = shots[step];
  let text = "";
  for (let k = 0; k < pixels.length; k += 0x8000) text += String.fromCharCode(...pixels.subarray(k, k + 0x8000));
  return btoa(text);
};
document.querySelector("#result").textContent = "ready";
