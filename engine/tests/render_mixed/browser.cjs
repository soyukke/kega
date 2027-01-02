const fs = require("node:fs");
const path = require("node:path");
const { launchChromium } = require("../../../tools/browser.cjs");

const [mode, web, out, ...rest] = process.argv.slice(2);
const NAMES = ["mixed", "fleet", "dynamic", "hud", "effects", "textured", "labels"];

function install() {
  const queue = [];
  window.requestAnimationFrame = (call) => queue.push(call);
  window.cancelAnimationFrame = () => {};
  let clock = 0;
  window.pump = () => {
    clock += 1000 / 60;
    for (const call of queue.splice(0)) call(clock);
  };
  const tally = { draws: 0, calls: 0, bytes: 0 };
  window.tally = tally;
  window.countCalls = () => {
    const gl = WebGL2RenderingContext.prototype;
    for (const name of Object.getOwnPropertyNames(gl)) {
      const found = Object.getOwnPropertyDescriptor(gl, name);
      if (typeof found.value !== "function" || name === "finish" || name === "flush") continue;
      const call = found.value;
      const drawn = /^draw(Arrays|Elements|RangeElements)/.test(name);
      const upload = /^buffer(Sub)?Data$/.test(name);
      gl[name] = function (...args) {
        tally.calls += 1;
        if (drawn) tally.draws += 1;
        if (upload) {
          const data = args[name === "bufferData" ? 1 : 2];
          if (ArrayBuffer.isView(data)) tally.bytes += args[4] ? args[4] * data.BYTES_PER_ELEMENT : data.byteLength;
        }
        if (name === "texSubImage2D" && ArrayBuffer.isView(args[8])) tally.bytes += args[4] * args[5] * 4 * args[8].BYTES_PER_ELEMENT;
        return call.apply(this, args);
      };
    }
  };
  window.stageContext = () => document.querySelector("#stage canvas").getContext("webgl2");
  window.pixels = () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: innerWidth, height: innerHeight });
    const g = canvas.getContext("2d", { willReadFrequently: true });
    for (const layer of document.querySelectorAll("#stage canvas")) {
      if (layer.style.display === "none") continue;
      g.globalCompositeOperation = layer.style.mixBlendMode === "plus-lighter" ? "lighter" : "source-over";
      g.drawImage(layer, 0, 0, canvas.width, canvas.height);
    }
    return g.getImageData(0, 0, canvas.width, canvas.height).data;
  };
}

async function open(browser, folder) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const root = path.resolve(folder);
  await page.route("**/*", (route) => {
    const file = path.join(root, new URL(route.request().url()).pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({ path: file, headers: { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" } });
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript(install);
  const ready = (name) => page.waitForFunction((key) => window[key], name, { timeout: 20000, polling: 50 }).catch((error) => {
    throw new Error([error.message, ...errors].join("\n"));
  });
  await page.goto("http://localhost/index.html");
  await ready("kegaStarted");
  await page.evaluate(() => window.pump());
  await ready("kegaLoaded");
  page.failures = errors;
  return page;
}

async function choose(page, which) {
  const key = String.fromCharCode(97 + which);
  await page.keyboard.press(key);
  await page.evaluate(async () => {
    do {
      window.pump();
      await new Promise((done) => setTimeout(done, 4));
    } while (window.kegaSettled === false);
  });
  await page.keyboard.press(key);
}

async function shots(browser) {
  fs.mkdirSync(out, { recursive: true });
  const page = await open(browser, web);
  for (let which = 0; which < NAMES.length; which += 1) {
    await choose(page, which);
    for (const [n, count] of [1, 24, 24].entries()) {
      const data = await page.evaluate((frames) => {
        for (let k = 0; k < frames; k += 1) window.pump();
        const bytes = window.pixels();
        let text = "";
        for (let j = 0; j < bytes.length; j += 32768) text += String.fromCharCode(...bytes.subarray(j, j + 32768));
        return btoa(text);
      }, count);
      fs.writeFileSync(path.join(out, `web${which}-${n}.raw`), Buffer.from(data, "base64"));
    }
  }
  if (page.failures.length > 0) throw new Error(page.failures.join("\n"));
}

async function time(browser, folder, which, frames) {
  const page = await open(browser, folder);
  await choose(page, which);
  const rows = await page.evaluate(async (count) => {
    const gl = window.stageContext();
    const dot = new Uint8Array(4);
    const settle = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot);
    for (let k = 0; k < 30; k += 1) window.pump();
    settle();
    const seen = [];
    for (let k = 0; k < count; k += 1) {
      const heap = performance.memory?.usedJSHeapSize ?? 0;
      const from = performance.now();
      window.pump();
      const script = performance.now();
      const grown = (performance.memory?.usedJSHeapSize ?? 0) - heap;
      settle();
      seen.push([script - from, performance.now() - from, grown]);
      if (k % 20 === 19) await new Promise((done) => setTimeout(done, 0));
    }
    window.countCalls();
    window.pump();
    return { seen, ...window.tally };
  }, frames);
  if (page.failures.length > 0) throw new Error(page.failures.join("\n"));
  await page.close();
  return rows;
}

async function count(browser) {
  const found = {};
  const page = await open(browser, web);
  await page.evaluate(() => window.countCalls());
  for (const [which, name] of NAMES.entries()) {
    await choose(page, which);
    found[name] = await page.evaluate(() => {
      for (let k = 0; k < 10; k += 1) window.pump();
      Object.assign(window.tally, { draws: 0, calls: 0, bytes: 0 });
      window.pump();
      return { ...window.tally };
    });
  }
  if (page.failures.length > 0) throw new Error(page.failures.join("\n"));
  fs.writeFileSync(out, JSON.stringify(found));
}

async function main() {
  const args = ["--enable-precise-memory-info", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--js-flags=--max-semi-space-size=64"];
  const browser = await launchChromium({ args });
  try {
    if (mode === "shots") {
      await shots(browser);
      return;
    }
    if (mode === "count") {
      await count(browser);
      return;
    }
    const which = Number(rest[0]);
    const result = await time(browser, web, which, Number(rest[1] ?? 120));
    fs.writeFileSync(out, JSON.stringify({ scene: NAMES[which], ...result }));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
