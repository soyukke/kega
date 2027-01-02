const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { site, serve, inBrowsers } = require("./site.cjs");

const PAGE = fs.readFileSync(path.join(site, "index.html"), "utf8");
const SOUND = fs.readFileSync(path.join(site, "audio/roll.wav"));
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const OTHERS = ["fr", "de", "es", "it"];
const FILES = {
  "engine/texts.txt": OTHERS.map((code) => `${code}\n`).join(""),
  "engine/images.txt": OTHERS.map((code) => `${code}/sign.png\n`).join(""),
  "images/sign.png": PIXEL,
  ...Object.fromEntries(OTHERS.flatMap((code) => [[`texts/${code}.txt`, ""], [`fonts/${code}.ttf`, "font"], [`images/${code}/sign.png`, PIXEL]])),
};
const TEXT = 4;
const IMAGE = 6;
const SAVED = 29;
const LANGUAGE = 20;
const PHOTO = 31;

// WHY: tilt は言語ごとの書体も画像も持たないので、wasm が渡したことにする。写真 (note_photo) は GPU が落ちると戻らないので、撮れなかったことにする。
async function dress(page) {
  await page.addInitScript(() => {
    const { imports } = WebAssembly.Module;
    WebAssembly.Module.imports = (module) => [...imports(module), ...["give_image", "give_language_font", "give_note"].map((name) => ({ module: "host", name, kind: "function" }))];
    window.FontFace = class {
      load = async () => this;
    };
    Object.assign(FontFaceSet.prototype, { add() {}, load: async () => [] });
  });
  await page.route("**/dist/app.mjs", async (route) => {
    const response = await route.fetch();
    const module = (await response.text()).replace("export async function instantiateKizu(", "async function original(");
    await route.fulfill({ response, body: `${module}
      import { LANGUAGE } from "../engine/text.js";
      export async function instantiateKizu(source, options) {
        const { host } = options;
        const program = await original(source, options);
        const words = { readBytes: (text) => new TextEncoder().encode(text) };
        const kega = (window.kega = { told: [], saved: [], notes: [], shot: false, rush: 0, still: false });
        return { ...program, exports: { ...program.exports,
          images: () => host.give_image(words, 0, "sign.png"),
          language_fonts() {
            for (const code of ${JSON.stringify(OTHERS)}) host.give_language_font(words, LANGUAGE[code], code + ".ttf", 0, code, 0);
          },
          app_event(app, kind, a, b, c) {
            if (kind === ${LANGUAGE}) kega.told.push(Object.keys(LANGUAGE).find((code) => LANGUAGE[code] === a));
            if (kind === ${SAVED}) kega.saved.push([a, b, c]);
            if (kind === ${PHOTO}) kega.shot = true;
            return program.exports.app_event(app, kind, a, kind === ${PHOTO} ? 1 : b, c);
          },
          app_frame(app, micros) {
            if (kega.still) return 0;
            if (kega.rush === 0) return program.exports.app_frame(app, micros);
            kega.rush -= 1;
            return program.exports.app_frame(app, 100000);
          },
          app_emit(app) {
            program.exports.app_emit(app);
            for (const [kind, a, b] of kega.notes.splice(0)) host.give_note(words, kind, a === "language" ? LANGUAGE[b] : a, a === "language" ? 0 : b, 0);
          },
        } };
      }` });
  });
}

async function open(browser, { query = "?mute=1&lang=en", times, take = () => false, before = async () => {}, page = PAGE } = {}) {
  const lost = new Map();
  const asked = [];
  const server = await serve(page, (name, response) => {
    asked.push(name);
    if (lost.has(name)) {
      const how = lost.get(name);
      if (how === "gone") response.writeHead(404).end();
      if (how === "cut") response.destroy();
      return true;
    }
    if (take(name, response)) return true;
    if (FILES[name] === undefined) return false;
    return response.writeHead(200).end(FILES[name]);
  }, times);
  const tab = await browser.newPage({ viewport: { width: 640, height: 360 } });
  tab.setDefaultTimeout(60000);
  const problems = [];
  tab.on("pageerror", (error) => problems.push(String(error.stack || error)));
  await dress(tab);
  await before(tab);
  await tab.goto(server.url + query);
  async function close() {
    assert.deepEqual(problems, []);
    await tab.close();
    server.close();
  }
  return { tab, lost, asked, close };
}

const started = (frame) => frame.waitForFunction(() => window.kegaLoaded);

async function language(name, browser) {
  const { tab, lost, close } = await open(browser, { times: { "engine/host.js": { LANGUAGE_LIMIT: 1000 } } });
  await started(tab);
  const wanted = ["en"];
  async function turn(codes, ...want) {
    await tab.evaluate((codes) => window.kega.notes.push(...codes.map((code) => [1005, "language", code])), codes);
    wanted.push(...want);
    await tab.waitForFunction((count) => window.kega.told.length >= count, wanted.length).catch(() => {});
    assert.deepEqual(await tab.evaluate(() => window.kega.told), wanted, `${name}: every switch is answered with the language that is used`);
    assert.equal(await tab.evaluate(() => document.documentElement.lang), want.at(-1));
  }
  for (const [code, file, how] of [["fr", "texts/fr.txt", "cut"], ["de", "fonts/de.ttf", "gone"], ["es", "images/es/sign.png", "cut"], ["it", "fonts/it.ttf", "silent"]]) {
    lost.set(file, how);
    await turn([code], "en");
    lost.delete(file);
    if (how !== "silent") await turn([code, "en"], code, "en");
  }
  lost.set("texts/fr.txt", "cut");
  await turn(["es", "it", "de"], "es", "es", "de");
  await close();
}

async function storage(name, browser) {
  const deny = (tab) => tab.addInitScript(() => Object.defineProperty(window, "localStorage", { get() {
    throw new DOMException("The operation is insecure.", "SecurityError");
  } }));
  const denied = await open(browser, { before: deny });
  await save(denied.tab);
  await denied.close();
  const frame = await open(browser, { query: "", page: `<!doctype html><iframe sandbox="allow-scripts" src="game?mute=1&lang=en" style="width: 640px; height: 360px"></iframe>`, take: (file, response) => file === "game" && response.writeHead(200, { "content-type": "text/html" }).end(PAGE) });
  await frame.tab.waitForSelector("iframe");
  const inside = await (await frame.tab.$("iframe")).contentFrame();
  assert.equal(await inside.evaluate(() => origin), "null");
  await save(inside);
  await frame.close();

  async function save(page) {
    await started(page);
    await page.evaluate(() => window.kega.notes.push([1001, 3, 7]));
    await page.waitForFunction(() => window.kega.saved.length > 0);
    assert.deepEqual(await page.evaluate(() => window.kega.saved), [[1, 3, 1]], `${name}: a page without localStorage starts, and a save is told as failed`);
  }
}

async function sounds(name, browser) {
  await Promise.all([true, false].map(async (first) => {
    const cuts = { "audio/manifest.json": 1, "audio/roll.wav": 2 };
    const times = { "engine/first-assets.js": { KEEP: 20000 } };
    const { tab, asked, close } = await open(browser, { times, before: (tab) => (first ? tab.route("**/main.js", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace("first: { sounds: [] },", "") });
    }) : undefined), take(file, response) {
      if (!(cuts[file] > 0)) return false;
      cuts[file] -= 1;
      response.writeHead(200, { "content-length": SOUND.length }).write(SOUND.subarray(0, 100), () => response.destroy());
      return true;
    } });
    await tab.waitForFunction(() => window.kegaLaterLoaded);
    assert.deepEqual(await tab.evaluate(() => window.kegaLaterLoaded), [], `${name}: a sound that was cut is read again`);
    assert.deepEqual(["audio/manifest.json", "audio/roll.wav"].map((file) => asked.filter((each) => each === file).length), [2, 3]);
    await close();
  }));
}

// WHY: WEBGL_lose_context は 2D の canvas を壊さないので、GPU のプロセスを止める。WebKit はその番号を教えないので、重ねる画面が黙って空になり頁に戻る所をまねる。
async function crash(name, browser) {
  const { tab, close } = await open(browser);
  await started(tab);
  const word = { kind: TEXT, text: 0, x: 400, y: 300, w: 0, h: 200, flip: 200, rot: 0, color: 0xffffff, alpha: 1000, alpha2: 1000, line: 0, line2: 0, dash: 0, align: 1, clipW: -1 };
  await tab.evaluate(async (items) => {
    const { drawOverlay } = await import("./engine/overlay.js");
    const icon = Object.assign(new Image(), { src: "images/sign.png" });
    await icon.decode();
    const copy = () => Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d");
    const pictures = {};
    document.addEventListener("webglcontextrestored", () => (window.back = true), true);
    window.shoot = async (when) => {
      for (let k = 0; k < 4; k += 1) await new Promise(requestAnimationFrame);
      const pens = [...document.querySelectorAll("#stage canvas")].map((canvas) => {
        const pen = copy();
        pen.drawImage(canvas, 0, 0, 640, 360);
        return pen;
      });
      const kept = copy();
      drawOverlay(kept, 640, 360, items, ["H"], { images: [icon] });
      pictures[when] = [...pens, kept].map((pen) => pen.getImageData(0, 0, 640, 360).data);
    };
    window.painted = 0;
    const pen = document.querySelector("#stage canvas.overlay").getContext("2d");
    const { clearRect } = pen;
    pen.clearRect = (...area) => {
      window.painted += 1;
      clearRect.apply(pen, area);
    };
    window.wipe = () => clearRect.call(pen, 0, 0, 9999, 9999);
    window.apart = () => pictures.before.map((picture, k) => [picture.some((value) => value > 0), picture.reduce((most, value, at) => Math.max(most, Math.abs(value - pictures.after[k][at])), 0)]);
  }, [word, { ...word, kind: IMAGE, x: 900, w: 200, flip: 0, color: 0x40c0ff }]);
  // WHY: 始めの 1.6 秒に出る 2 つ目のカメラの絵 (add_view) は、重ねる画面を毎コマ塗らせ、塗り直しの抜けを隠すので、消えるまで進める。
  await tab.waitForFunction(() => window.kega.shot);
  await tab.evaluate(() => (window.kega.rush = 20));
  await tab.waitForFunction(() => window.kega.rush === 0);
  const painted = await tab.evaluate(async () => {
    window.kega.still = true;
    await window.shoot("before");
    window.painted = 0;
    await window.shoot("before");
    return window.painted;
  });
  assert.equal(painted, 0);
  if (name === "chrome") {
    const { processInfo } = await (await browser.newBrowserCDPSession()).send("SystemInfo.getProcessInfo");
    process.kill(processInfo.find(({ type }) => type === "GPU").id, "SIGKILL");
    await tab.waitForFunction(() => window.back);
  } else {
    await tab.evaluate(() => {
      window.wipe();
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }
  const apart = await tab.evaluate(async () => {
    const until = performance.now() + 10000;
    do await window.shoot("after");
    while (window.apart().some(([, most]) => most > 2) && performance.now() < until);
    return window.apart();
  });
  assert.equal(apart.length, 3);
  for (const [drawn, most] of apart) assert.ok(drawn && most <= 2, `${name}: the stage, the overlay and the kept pictures come back after the GPU process is gone: ${JSON.stringify(apart)}`);
  await close();
}

inBrowsers(async (name, browser) => {
  await Promise.all([language, storage, sounds].map((check) => check(name, browser)));
  await crash(name, browser);
  console.log(`web boot recovery: ${name} ok`);
});
