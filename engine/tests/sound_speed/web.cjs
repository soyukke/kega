const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = {".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".wav": "audio/wav"};
(async () => {
  const [root, out] = process.argv.slice(2);
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {"content-type": TYPES[path.extname(file)] ?? "application/octet-stream"});
    response.end(fs.readFileSync(file));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/web.html`;
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({executablePath: process.env.KEGA_WEBKIT_EXECUTABLE})]);
  try {
    for (const [name, launch] of kinds) {
      const browser = await launch();
      try {
        const page = await browser.newPage();
        let fail, finish;
        const failed = new Promise((_, reject) => { fail = reject; });
        failed.catch(() => {});
        const done = new Promise(resolve => { finish = resolve; });
        page.on("pageerror", error => fail(Error(`${name}: ${error.stack || error}`)));
        page.on("crash", () => fail(Error(`${name}: page crashed`)));
        await page.exposeFunction("soundDone", text => finish(text));
        await page.goto(`${url}?mute=1`);
        const result = await Promise.race([done, failed]);
        if (result.startsWith("error")) throw Error(`${name}: ${result}`);
        fs.writeFileSync(`${out}.${name}.raw`, Buffer.from(result, "base64"));
        console.log(name);
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
