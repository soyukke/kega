const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"};
(async () => {
  const root = process.argv[2];
  const keep = process.argv[3];
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {"content-type": TYPES[path.extname(file)] ?? "application/octet-stream"});
    response.end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio"]});
  try {
    const page = await browser.newPage({viewport: {width: 640, height: 400}, deviceScaleFactor: 1});
    page.on("pageerror", error => console.error("chrome", error));
    await page.goto(`http://127.0.0.1:${server.address().port}/browser.html`);
    await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, {timeout: 120000});
    const result = await page.locator("#result").textContent();
    if (keep) {
      const raws = await page.evaluate(() => window.shotRaw ?? {});
      for (const [name, data] of Object.entries(raws)) fs.writeFileSync(path.join(keep, `${name}.raw`), Buffer.from(data, "base64"));
    }
    if (result.startsWith("error")) throw Error(`chrome: ${result}`);
    console.log(`chrome: ${result}`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
