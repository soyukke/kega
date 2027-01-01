const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const site = path.resolve(process.argv[2]);
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
const PACKS = { "one.bin": ["holes", "relief", "glass"], "two.bin": ["full", "front", "both", "odd", "cloth"] };
const glb = (name) => fs.readFileSync(path.join(site, "models", `${name}.glb`));
const FILES = { "stone.glb": glb("stone"), ...Object.fromEntries(Object.entries(PACKS).map(([name, models]) => [name, Buffer.concat(models.map(glb))])) };
const NAMES = Object.keys(FILES);
const TOTAL = NAMES.reduce((sum, name) => sum + FILES[name].length, 0);
const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((count) => [count, 9]);
const PAGE = `<!doctype html>
<style>
body { margin: 0 }
#stage { position: relative; width: 640px; height: 360px }
canvas { position: absolute; inset: 0; width: 100%; height: 100% }
</style>
<script type="importmap">{"imports":{"three":"./engine/vendor/three/build/three.module.js","three/addons/":"./engine/vendor/three/examples/jsm/"}}</script>
<div id="stage"></div>
<script type="module">
import { start } from "./engine/host.js";
window.news = [];
const meshBundles = Object.entries(${JSON.stringify(PACKS)}).map(([url, models]) => ({ url, models, async decode(response) {
  const bytes = await response.arrayBuffer();
  let at = 0;
  return new Map(models.map((name) => [name, bytes.slice(at, (at += new DataView(bytes).getUint32(at + 8, true)))]));
} }));
const at = (folder) => new URL(folder, location.href).href;
start({ name: "models", hash: false, dist: at("dist/"), meshes: at("models/"), meshBundles, onProgress: (news) => window.news.push(news) });
</script>`;

function serve(wires) {
  const server = http.createServer((request, response) => {
    const name = new URL(request.url, "http://localhost").pathname.slice(1);
    if (!name) return response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    if (wires[path.basename(name)]) return wires[path.basename(name)](response);
    const file = path.join(site, name);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return response.writeHead(name === "favicon.ico" ? 204 : 404).end();
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

async function open(browser, send) {
  const wires = {};
  const answers = Promise.all(NAMES.map((name) => new Promise((done) => (wires[name] = (response) => done([name, response])))));
  const server = await serve(wires);
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  const meshes = () => page.evaluate(() => window.news.filter(({ phase }) => phase === "meshes").map(({ loaded, total }) => [loaded, total]));
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await send(Object.fromEntries(await answers), (want) => page.waitForFunction((loaded) => Math.abs(window.news.findLast(({ phase }) => phase === "meshes")?.loaded - loaded) <= 1, want, { timeout: 20000 }));
    await page.waitForFunction(() => window.news.at(-1).ratio === 1, null, { timeout: 20000 });
  } catch (error) {
    throw new Error([error.message, JSON.stringify(await meshes()), ...problems].join("\n"));
  }
  const ratios = await page.evaluate(() => window.news.map(({ ratio }) => ratio));
  assert.ok(ratios.every((ratio, k) => k === 0 || ratio > ratios[k - 1]), `${ratios}`);
  const told = await meshes();
  assert.ok(told.every(([loaded, total], k) => (loaded === total) === (k === told.length - 1)), JSON.stringify(told));
  assert.deepEqual(problems, []);
  // WHY: 最初のコマは後のコマと 1 だけ違う色になることがある。
  await page.evaluate(async () => {
    for (let k = 0; k < 5; k += 1) await new Promise(requestAnimationFrame);
  });
  const picture = await page.screenshot();
  await page.close();
  server.close();
  server.closeAllConnections();
  return { told, picture };
}

async function check(name, browser) {
  const whole = await open(browser, async (answers, reach) => {
    const came = {};
    for (const name of NAMES) answers[name].writeHead(200, { "content-length": FILES[name].length }).flushHeaders();
    for (const [name, part] of [["one.bin", 0.5], ["two.bin", 0.25], ["stone.glb", 1], ["two.bin", 0.75], ["one.bin", 1], ["two.bin", 1]]) {
      const end = Math.round(FILES[name].length * part);
      answers[name].write(FILES[name].subarray(came[name] ?? 0, end));
      came[name] = end;
      await reach(NAMES.reduce((sum, each) => sum + (came[each] ?? 0) * (came[each] === FILES[each].length ? 1 : 0.9), 0));
    }
  });
  assert.equal(whole.told.at(-1)[1], TOTAL);
  const packed = await open(browser, async (answers) => {
    for (const name of NAMES) {
      const data = zlib.gzipSync(FILES[name]);
      answers[name].writeHead(200, { "content-length": data.length, "content-encoding": "gzip" }).end(data);
    }
  });
  assert.deepEqual(packed.told, COUNTS, `${name}: files of unknown sizes`);
  const broken = await open(browser, async (answers, reach) => {
    for (const name of NAMES) answers[name].writeHead(200, { "content-length": FILES[name].length });
    const half = FILES["two.bin"].length >> 1;
    answers["two.bin"].write(FILES["two.bin"].subarray(0, half));
    await reach(half * 0.9);
    answers["two.bin"].destroy();
    for (const name of ["one.bin", "stone.glb"]) answers[name].end(FILES[name]);
  });
  for (const [label, { picture }] of Object.entries({ packed, broken })) assert.ok(picture.equals(whole.picture), `${name}: ${label} draws another picture`);
  console.log(`web boot models: ${name} ${whole.told.length} steps for ${TOTAL} bytes, ${broken.told.length} with a broken bundle`);
}

(async () => {
  const kinds = [["chrome", () => launchChromium()]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  await Promise.all(kinds.map(async ([name, launch]) => {
    const browser = await launch();
    await check(name, browser).finally(() => browser.close());
  }));
})().then(() => process.exit(), (error) => {
  console.error(error);
  process.exit(1);
});
