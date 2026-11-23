// browser.html を Chrome で開いて場面ごとに撮り、RGBA を <出力の dir>/<名前>.rgba に書く。
//   node engine/tests/godot_look/browser.cjs <dist> <looks の JSON> <出力の dir>
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };
(async () => {
  const [root, looks, out] = process.argv.slice(2);
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
  try {
    for (const spec of JSON.parse(fs.readFileSync(looks, "utf8"))) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
      page.on("pageerror", (error) => console.error(spec.name, error));
      await page.goto(`http://127.0.0.1:${server.address().port}/browser.html`);
      await page.waitForFunction(() => document.title === "ready");
      const rgba = await page.evaluate(async (s) => await window.shoot(s), spec);
      fs.writeFileSync(path.join(out, `${spec.name}.rgba`), Buffer.from(rgba, "base64"));
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
