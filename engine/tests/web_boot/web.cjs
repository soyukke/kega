const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".txt": "text/plain", ".wav": "audio/wav" };
const TOGETHER = ["dist/app.mjs", "dist/app.wasm", "engine/look.js", "engine/vendor/three/build/three.module.js", "engine/texts.txt"];

function serve(site) {
  const asked = [];
  let release;
  const gate = new Promise((done) => (release = done));
  const server = http.createServer(async (request, response) => {
    const name = decodeURIComponent(new URL(request.url, "http://localhost").pathname).slice(1) || "index.html";
    const file = path.join(site, name);
    asked.push(name);
    if (TOGETHER.every((one) => asked.includes(one))) release();
    if (TOGETHER.includes(name)) await gate;
    if (!file.startsWith(site) || !fs.existsSync(file)) return response.writeHead(name === "favicon.ico" ? 204 : 404).end();
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "content-encoding": "gzip" });
    response.end(zlib.gzipSync(fs.readFileSync(file)));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, asked, release, base: `http://127.0.0.1:${server.address().port}` })));
}

function watch() {
  const boot = (window.boot = { news: [], links: 0, draws: 0, colors: 0, parents: 0 });
  const { create } = Object;
  Object.create = (parent, ...rest) => {
    if (parent?.isObject3D) boot.parents += 1;
    return create(parent, ...rest);
  };
  const gl = WebGL2RenderingContext.prototype;
  const count = (name, key) => {
    const real = gl[name];
    gl[name] = function (...args) {
      boot[key] += 1;
      return real.apply(this, args);
    };
  };
  count("linkProgram", "links");
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) count(name, "draws");
  window.hear = (news) => {
    boot.news.push({ ...news, links: boot.links, draws: boot.draws });
    if (news.ratio < 1) return;
    const copy = Object.assign(document.createElement("canvas"), { width: 64, height: 36 }).getContext("2d");
    copy.drawImage(document.querySelector("#stage canvas"), 0, 0, 64, 36);
    boot.colors = new Set(new Uint32Array(copy.getImageData(0, 0, 64, 36).data.buffer)).size;
  };
}

async function open(browser, base, query, problems) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on("pageerror", (error) => problems.push(`${query}: ${error.stack || error}`));
  await page.addInitScript(watch);
  await page.route("**/main.js", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace("start({", "start({ onProgress: window.hear,") });
  });
  await page.goto(`${base}/${query}`);
  await page.waitForFunction(() => window.boot.colors > 0, null, { timeout: 30000 });
  await page.waitForTimeout(100);
  const boot = await page.evaluate(() => window.boot);
  await page.close();
  return boot;
}

function check(name, { news, colors }) {
  const ratios = news.map(({ ratio }) => ratio);
  assert.ok(ratios[0] > 0 && ratios.every((ratio, k) => k === 0 || ratio > ratios[k - 1]), `${name}: ${ratios}`);
  const { ratio, phase, loaded, total } = news.at(-1);
  assert.deepEqual({ ratio, phase, loaded, total }, { ratio: 1, phase: "ready", loaded: 1, total: 1 }, name);
  assert.ok(colors > 1, `${name}: the canvas is empty when the ratio is 1`);
}

(async () => {
  const site = path.resolve(process.argv[2]);
  const { server, asked, release, base } = await serve(site);
  let stuck = false;
  const late = setTimeout(() => {
    stuck = true;
    release();
  }, 10000);
  const browser = await launchChromium();
  const problems = [];
  try {
    const played = await open(browser, base, "?mute=1", problems);
    const first = asked.slice();
    check("play", played);
    assert.ok(!stuck, `not every file was asked for at once: ${first}`);
    assert.ok(!first.some((name) => name.endsWith("GLTFLoader.js")), "a game without models reads GLTFLoader");
    const wasm = played.news.filter(({ phase }) => phase === "wasm").at(-1);
    assert.deepEqual([wasm.loaded, wasm.total], Array(2).fill(fs.statSync(path.join(site, "dist/app.wasm")).size));
    const ready = played.news.findLast(({ phase }) => phase === "draw");
    const drawn = played.news.at(-1);
    assert.equal(ready.loaded + 1, ready.total, "the first frame was drawn before its shaders were ready");
    assert.equal(drawn.links, ready.links, "the first frame linked a shader while it was drawn");
    assert.ok(drawn.draws > ready.draws, "nothing was drawn");
    assert.equal(played.parents, 0, "a mesh became a prototype, which slows every later frame down");
    check("still", await open(browser, base, "?at=0", problems));
    assert.deepEqual(problems, []);
    console.log(`web boot: ${played.news.length} steps, ${ready.links} programs, ${drawn.draws - ready.draws} draws in the first frame`);
  } finally {
    clearTimeout(late);
    await browser.close();
    server.close();
    server.closeAllConnections();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
