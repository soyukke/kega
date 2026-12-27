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
    response.setHeader("content-type", types[path.extname(file)] ?? "application/octet-stream");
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
      await page.evaluate(() => shoot(0));
      for (const [which, name] of ["batched", "singles"].entries()) {
        const shot = await page.evaluate((index) => shoot(index), which);
        assert.equal(shot.fingerprint, fingerprints[which]);
        if (which === 0) {
          assert.ok(shot.calls >= 32 && shot.calls <= 128, JSON.stringify({ calls: shot.calls, instances: shot.instances }));
          assert.equal(shot.instances, shot.calls * 64);
          console.log(`WebGL2: ${shot.instances} mesh instances in ${shot.calls} indexed draws`);
        } else {
          assert.ok(shot.calls > 0 && shot.calls <= 8, JSON.stringify({ calls: shot.calls, instances: shot.instances }));
          console.log(`WebGL2: ${shot.instances} alternating mesh instances in ${shot.calls} indexed draws`);
        }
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
