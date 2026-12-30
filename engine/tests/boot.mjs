import { test } from "node:test";
import assert from "node:assert/strict";
import { bootProgress, compileProgram, readList, startBoot } from "../web/boot.js";

const EMPTY = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
const PHASES = ["host", "wasm", "look", "assets", "stage", "draw"];
const idle = () => new Promise((done) => setTimeout(done, 5));

function streamed(sizes, headers = {}) {
  let at = 0;
  const whole = new Uint8Array(sizes.reduce((a, b) => a + b, 0));
  whole.set([...EMPTY, 0, whole.length - 10, 0]);
  const body = new ReadableStream({
    pull(controller) {
      const size = sizes.shift();
      if (size === undefined) return controller.close();
      controller.enqueue(whole.slice(at, at + size));
      at += size;
    },
  });
  return new Response(body, { headers });
}

test("everything the first frame needs is requested before anything arrives", () => {
  const asked = [];
  const never = (name) => (asked.push(name.replace(/^.*\/(?=[^/]+$)/, "")), new Promise(() => {}));
  const start = (config) => (asked.length = 0, startBoot({ dist: "https://example.test/dist/", ...config }, { load: never, request: never }), asked.toSorted());
  assert.deepEqual(start({ scene: true, meshes: false }), ["app.mjs", "app.wasm", "look.js", "texts.txt", "three"]);
  assert.deepEqual(start({ scene: true, meshes: true }), ["GLTFLoader.js", "app.mjs", "app.wasm", "look.js", "texts.txt", "three"]);
  assert.deepEqual(start({ scene: false, meshes: false }), ["app.mjs", "app.wasm", "texts.txt"]);
});

test("the ratio only grows and reaches 1 at the first frame", async () => {
  const seen = [];
  const progress = bootProgress((news) => seen.push(news), PHASES);
  progress.step("host", 1, 1);
  progress.step("wasm", 40, 100);
  progress.step("wasm", 20, 100);
  progress.step("wasm", 40, 400);
  progress.step("meshes", 1, 1);
  progress.watch("look", [Promise.resolve(), Promise.resolve()]);
  progress.watch("assets", []);
  await idle();
  progress.step("wasm", 500, 100);
  progress.step("stage", 1, 1);
  const before = seen.at(-1).ratio;
  progress.finish();
  progress.step("wasm", 100, 100);
  progress.finish();
  const ratios = seen.map(({ ratio }) => ratio);
  assert.deepEqual(ratios, ratios.toSorted((a, b) => a - b));
  assert.equal(new Set(ratios).size, ratios.length);
  assert.ok(ratios[0] > 0 && before < 1);
  assert.deepEqual(seen.at(-1), { ratio: 1, phase: "ready", loaded: 1, total: 1 });
  assert.deepEqual(seen.filter(({ phase }) => phase === "look").map(({ loaded, total }) => [loaded, total]), [[1, 2], [2, 2]]);
});

test("a page without onProgress reads nothing twice and hears nothing", async () => {
  let clones = 0;
  const request = async (href) => {
    const response = new Response(href.endsWith(".wasm") ? EMPTY : "", { headers: { "content-type": "application/wasm" } });
    response.clone = () => (clones += 1, response);
    return response;
  };
  const boot = startBoot({ dist: "https://example.test/dist/", scene: false }, { load: async () => ({}), request });
  assert.ok((await boot.wasm) instanceof WebAssembly.Module);
  boot.progress.step("wasm", 1, 2);
  boot.progress.finish();
  assert.equal(clones, 0);
});

test("the size in app.mjs measures a compressed app.wasm", async () => {
  for (const [headers, sized] of [
    [{ "content-type": "application/wasm", "content-encoding": "br", "content-length": "7" }, true],
    [{ "content-type": "application/octet-stream" }, true],
    [{ "content-type": "application/wasm", "content-length": "40" }, false],
  ]) {
    const seen = [];
    const boot = startBoot({ dist: "https://example.test/dist/", scene: false, notify: (news) => seen.push(news) }, {
      load: async () => (sized ? { wasmBytes: 40 } : {}),
      request: async (href) => (href.endsWith(".wasm") ? streamed([10, 10, 20], headers) : new Response("")),
    });
    await boot.wasm;
    await idle();
    assert.deepEqual(seen.filter(({ phase, total }) => phase === "wasm" && total === 40).map(({ loaded }) => loaded), [10, 20, 40]);
  }
});

test("a file that cannot be read stops the start and nothing is left unhandled", async () => {
  const stray = [];
  const note = (error) => stray.push(error);
  process.on("unhandledRejection", note);
  const boot = startBoot({ dist: "https://example.test/dist/", scene: true, meshes: true, notify() {} }, {
    load: async (name) => { throw new Error(name); },
    request: async () => new Response("", { status: 404 }),
  });
  await idle();
  await assert.rejects(boot.app, /app\.mjs/);
  await assert.rejects(boot.wasm, /app\.wasm/);
  await assert.rejects(boot.look, /look\.js/);
  assert.deepEqual(await boot.languages, []);
  assert.deepEqual(await readList("https://example.test/list.txt", async () => { throw new TypeError("offline"); }), []);
  process.off("unhandledRejection", note);
  assert.deepEqual(stray, []);
});

test("a broken onProgress is reported and the game still starts", async () => {
  const told = [];
  globalThis.reportError = (error) => told.push(error.message);
  const boot = startBoot({ dist: "https://example.test/dist/", scene: false, notify() { throw new Error("bar"); } }, {
    load: async () => ({}),
    request: async () => new Response(EMPTY, { headers: { "content-type": "application/wasm" } }),
  });
  assert.ok((await boot.wasm) instanceof WebAssembly.Module);
  delete globalThis.reportError;
  assert.ok(told.length > 0 && told.every((text) => text === "bar"));
});

test("a wasm that does not compile is an error whatever the type", async () => {
  for (const type of ["application/wasm", "text/plain"]) {
    await assert.rejects(compileProgram("app.wasm", null, async () => new Response("no", { headers: { "content-type": type } })), WebAssembly.CompileError);
  }
});
