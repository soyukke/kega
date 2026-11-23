const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"};
(async () => {
  const root = process.argv[2];
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {"content-type": TYPES[path.extname(file)] ?? "application/octet-stream"});
    response.end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/browser.html`;
  const kinds = [["chrome", () => chromium.launch({channel: "chrome"})]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({executablePath: process.env.KEGA_WEBKIT_EXECUTABLE})]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      const page = await browser.newPage({viewport: {width: 640, height: 400}, deviceScaleFactor: 1});
      page.on("pageerror", error => console.error(name, error));
      await page.goto(url);
      await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, {timeout: 60000});
      const result = await page.locator("#result").textContent();
      if (result.startsWith("error")) throw Error(`${name}: ${result}`);
      console.log(`${name}: ${result}`);
      await page.exposeFunction("grabStage", async () => {
        const shot = await page.locator("#stage").screenshot({type: "png"});
        return await page.evaluate(async (b64) => {
          const image = new Image();
          image.src = "data:image/png;base64," + b64;
          await image.decode();
          const c = Object.assign(document.createElement("canvas"), {width: 640, height: 360});
          const g = c.getContext("2d", {willReadFrequently: true});
          g.drawImage(image, 0, 0);
          const {data} = g.getImageData(0, 0, 640, 360);
          const out = [];
          for (let k = 0; k < 640 * 360; k++) out.push([data[4 * k], data[4 * k + 1], data[4 * k + 2]]);
          return out;
        }, shot.toString("base64"));
      });
      console.log(`${name}: ` + await page.evaluate(() => domCheck(() => grabStage())));
    } finally {
      await browser.close();
    }
  }
  server.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
