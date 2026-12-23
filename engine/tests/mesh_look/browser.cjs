const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"};
const NAMES = ["shapes.raw", "factors.raw", "detail.raw", "before.raw", "pbr.raw", "emission-off.raw"];
(async () => {
  const [root, outRoot] = process.argv.slice(2);
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {"content-type": TYPES[path.extname(file)] ?? "application/octet-stream"});
    response.end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/browser.html`;
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({executablePath: process.env.KEGA_WEBKIT_EXECUTABLE})]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      const page = await browser.newPage({viewport: {width: 640, height: 400}, deviceScaleFactor: 1});
      const shaderErrors = [];
      page.on("pageerror", error => console.error(name, error));
      page.on("console", message => {
        if (message.type() === "error" && message.text().includes("Shader Error")) shaderErrors.push(message.text());
      });
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, {timeout: 60000});
      const result = await page.locator("#result").textContent();
      if (result.startsWith("error")) throw Error(`${name}: ${result}`);
      const dir = path.join(outRoot, name);
      fs.mkdirSync(dir, {recursive: true});
      // 最初のコマは後のコマと 1 だけ違う絵になるので、1 回描いてから撮る。
      await page.evaluate(() => shoot(0));
      for (const [which, file] of NAMES.entries()) {
        fs.writeFileSync(path.join(dir, file), Buffer.from(await page.evaluate((n) => shoot(n), which), "base64"));
      }
      if (shaderErrors.length) throw Error(`${name}: ${shaderErrors.join("\n")}`);
      console.log(`${name}: shot ${NAMES.length} pictures`);
    } finally {
      await browser.close();
    }
  }
  server.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
