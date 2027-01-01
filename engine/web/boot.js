const SHARES = { host: 5, wasm: 30, look: 35, meshes: 60, assets: 15, stage: 5, draw: 10 };
const GLTF = "three/addons/loaders/GLTFLoader.js";

export function settle(promise) {
  promise.catch(() => {});
  return promise;
}

export function bootProgress(notify, phases) {
  const parts = new Map(phases.map((name) => [name, 0]));
  const whole = phases.reduce((sum, name) => sum + SHARES[name], 0);
  let ratio = -1;
  function tell(next, phase, loaded, total) {
    if (next <= ratio) return;
    ratio = next;
    try {
      notify({ ratio, phase, loaded, total });
    } catch (error) {
      reportError(error);
    }
  }
  function step(phase, loaded, total) {
    if (!notify || !parts.has(phase) || !(total > 0)) return;
    parts.set(phase, Math.max(parts.get(phase), Math.min(loaded / total, 1)));
    let sum = 0;
    for (const [name, part] of parts) sum += SHARES[name] * part;
    tell(sum / whole, phase, loaded, total);
  }
  return {
    step,
    watch(phase, promises) {
      let loaded = 0;
      if (promises.length === 0) step(phase, 1, 1);
      for (const promise of promises) {
        promise.then(() => {
          loaded += 1;
          step(phase, loaded, promises.length);
        }, () => {});
      }
    },
    finish() {
      if (notify) tell(1, "ready", 1, 1);
    },
  };
}

async function countBytes(response, heard) {
  const length = response.headers.has("content-encoding") ? 0 : Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  let loaded = 0;
  heard(loaded, length);
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    loaded += chunk.value.byteLength;
    heard(loaded, length);
  }
}

export async function readFile(href, heard, request = fetch) {
  const response = await request(href);
  if (!response.ok) throw new Error(`素材が無い (読めない): ${href}`);
  if (heard) settle(countBytes(response.clone(), heard));
  return response;
}

export async function compileProgram(href, heard, request) {
  const response = await readFile(href, heard, request);
  const streams = typeof WebAssembly.compileStreaming === "function" && /^application\/wasm\b/i.test(response.headers.get("content-type") ?? "");
  return streams ? WebAssembly.compileStreaming(response) : WebAssembly.compile(await response.arrayBuffer());
}

export async function readList(href, request = fetch) {
  const response = await request(href).catch(() => null);
  return response?.ok ? (await response.text()).split("\n").filter(Boolean) : [];
}

export function startBoot({ dist, scene, meshes, notify }, { load = (name) => import(name), request = fetch } = {}) {
  const progress = bootProgress(notify, ["host", "wasm", ...(scene ? ["look"] : []), ...(meshes ? ["meshes"] : []), "assets", "stage", "draw"]);
  progress.step("host", 1, 1);
  const app = settle(load(new URL("app.mjs", dist).href));
  let size = 0;
  if (notify) app.then(({ wasmBytes }) => (size = wasmBytes ?? 0), () => {});
  const heard = notify && ((loaded, length) => progress.step("wasm", loaded, size || length));
  const wasm = settle(compileProgram(new URL("app.wasm", dist).href, heard, request));
  wasm.then(() => progress.step("wasm", 1, 1), () => {});
  const drawing = scene ? ["./look.js", "three", ...(meshes ? [GLTF] : [])].map((name) => settle(load(name))) : [];
  if (scene) progress.watch("look", drawing);
  return { progress, app, wasm, look: drawing[0], languages: readList(new URL("./texts.txt", import.meta.url).href, request) };
}
