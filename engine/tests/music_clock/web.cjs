const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wav": "audio/wav", ".wasm": "application/wasm", ".txt": "text/plain" };
const LATE_MS = 1200;
const STALL_MS = 1500;

function serve(root) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://x");
    if (url.pathname === "/stall") return void setTimeout(() => response.end("ok"), STALL_MS);
    const file = path.join(root, decodeURIComponent(url.pathname.replace(/\/$/, "/index.html")));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404);
      return void response.end();
    }
    setTimeout(() => {
      response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      response.end(fs.readFileSync(file));
    }, path.basename(file) === "bgm_theme.wav" ? LATE_MS : 0);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

async function offline(name, browser, base) {
  const page = await browser.newPage();
  let finish, fail;
  const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  page.on("pageerror", (error) => fail(Error(`${name}: ${error.stack || error}`)));
  page.on("crash", () => fail(Error(`${name}: page crashed`)));
  await page.exposeFunction("clockDone", (text) => finish(text));
  await page.goto(`${base}/clock.html?mute=1`);
  const text = await done;
  await page.close();
  if (text.startsWith("error")) throw Error(`${name}: ${text}`);
  return JSON.parse(text);
}

const probe = () => {
  const log = (window.clockLog = { rows: [], micros: 0, starts: [], context: null, read: 0 });
  const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor(...args) {
      super(...args);
      log.context = this;
    }
    get currentTime() {
      return (log.read = super.currentTime);
    }
    createBufferSource() {
      const source = super.createBufferSource();
      const start = source.start.bind(source);
      source.start = (at, offset) => {
        if (source.loop) log.starts.push(at);
        start(at, offset);
      };
      return source;
    }
  };
};

// WHY: 無音の Chrome と WebKit は頁を隠せないので、隠れた印・知らせ・止まるコマの 3 つをまねる。WebKit には消音が無く、出口につながない。
const cover = () => {
  const Probe = window.AudioContext;
  window.AudioContext = class extends Probe {
    get destination() {
      return (this.nowhere ??= super.createGain());
    }
  };
  const frame = window.requestAnimationFrame.bind(window);
  const held = [];
  let hidden = false;
  Object.defineProperty(document, "hidden", { get: () => hidden });
  window.requestAnimationFrame = (call) => (hidden ? held.push(call) : frame(call));
  window.coverPage = (value) => {
    hidden = value;
    document.dispatchEvent(new Event("visibilitychange"));
    if (!hidden) held.splice(0).forEach(frame);
  };
};

function wrapKizu(page) {
  return page.route("**/dist/app.mjs", async (route) => {
    const response = await route.fetch();
    const module = (await response.text()).replace("export async function instantiateKizu(", "async function original(");
    await route.fulfill({ response, body: `${module}
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        const log = window.clockLog;
        return { ...program, exports: { ...program.exports, app_frame(app, micros) {
          log.micros += micros;
          if (!log.before && log.micros > 2000000) {
            log.before = { rows: log.rows.slice(), starts: log.starts.slice(), micros: log.micros / 1000, state: log.context.state };
            console.log("clock 2 s");
          }
          return program.exports.app_frame(app, micros);
        }, app_event(app, kind, a, b, c) {
          if (kind === 38) log.rows.push([a, b, log.micros / 1000, log.read * 1000]);
          return program.exports.app_event(app, kind, a, b, c);
        } } };
      }` });
  });
}

const read = (page) => page.evaluate(() => ({ rows: clockLog.rows, starts: clockLog.starts, micros: clockLog.micros / 1000, before: clockLog.before, state: clockLog.context?.state ?? null }));

const loaded = (page) => page.waitForFunction(() => Array.isArray(window.kegaLaterLoaded), null, { timeout: 60000 });
const withPolicy = (policy) => launchChromium({ args: ["--mute-audio", `--autoplay-policy=${policy}`] });

async function live(site, base, launched, after, { ready = loaded, scripts = [probe] } = {}) {
  const browser = await launched;
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error.stack || error)));
    for (const script of scripts) await page.addInitScript(script);
    await wrapKizu(page);
    const opened = ready(page);
    await page.goto(`${base}/${site}/`);
    await opened;
    const got = await after(page);
    if (errors.length > 0) throw Error(errors.join("\n"));
    return got;
  } finally {
    await browser.close();
  }
}

// WHY: page.evaluate counts as a user gesture and lets the AudioContext start, so the locked page reports by itself.
(async () => {
  const [root, out] = process.argv.slice(2);
  const server = await serve(root);
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = { offline: {}, live: {} };
  try {
    const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
    if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
    for (const [name, launch] of kinds) {
      const browser = await launch();
      try {
        result.offline[name] = await offline(name, browser, base);
      } finally {
        await browser.close();
      }
    }
    const free = () => withPolicy("no-user-gesture-required");
    result.live.late = await live("watching", base, free(), async (page) => {
      await page.waitForFunction(() => clockLog.rows.length > 30);
      const before = await read(page);
      await page.evaluate(() => {
        const request = new XMLHttpRequest();
        request.open("GET", "/stall", false);
        request.send();
      });
      await page.waitForFunction((n) => clockLog.rows.length > n + 5, before.rows.length);
      const after = await read(page);
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => clockLog.rows.at(-1)[0] === -1);
      const cut = await page.evaluate(() => clockLog.micros);
      await page.waitForFunction((from) => clockLog.micros > from + 200000, cut);
      return { ...after, stalledAt: before.rows.length, ended: (await read(page)).rows.slice(after.rows.length) };
    });
    result.live.locked = await live("watching", base, withPolicy("document-user-activation-required"), async (page) => {
      await page.mouse.click(640, 25);
      await page.waitForFunction(() => clockLog.rows.length > 10);
      return read(page);
    }, { ready: (page) => page.waitForEvent("console", { predicate: (message) => message.text() === "clock 2 s", timeout: 60000 }) });
    result.live.plain = await live("plain", base, free(), async (page) => {
      await page.waitForFunction(() => clockLog.starts.length > 0 && clockLog.context.currentTime > 1);
      return read(page);
    });
    result.live.hidden = {};
    for (const [name, launch] of [["chrome", free], ...kinds.slice(1)]) {
      result.live.hidden[name] = await live("watching", base, launch(), async (page) => {
        await page.waitForFunction(() => clockLog.rows.length > 30);
        const heard = [];
        async function listen(ms) {
          await page.waitForTimeout(ms);
          heard.push(await page.evaluate(() => [clockLog.context.state, clockLog.context.currentTime]));
        }
        await page.evaluate(() => coverPage(true));
        await listen(300);
        await listen(700);
        const coveredAt = (await read(page)).rows.length;
        await page.evaluate(() => coverPage(false));
        await page.waitForFunction((count) => clockLog.rows.length > count + 10, coveredAt);
        await listen(0);
        return { ...(await read(page)), heard, coveredAt };
      }, { scripts: [probe, cover] });
    }
    fs.writeFileSync(out, JSON.stringify(result));
  } finally {
    server.closeAllConnections();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
