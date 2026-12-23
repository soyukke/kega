const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm" };
const SHOTS = [
  ["intact.raw", 0],
  ["crack.raw", 1],
  ["shatter.raw", 2],
  ["rubble.raw", 3],
  ["shatter_repeat.raw", 2],
];
(async () => {
  const [root, outRoot, nativeJson] = process.argv.slice(2);
  const nativeData = JSON.parse(fs.readFileSync(nativeJson, "utf8"));
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/browser.html`;
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });
      const shaderErrors = [];
      page.on("pageerror", (error) => console.error(name, error));
      page.on("console", (message) => {
        if (message.type() === "error" && message.text().includes("Shader Error")) shaderErrors.push(message.text());
      });
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, { timeout: 60000 });
      const result = await page.locator("#result").textContent();
      if (result.startsWith("error")) throw Error(`${name}: ${result}`);
      const probe = await page.evaluate(() => probeDeterminism());
      assert.deepEqual(probe.sceneFps, nativeData.sceneFps, `${name}: scene_fingerprint differs from native`);
      assert.deepEqual(probe.bodyFps, nativeData.bodyFps, `${name}: fracture_fingerprint differs from native`);
      const dir = path.join(outRoot, name);
      fs.mkdirSync(dir, { recursive: true });
      await page.evaluate(() => shoot(0));
      for (const [file, mode] of SHOTS) {
        fs.writeFileSync(path.join(dir, file), Buffer.from(await page.evaluate((n) => shoot(n), mode), "base64"));
      }
      if (shaderErrors.length) throw Error(`${name}: ${shaderErrors.join("\n")}`);
      console.log(`${name}: shot ${SHOTS.length} pictures (scene & fracture fingerprints bit-exact)`);
    } finally {
      await browser.close();
    }
  }
  server.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });
