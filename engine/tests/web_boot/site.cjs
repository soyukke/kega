const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const site = path.resolve(process.argv[2]);
const TYPES = { ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };
const glb = (name) => fs.readFileSync(path.join(site, "models", `${name}.glb`));
const pack = (models) => Buffer.concat(models.map(glb));

const pageOf = (packs, options) => `<!doctype html>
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
const meshBundles = Object.entries(${JSON.stringify(packs)}).map(([url, models]) => ({ url, models, async decode(response) {
  const bytes = await response.arrayBuffer();
  let at = 0;
  return new Map(models.map((name) => [name, bytes.slice(at, (at += new DataView(bytes).getUint32(at + 8, true)))]));
} }));
const at = (folder) => new URL(folder, location.href).href;
start({ name: "models", hash: false, dist: at("dist/"), meshes: at("models/"), meshBundles, onProgress: (news) => window.news.push(news), ...${JSON.stringify(options)} });
</script>`;

// WHY: 本当の待ち時間 (20 秒・60 秒) では検査が長すぎるので、配る時に host の時間だけを縮める。
function hurried(text, times) {
  for (const [name, ms] of Object.entries(times)) {
    const line = new RegExp(`const ${name} = \\d+;`);
    assert.match(text, line);
    text = text.replace(line, `const ${name} = ${ms};`);
  }
  return text;
}

function serve(page, take, times = {}) {
  const server = http.createServer((request, response) => {
    const name = new URL(request.url, "http://localhost").pathname.slice(1);
    // WHY: sandbox の iframe の module は別の origin から読む扱いになる。
    response.setHeader("access-control-allow-origin", "*");
    if (!name) return response.writeHead(200, { "content-type": "text/html" }).end(page);
    if (take(name, response)) return;
    const file = path.join(site, name);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return response.writeHead(name === "favicon.ico" ? 204 : 404).end();
    const body = fs.readFileSync(file);
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(times[name] ? hurried(String(body), times[name]) : body);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({
    url: `http://127.0.0.1:${server.address().port}/`,
    close() {
      server.close();
      server.closeAllConnections();
    },
  })));
}

function inBrowsers(check) {
  const kinds = [["chrome", () => launchChromium()]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  Promise.all(kinds.map(async ([name, launch]) => {
    const browser = await launch();
    await check(name, browser).finally(() => browser.close());
  })).then(() => process.exit(), (error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { site, glb, pack, pageOf, serve, inBrowsers };
