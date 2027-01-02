// event_stage_pixels を本物のブラウザの Web の host で確かめる。hello の Web 版を開き、App に届いた event_stage_pixels (36) を
// 包んだ app_event で集めて、重ねる 2D の canvas の大きさと比べる: 始めに届く、大きさが変わると届く、同じ値は続けて送らない、
// devicePixelRatio (1・2・既定の上限の 2 を超える 3) を掛けた画素、maxPixelRatio: 3 なら 3 倍の画素でボタンの当たりも同じ、?verify の App には録画の大きさ (1280×720)。
// 指が主の端末では、最初のコマより前に event_pointer_kind (23) が 1 度だけ指と届く (?at も同じ)。
// note_image (1003) で保存した PNG は、縦長の舞台なら 675x1200、横長なら 1200x675 の枠に収まり、start の image があればその大きさになる。
//   node engine/tests/stage_pixels/web.cjs <site の dir>
const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const EVENT = 36;
const ASK_MS = 1500;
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
        window.pointerEvents = [];
        window.buttonPresses = [];
        window.pointerKinds = [];
        let drawn = 0;
        return { ...program, exports: { ...program.exports, app_emit(app) {
          drawn += 1;
          program.exports.app_emit(app);
          if (!window.saveImage) return;
          window.saveImage = false;
          args[1].host.give_note(null, 1003, 0, 0, 0);
        }, app_event(app, kind, a, b, c) {
          if (kind === 23) window.pointerKinds.push([a, drawn > 0]);
          if (kind === ${EVENT}) window.stagePixels.push([app, a, b]);
          if (kind === 2) window.buttonPresses.push(a);
          if (kind === 2 || kind === 3 || kind === 4 || kind === 13) window.pointerEvents.push([kind, c]);
          return program.exports.app_event(app, kind, a, b, c);
        } } };
      }` });
  });
}

function startWith(page, options) {
  return page.route("**/main.js", async (route) => {
    const response = await route.fetch();
    const text = (await response.text()).replace("import { start }", "import { start as begin }");
    const body = `${text}\nfunction start(config) { begin({ ...config, ${options} }); }`;
    await route.fulfill({ response, body });
  });
}

const settle = (page) => page.waitForTimeout(400);
const canvas = (page) => page.evaluate(() => {
  const layer = document.querySelector("#stage canvas.overlay");
  const box = document.querySelector("#stage").getBoundingClientRect();
  return { width: layer.width, height: layer.height, css: box.width, ratio: devicePixelRatio };
});
const told = (page) => page.evaluate(() => window.stagePixels);

async function open(browser, url, scale, problems, ready = () => window.kegaStarted === true, cap) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.stack || error}`));
  await wrapKizu(page);
  if (cap !== undefined) await startWith(page, `maxPixelRatio: ${cap}`);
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

async function checkMiddleButton(page) {
  const result = await page.evaluate(() => {
    const stage = document.querySelector("#stage");
    const canvas = stage.querySelector("canvas.overlay");
    const box = stage.getBoundingClientRect();
    const link = stage.appendChild(document.createElement("a"));
    const fire = (target, type, button, buttons) => {
      const EventType = type === "mousedown" ? MouseEvent : PointerEvent;
      const event = new EventType(type, {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button, buttons,
        clientX: box.left + box.width / 2, clientY: box.top + box.height / 2,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    window.pointerEvents.length = 0;
    const down = fire(canvas, "pointerdown", 1, 4);
    fire(canvas, "pointermove", -1, 4);
    fire(canvas, "pointerup", 1, 0);
    const middle = fire(canvas, "auxclick", 1, 0);
    const right = fire(canvas, "auxclick", 2, 0);
    const overlay = fire(link, "pointerdown", 1, 4) || fire(link, "mousedown", 1, 4) || fire(link, "auxclick", 1, 0);
    link.remove();
    fire(stage, "pointerdown", 1, 4);
    window.dispatchEvent(new Event("blur"));
    const left = fire(canvas, "pointerdown", 0, 1);
    const mouseDown = fire(canvas, "mousedown", 0, 1);
    const chord = fire(canvas, "mousedown", 1, 5);
    fire(canvas, "pointerup", 0, 0);
    return { down, middle, right, overlay, left, mouseDown, chord, events: window.pointerEvents };
  });
  assert.deepEqual(result, {
    down: true, middle: true, right: false, overlay: false, left: false, mouseDown: false, chord: true,
    events: [[3, 1], [4, 1], [3, 1], [13, 1], [3, 1], [4, 1], [13, 1], [3, 1], [2, 0], [13, 0]],
  });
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
      if (scale === 1) await checkMiddleButton(page);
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
  await checkRaisedCap(name, browser, base, problems);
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

function buttonGrid(page) {
  return page.evaluate(() => {
    const layer = document.querySelector("#stage canvas.overlay");
    const box = layer.getBoundingClientRect();
    const steps = 48;
    const grid = [];
    for (let k = 0; k < steps * steps; k += 1) {
      const clientX = box.left + (box.width * ((k % steps) + 0.5)) / steps;
      const clientY = box.top + (box.height * (Math.floor(k / steps) + 0.5)) / steps;
      window.buttonPresses.length = 0;
      for (const type of ["pointerdown", "pointerup"]) {
        layer.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY }));
      }
      grid.push(window.buttonPresses[0] ?? -1);
    }
    return grid;
  });
}

async function checkRaisedCap(name, browser, base, problems) {
  const grids = [];
  for (const [scale, cap, ratio] of [[1, undefined, 1], [3, 3, 3], [3, 9, 3], [3, 0, 1]]) {
    const label = `${name} scale ${scale} maxPixelRatio ${cap}`;
    const { context, page } = await open(browser, `${base}/?mute=1`, scale, problems, undefined, cap);
    try {
      const size = await canvas(page);
      if (Math.abs(size.width - Math.round(size.css * ratio)) > 1) problems.push(`${label}: canvas ${size.width} for ${size.css} css px x ${ratio}`);
      same(label, (await told(page)).at(-1).slice(1), [size.width, size.height], problems);
      grids.push(await buttonGrid(page));
    } finally {
      await context.close();
    }
  }
  assert.ok(grids[0].some((id) => id >= 0), `${name}: no button found`);
  for (const grid of grids.slice(1)) assert.deepEqual(grid, grids[0]);
}

async function checkPointerKind(name, browser, base) {
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const cases = [
    ["phone", phone, "?mute=1", () => window.kegaStarted === true, [[1, false]]],
    ["phone ?at", phone, `?at=1#1:${SOLUTION}`, () => document.title === "still 1", [[1, false]]],
    ["phone ?record", phone, `?record=probe&size=9x16#1:${SOLUTION}`, () => document.title === "recorded probe", [[1, false]]],
    ["desk", { viewport: { width: 1280, height: 720 } }, "?mute=1", () => window.kegaStarted === true, []],
  ];
  for (const [label, device, query, ready, want] of cases) {
    const context = await browser.newContext(device);
    try {
      const page = await context.newPage();
      await wrapKizu(page);
      await page.route(/\/(frames|audio|done)\?name=probe/, (route) => route.fulfill({ status: 204 }));
      await page.goto(`${base}/${query}`);
      await page.waitForFunction(ready, null, { timeout: 120000 });
      await settle(page);
      const kinds = () => page.evaluate(() => window.pointerKinds);
      assert.deepEqual(await kinds(), want, `${name} ${label}: told at the start`);
      if (device.hasTouch) await page.touchscreen.tap(195, 420);
      else await page.mouse.move(640, 360);
      await settle(page);
      assert.deepEqual(await kinds(), device.hasTouch ? want : [[0, true]], `${name} ${label}: told after the first input`);
      console.log(`pointer kind: ${name} ${label} ok`);
    } finally {
      await context.close();
    }
  }
}

async function checkSavedImage(name, browser, base) {
  const asked = "image: { width: 1200, height: 675 }";
  for (const [label, width, height, want, options] of [["tall", 390, 844, [554, 1200]], ["wide", 1280, 720, [1200, 675]], ["tall, asked", 390, 844, [1200, 675], asked]]) {
    const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
    try {
      const page = await context.newPage();
      await wrapKizu(page);
      if (options) await startWith(page, options);
      await page.goto(`${base}/?mute=1`);
      await page.waitForFunction(() => window.kegaStarted === true, null, { timeout: 120000 });
      await page.addStyleTag({ content: "#stage { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none; aspect-ratio: auto; }" });
      await settle(page);
      const [download] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => { window.saveImage = true; })]);
      const png = fs.readFileSync(await download.path());
      assert.equal(png.toString("latin1", 1, 4), "PNG", `${name} ${label}: not a PNG`);
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], want, `${name} ${label}: size of the saved image`);
      if (label === "tall") {
        await page.waitForTimeout(ASK_MS);
        const kept = await page.evaluate((url) => fetch(url).then((response) => response.blob()).then((blob) => blob.size, String), download.url());
        assert.equal(kept, png.length, `${name}: the image is still there when a browser asks before it saves`);
      }
      console.log(`saved image: ${name} ${label} ${want.join("x")} ok`);
    } finally {
      await context.close();
    }
  }
}

async function checkHeadlessAudio(name, browser, base) {
  const cases = [
    ["?mute=1", () => Array.isArray(window.kegaLaterLoaded)],
    ["", () => Array.isArray(window.kegaLaterLoaded)],
    ["?at=1", () => document.title === "still 1"],
    ["?verify", () => Boolean(window.verified)],
    ["?record=probe&size=16x9", () => document.title === "recorded probe"],
  ];
  for (const [query, ready] of cases) {
    const page = await browser.newPage();
    try {
      const recording = query.includes("record=");
      const errors = [];
      const assets = new Set();
      let audioLog;
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith("/audio/")) assets.add(url.pathname);
        if (url.pathname === "/audio") audioLog = request.postDataJSON();
      });
      await page.addInitScript((muted) => {
        globalThis.__kegaMute = muted;
        globalThis.audioStarts = 0;
        globalThis.audioDecodes = 0;
        for (const key of ["AudioContext", "webkitAudioContext"]) {
          if (typeof globalThis[key] !== "function") continue;
          globalThis[key] = class {
            constructor() {
              globalThis.audioStarts += 1;
              throw new Error("Hardware AudioContext in a headless mode");
            }
          };
        }
        const decode = OfflineAudioContext.prototype.decodeAudioData;
        OfflineAudioContext.prototype.decodeAudioData = function(...args) {
          globalThis.audioDecodes += 1;
          return decode.apply(this, args);
        };
      }, query === "");
      if (recording) {
        await page.route(/\/(frames|audio|done)\?name=probe/, (route) => route.fulfill({ status: 204 }));
      }
      await page.goto(`${base}/${query}#1:${SOLUTION}`);
      await page.waitForFunction(ready, null, { timeout: 30000 });
      if (!recording) {
        await page.keyboard.press("ArrowRight");
        const output = await page.evaluate(async () => {
          const sound = await import("/engine/audio.js");
          sound.unlock();
          sound.play("bump");
          sound.music("theme");
          sound.loop(0, "bump", 1, 1);
          return [sound.ensureContext(), sound.voice()];
        });
        assert.deepEqual(output, [null, null]);
      }
      const { audioStarts, audioDecodes } = await page.evaluate(() => ({ audioStarts, audioDecodes }));
      assert.equal(audioStarts, 0);
      assert.deepEqual(errors, []);
      if (recording) {
        assert.equal(audioDecodes, 0);
        assert.deepEqual([...assets], ["/audio/manifest.json"]);
        assert.ok(audioLog.seconds > 0);
        assert.ok(audioLog.events.some((event) => event.type === "music" && event.files.some(({ file }) => file === "bgm_theme.wav")));
        assert.ok(audioLog.events.some((event) => event.type === "se" && event.file === "bump.wav"));
        assert.ok(audioLog.events.every((event) => event.at >= 0 && event.at < audioLog.seconds));
      } else {
        assert.ok(assets.has("/audio/manifest.json"));
        assert.ok(assets.has("/audio/bgm_theme.wav"));
        assert.ok(assets.has("/audio/bump.wav"));
        if (query === "?mute=1" || query === "") {
          assert.deepEqual(await page.evaluate(() => window.kegaLaterLoaded), []);
        }
        if (query === "?mute=1") {
          await page.route("**/audio/bump.wav", (route) => route.fulfill({ status: 404 }));
          const failed = await page.evaluate(async () => {
            const sound = await import("/engine/audio.js");
            return sound.fetchSounds(["bump"]);
          });
          assert.deepEqual(failed, ["bump: HTTP 404"]);
        }
      }
      console.log(`headless audio: ${name} ${query || "__kegaMute"} ok`);
    } catch (error) {
      throw new Error(`headless audio: ${name} ${query || "__kegaMute"}`, { cause: error });
    } finally {
      await page.close();
    }
  }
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
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] }), true]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE }), false]);
  const problems = [];
  try {
    for (const [name, launch, cdp] of kinds) {
      const browser = await launch();
      try {
        await checkPointerKind(name, browser, base);
        await checkSavedImage(name, browser, base);
        problems.push(...(await check(name, browser, base, cdp)));
        await checkHeadlessAudio(name, browser, base);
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
