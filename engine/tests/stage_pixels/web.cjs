// event_stage_pixels を本物のブラウザの Web の host で確かめる。hello の Web 版を開き、App に届いた event_stage_pixels (36) を
// 包んだ app_event で集めて、重ねる 2D の canvas の大きさと比べる: 始めに届く、大きさが変わると届く、同じ値は続けて送らない、
// devicePixelRatio (1・2・上限の 2 を超える 3) を掛けた画素、?verify の App には録画の大きさ (1280×720)。
//   node engine/tests/stage_pixels/web.cjs <site の dir>
const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const EVENT = 36;
const SOLUTION = "LRRDDRRUURRRDDDD";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".txt": "text/plain", ".mp3": "audio/mpeg", ".wav": "audio/wav" };

function wrapKizu(page) {
  return page.route("**/dist/app.mjs", async (route) => {
    const response = await route.fetch();
    const module = (await response.text()).replace("export async function instantiateKizu(", "async function original(");
    await route.fulfill({ response, body: `${module}
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        window.stagePixels = [];
        return { ...program, exports: { ...program.exports, app_event(app, kind, a, b, c) {
          if (kind === ${EVENT}) window.stagePixels.push([app, a, b]);
          return program.exports.app_event(app, kind, a, b, c);
        } } };
      }` });
  });
}

const settle = (page) => page.waitForTimeout(400);
const canvas = (page) => page.evaluate(() => {
  const layer = document.querySelector("#stage canvas.overlay");
  const box = document.querySelector("#stage").getBoundingClientRect();
  return { width: layer.width, height: layer.height, css: box.width, ratio: devicePixelRatio };
});
const told = (page) => page.evaluate(() => window.stagePixels);

async function open(browser, url, scale, problems, ready = () => window.kegaStarted === true) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.stack || error}`));
  await wrapKizu(page);
  await page.goto(url);
  await page.waitForFunction(ready, null, { timeout: 120000 });
  await settle(page);
  return { context, page };
}

function same(label, got, want, problems) {
  if (got[0] !== want[0] || got[1] !== want[1]) problems.push(`${label}: told ${got.join("x")}, canvas ${want.join("x")}`);
  else console.log(`stage pixels web: ${label}: ${got.join("x")}`);
}

function noRepeats(label, events, problems) {
  for (let k = 1; k < events.length; k += 1) {
    if (events[k][1] === events[k - 1][1] && events[k][2] === events[k - 1][2]) problems.push(`${label}: ${events[k].slice(1).join("x")} sent twice in a row`);
  }
}

async function check(name, browser, base, cdp) {
  const problems = [];
  for (const scale of [1, 2, 3]) {
    const { context, page } = await open(browser, `${base}/?mute=1`, scale, problems);
    try {
      const first = await told(page);
      const app = first[0]?.[0];
      if (first.length === 0) {
        problems.push(`scale ${scale}: no event_stage_pixels at the start`);
        continue;
      }
      const size = await canvas(page);
      const ratio = Math.min(size.ratio, 2);
      if (Math.abs(size.width - Math.round(size.css * ratio)) > 1) problems.push(`scale ${scale}: canvas ${size.width} for ${size.css} css px x ${ratio}`);
      same(`${name} scale ${scale} start`, first.at(-1).slice(1), [size.width, size.height], problems);
      await page.setViewportSize({ width: 900, height: 700 });
      await settle(page);
      const resized = await told(page);
      const after = await canvas(page);
      if (resized.length <= first.length) problems.push(`scale ${scale}: no event after the resize`);
      same(`${name} scale ${scale} resized`, resized.at(-1).slice(1), [after.width, after.height], problems);
      if (cdp && scale === 1) {
        const session = await context.newCDPSession(page);
        await session.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 700, deviceScaleFactor: 2, mobile: false });
        await settle(page);
        const sharper = await told(page);
        const now = await canvas(page);
        if (now.ratio !== 2 || sharper.length <= resized.length) problems.push(`devicePixelRatio 1 -> 2 without a resize: ratio ${now.ratio}, events ${resized.length} -> ${sharper.length}`);
        same(`${name} devicePixelRatio 1 -> 2`, sharper.at(-1).slice(1), [now.width, now.height], problems);
      }
      const all = await told(page);
      if (all.some((e) => e[0] !== app)) problems.push(`scale ${scale}: events reached another App`);
      noRepeats(`${name} scale ${scale}`, all, problems);
    } finally {
      await context.close();
    }
  }
  const { context, page } = await open(browser, `${base}/?verify#1:${SOLUTION}`, 2, problems, () => Boolean(window.verified));
  try {
    const events = await told(page);
    const apps = new Map();
    for (const [app, a, b] of events) apps.set(app, [a, b]);
    const recorded = [...apps.values()].filter(([a, b]) => a === 1280 && b === 720).length;
    if (recorded < 2) problems.push(`?verify: ${recorded} Apps told 1280x720 (want the 2 passes): ${JSON.stringify(events)}`);
    else console.log(`stage pixels web: ${name} ?verify: ${recorded} passes told 1280x720`);
  } finally {
    await context.close();
  }
  return problems.map((p) => `${name}: ${p}`);
}

(async () => {
  const [root] = process.argv.slice(2);
  const server = http.createServer((request, response) => {
    const file = path.join(root, decodeURIComponent(new URL(request.url, "http://x").pathname.replace(/\/$/, "/index.html")));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    response.end(fs.readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const kinds = [["chrome", () => chromium.launch({ channel: "chrome", args: ["--mute-audio"] }), true]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE }), false]);
  const problems = [];
  try {
    for (const [name, launch, cdp] of kinds) {
      const browser = await launch();
      try {
        problems.push(...(await check(name, browser, base, cdp)));
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(`stage pixels web: ${p}`);
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
