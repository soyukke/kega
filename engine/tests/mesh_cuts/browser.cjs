const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"};
const NAMES = ["ground.raw", "one.raw", "two.raw", "plain.raw", "normal.raw", "cold.raw", "hidden.raw", "feather.raw", "opaque.raw", "restored.raw", "physical.raw", "cascade.raw", "clipped.raw"];
(async () => {
  const [root, outRoot, fingerprintFile] = process.argv.slice(2);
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
      page.on("pageerror", error => console.error(name, error));
      const errors = [];
      page.on("console", (msg) => { if (msg.type() === "error" && /shader|webgl/i.test(msg.text())) errors.push(msg.text()); });
      async function open(which) {
        await page.goto(url + "?look=" + which);
        await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, {timeout: 60000});
        const result = await page.locator("#result").textContent();
        if (result.startsWith("error")) throw Error(`${name}: ${result}`);
      }
      await open(0);
      const dir = path.join(outRoot, name);
      fs.mkdirSync(dir, {recursive: true});
      await page.evaluate(() => shoot(0));
      for (const [which, file] of NAMES.slice(0, 10).entries()) {
        fs.writeFileSync(path.join(dir, file), Buffer.from(await page.evaluate((n) => shoot(n), which), "base64"));
      }
      const expected = JSON.parse(fs.readFileSync(fingerprintFile, "utf8"));
      const actual = await page.evaluate(n => Array.from({length:n}, (_,i)=>fingerprint(i)), NAMES.length);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw Error("Native/WASM fingerprints differ");
      const frameMs = await page.evaluate(() => measureFrames());
      console.log(`${name}: CPU + GPU completed-frame p90 ${frameMs.toFixed(2)} ms (budget 16.67 ms)`);
      if (frameMs > 16.67) throw Error("frame budget exceeded");
      for (let which = 10; which < NAMES.length; which++) {
        await open(which);
        if (which === 10) await page.evaluate(() => {
          const close = shoot(10, 0);
          const distant = shoot(10, 40000);
          if (close === distant || close !== shoot(10, 0)) throw Error("set_sky fog distance was ignored or leaked");
        });
        fs.writeFileSync(path.join(dir, NAMES[which]), Buffer.from(await page.evaluate((n) => shoot(n), which), "base64"));
      }
      if (errors.length) throw Error(errors.join("\n"));
      console.log(`${name}: shot ${NAMES.length} pictures`);
    } finally {
      await browser.close();
    }
  }
  server.close();
})().catch(error => { console.error(error); process.exit(1); });
