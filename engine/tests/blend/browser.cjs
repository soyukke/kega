const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".wasm": "application/wasm"};
const seconds = (start) => ((performance.now() - start) / 1000).toFixed(1);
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
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({executablePath: process.env.KEGA_WEBKIT_EXECUTABLE})]);
  try {
    for (const [name, launch] of kinds) {
      const times = [];
      let start = performance.now();
      const browser = await launch();
      times.push(`起動 ${seconds(start)}`);
      try {
        start = performance.now();
        const page = await browser.newPage({viewport: {width: 640, height: 400}, deviceScaleFactor: 1});
        let fail, finish;
        const failed = new Promise((_, reject) => { fail = reject; });
        failed.catch(() => {});
        const done = new Promise(resolve => { finish = resolve; });
        page.on("pageerror", error => fail(Error(`${name}: ${error.stack || error}`)));
        page.on("crash", () => fail(Error(`${name}: page crashed`)));
        await page.exposeFunction("blendDone", text => finish(text));
        await page.exposeFunction("grabStage", async () => (await page.locator("#stage").screenshot({type: "png"})).toString("base64"));
        await page.goto(url);
        times.push(`ページ ${seconds(start)}`);
        start = performance.now();
        const result = await Promise.race([done, failed]);
        times.push(`描画 ${seconds(start)}`);
        if (result.startsWith("error")) throw Error(`${name}: ${result}`);
        console.log(`${name}: ${result}`);
        start = performance.now();
        const dom = await Promise.race([page.evaluate(() => domCheck(grabStage)), failed]);
        times.push(`画面の比べ ${seconds(start)}`);
        console.log(`${name}: ${dom}`);
      } finally {
        start = performance.now();
        await browser.close();
        times.push(`閉じる ${seconds(start)}`);
        console.log(`${name}: 秒 ${times.join("・")}`);
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
