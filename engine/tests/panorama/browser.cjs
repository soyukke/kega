const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png" };
(async () => {
  const root = process.argv[2];
  const keep = process.argv[3];
  const bench = process.argv.includes("--bench");
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (!bench && process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  try {
    for (const [name, launch] of kinds) {
      const browser = await launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
        page.on("pageerror", (error) => console.error(name, error));
        const suffix = bench ? "?bench=1" : "";
        await page.goto(`http://127.0.0.1:${server.address().port}/browser.html${suffix}`);
        await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, { timeout: 120000 });
        const result = await page.locator("#result").textContent();
        if (keep && !bench) {
          const dir = path.join(keep, name);
          fs.mkdirSync(dir, { recursive: true });
          const raws = await page.evaluate(() => window.shotRaw ?? {});
          for (const [shot, data] of Object.entries(raws)) fs.writeFileSync(path.join(dir, `${shot}.raw`), Buffer.from(data, "base64"));
        }
        if (result.startsWith("error")) throw Error(`${name}: ${result}`);
        console.log(`${name}: ${result}`);
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
