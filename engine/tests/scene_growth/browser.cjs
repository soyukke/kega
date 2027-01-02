const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { launchChromium } = require("../../../tools/browser.cjs");

async function main() {
  const [root, output, ...fingerprints] = process.argv.slice(2);
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
  const server = http.createServer((request, response) => {
    const file = path.join(root, new URL(request.url, "http://localhost").pathname);
    response.setHeader("content-type", types[path.extname(file)] ?? "text/javascript");
    fs.createReadStream(file).on("error", () => response.writeHead(404).end()).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const browser = await launchChromium({ args: ["--mute-audio"] });
    try {
      const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
      await page.goto(`http://127.0.0.1:${server.address().port}/browser.html`);
      await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, { timeout: 60000 });
      assert.equal(await page.locator("#result").textContent(), "ready");
      for (const [which, name] of ["shapes", "meshes"].entries()) {
        const shot = await page.evaluate((index) => shoot(index), which);
        assert.equal(shot.fingerprint, fingerprints[which]);
        fs.writeFileSync(path.join(output, name + ".raw"), Buffer.from(shot.pixels, "base64"));
      }
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
