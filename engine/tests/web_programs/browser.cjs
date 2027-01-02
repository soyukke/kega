const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const [site, out] = process.argv.slice(2);
const [WEAK, LEAVES, EARLY, LATE] = [1, 2, 3, 4];
const LATE_FILE = "late.glb";
const SMOOTHED = [
  { look: "look_two", counts: [4], used: 4 },
  { look: "look_two", counts: [8, 4, 2], used: 2 },
  { look: "look_eight", counts: [4, 2], used: 4 },
  { look: "look_two", counts: [], used: 0 },
];
const IN_AN_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

function install({ counts, lossy }) {
  const queue = [];
  window.requestAnimationFrame = (call) => queue.push(call);
  window.cancelAnimationFrame = () => {};
  let clock = 0;
  window.pump = (times) => {
    for (let k = 0; k < times; k += 1) {
      clock += 1000 / 60;
      for (const call of queue.splice(0)) call(clock);
    }
  };
  const seen = (window.seen = { links: 0, samples: new Set(), least: new Set() });
  const gl = WebGL2RenderingContext.prototype;
  const { getInternalformatParameter, renderbufferStorageMultisample, linkProgram, shaderSource } = gl;
  Object.assign(gl, {
    getInternalformatParameter(...args) {
      return counts && args[2] === this.SAMPLES ? new Int32Array(counts) : getInternalformatParameter.apply(this, args);
    },
    renderbufferStorageMultisample(target, samples, ...rest) {
      seen.samples.add(samples);
      return renderbufferStorageMultisample.call(this, target, samples, ...rest);
    },
    linkProgram(program) {
      seen.links += 1;
      return linkProgram.call(this, program);
    },
    shaderSource(shader, text) {
      const least = /if \( diffuseColor\.a < ([\d.]+) \) discard/.exec(text);
      if (least) seen.least.add(Number(least[1]));
      return shaderSource.call(this, shader, text);
    },
  });
  const { createImageBitmap } = window;
  // WHY: WebKit drops the colors of see-through pixels even with premultiplyAlpha "none". A 2D canvas drops them in every browser.
  if (lossy) window.createImageBitmap = async (source, options) => {
    const whole = await createImageBitmap(source, options);
    const canvas = new OffscreenCanvas(whole.width, whole.height);
    canvas.getContext("2d").drawImage(whole, 0, 0);
    return createImageBitmap(canvas, options);
  };
  window.shoot = () => {
    const copy = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d", { willReadFrequently: true });
    copy.drawImage(document.querySelector("#stage canvas"), 0, 0, 640, 360);
    const bytes = copy.getImageData(0, 0, 640, 360).data;
    let text = "";
    for (let k = 0; k < bytes.length; k += 32768) text += String.fromCharCode(...bytes.subarray(k, k + 32768));
    return btoa(text);
  };
}

function apart(a, b) {
  let far = 0;
  for (let k = 0; k < a.length; k += 4) far += [0, 1, 2].some((c) => Math.abs(a[k + c] - b[k + c]) > 2);
  return far;
}

async function open(browser, { look = "look", counts, lossy, userAgent } = {}) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1, userAgent });
  const errors = [];
  let release;
  const gate = new Promise((done) => (release = done));
  page.on("pageerror", (error) => errors.push(String(error.stack || error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.route("http://localhost/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    const file = path.join(site, name);
    if (name.endsWith(LATE_FILE)) await gate;
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    if (name !== "dist/app.mjs") return route.fulfill({ path: file });
    const text = fs.readFileSync(file, "utf8").replace("export async function instantiateKizu(", "async function original(");
    return route.fulfill({ contentType: "text/javascript", body: `${text}
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        return { ...program, exports: { ...program.exports, look: program.exports.${look} } };
      }` });
  });
  await page.addInitScript(install, { counts, lossy });
  await page.goto("http://localhost/index.html");
  const ready = (key) => page.waitForFunction((at) => window[at], key, { timeout: 30000, polling: 50 }).catch((error) => {
    throw new Error([error.message, ...errors].join("\n"));
  });
  await ready("kegaStarted");
  await page.evaluate(() => window.pump(1));
  await ready("kegaLoaded");
  const show = async (which, label) => {
    await page.keyboard.press(String.fromCharCode(97 + which));
    const pixels = await page.evaluate(() => {
      window.pump(6);
      return window.shoot();
    });
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      await page.screenshot({ path: path.join(out, `${label}.png`) });
    }
    return Buffer.from(pixels, "base64");
  };
  const arrive = async () => {
    release();
    await ready("kegaLaterLoaded");
  };
  const close = async () => {
    assert.deepEqual(errors, []);
    await page.close();
  };
  return { page, show, arrive, close, links: () => page.evaluate(() => window.seen.links) };
}

const CHECKS = {
  async smoothed(name, browser) {
    for (const { look, counts, used } of SMOOTHED) {
      const { page, show, close } = await open(browser, { look, counts });
      await show(WEAK, `${name}-smoothed-${look}-${counts.join("")}`);
      const seen = await page.evaluate(() => ({ samples: [...window.seen.samples], least: [...window.seen.least] }));
      assert.deepEqual(seen, { samples: used > 0 ? [used] : [], least: [used > 0 ? 0.5 / used : 0.5] }, `${name}: ${look} on a GPU that has ${counts} samples`);
      await close();
    }
  },
  async colors(name, browser) {
    const plain = await open(browser);
    const whole = await plain.show(WEAK, `${name}-colors`);
    await plain.close();
    const poor = await open(browser, { lossy: name === "chrome", userAgent: IN_AN_APP });
    const far = apart(whole, await poor.show(WEAK, `${name}-colors-app`));
    assert.equal(far, 0, `${name}: a browser whose bitmaps lose the colors of see-through pixels draws the same cut-out`);
    await poor.close();
  },
  async twins(name, browser) {
    const { show, close, links } = await open(browser);
    await show(WEAK, `${name}-weak`);
    const one = await links();
    await show(LEAVES, `${name}-leaves`);
    assert.equal(await links(), one, `${name}: materials that differ in how much light they let through share their shaders`);
    await close();
  },
  async latecomer(name, browser) {
    const { show, arrive, close, links } = await open(browser);
    const early = await show(EARLY, `${name}-early`);
    const before = await links();
    await arrive();
    const late = await show(LATE, `${name}-late`);
    assert.equal(apart(early, late), 0, `${name}: a mesh that comes after the contact shadows is drawn like one that came before`);
    assert.equal(await links(), before, `${name}: a mesh that comes after the contact shadows makes no new shader`);
    await close();
  },
};

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      for (const check of Object.values(CHECKS)) await check(name, browser);
    } finally {
      await browser.close();
    }
    console.log(`web programs: ${name} ok`);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
