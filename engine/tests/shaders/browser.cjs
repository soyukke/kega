const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const web = path.join(__dirname, "web");
const root = process.argv[2];
const engines = [
  ["chrome", () => launchChromium({ args: ["--mute-audio"] })],
  ["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })],
];

async function test(name, launch) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const dir = path.join(root, name);
    fs.mkdirSync(dir, { recursive: true });
    await page.route("**/*", route => {
      const file = path.join(web, new URL(route.request().url()).pathname);
      if (!file.startsWith(web + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
      return route.fulfill({ path: file });
    });
    const errors = [];
    page.on("pageerror", error => { errors.push(error); console.error(error); });
    page.on("console", msg => {
      if (msg.type() === "error") { errors.push(msg.text()); console.error(msg.text()); }
    });
    await page.addInitScript(() => {
      window.calls = 0;
      const gl = WebGL2RenderingContext.prototype;
      for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
        const draw = gl[name];
        gl[name] = function (...args) {
          ++window.calls;
          return draw.apply(this, args);
        };
      }
    });
    await page.goto("http://localhost/index.html");
    await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 20000 });
    const hashes = await page.evaluate(async () => {
      const { instantiateKizu } = await import("./dist/app.mjs");
      const bytes = await (await fetch("./dist/app.wasm")).arrayBuffer();
      const host = Object.fromEntries(WebAssembly.Module.imports(new WebAssembly.Module(bytes))
        .filter(i => i.module === "host").map(i => [i.name, () => {}]));
      const program = await instantiateKizu(bytes, { host, write: () => true });
      program.start();
      return Array.from({ length: 16 }, (_, n) => program.exports.probe_fingerprint(n));
    });
    fs.writeFileSync(path.join(dir, "hashes.json"), JSON.stringify(hashes));
    const calls = [];
    for (let i = 0; i < hashes.length; ++i) {
      await page.keyboard.press(String.fromCharCode(97 + i));
      const data = await page.evaluate(async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        do await frame(); while (!window.kegaSettled);
        window.calls = 0;
        await frame();
        const c = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
        const g = c.getContext("2d");
        for (const canvas of document.querySelectorAll("#stage canvas")) {
          if (canvas.style.display !== "none") g.drawImage(canvas, 0, 0, 640, 360);
        }
        const bytes = g.getImageData(0, 0, 640, 360).data;
        for (let j = 0; j < bytes.length; j += 4) [bytes[j], bytes[j + 2]] = [bytes[j + 2], bytes[j]];
        let text = "";
        for (let j = 0; j < bytes.length; j += 32768) text += String.fromCharCode(...bytes.subarray(j, j + 32768));
        return { pixels: btoa(text), calls: window.calls };
      });
      fs.writeFileSync(path.join(dir, i + ".raw"), Buffer.from(data.pixels, "base64"));
      calls.push(data.calls);
      assert.equal(errors.length, 0);
    }
    console.log(name, "draw calls", calls);
    assert.equal(calls[4], calls[3] + 1, "one extra full-screen pass");
    assert.equal(calls[9], calls[0], "reset draw calls");
    assert.equal(calls[10], calls[1] + 1, "no depth draw without previous pose");
    assert.equal(calls[12], calls[1] + 2, "one copy and the last mesh, with the depth the occlusion already drew");
  } finally {
    await browser.close();
  }
}
(async () => { for (const [name, launch] of engines) await test(name, launch); })().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
