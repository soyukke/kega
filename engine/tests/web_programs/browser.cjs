const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loseContext } = require("../reflect/lost.cjs");

const [site, out] = process.argv.slice(2);
const [NOTHING, WEAK, LEAVES, EARLY, LATE, NEWCOMERS, PLAIN, COATED, LIT, CROWDED, SPARKS, MIST] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const LATE_FILE = "late.glb";
const SMOOTHED = [
  { look: "look_two", counts: [4], used: 4 },
  { look: "look_two", counts: [8, 4, 2], used: 2 },
  { look: "look_eight", counts: [4, 2], used: 4 },
  { look: "look_two", counts: [], used: 0 },
];
const IN_AN_APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

function install({ counts, lossy, patient, heavy = 0 }) {
  const queue = [];
  window.requestAnimationFrame = (call) => queue.push(call);
  window.cancelAnimationFrame = () => {};
  let clock = 0;
  window.pump = (times) => {
    for (let k = 0; k < times; k += 1) {
      clock += 1000 / 60;
      seen.fresh = owed = 0;
      for (const call of queue.splice(0)) call(clock);
      seen.most = Math.max(seen.most, seen.fresh);
    }
  };
  // WHY: WebKit makes the page wait for the pipelines of the draws before, when the page next asks about a program.
  let owed = 0;
  let late = 0;
  const now = performance.now.bind(performance);
  performance.now = () => now() + late;
  const seen = (window.seen = { links: 0, draws: 0, waits: 0, cold: 0, fresh: 0, most: 0, known: 0, linking: new Set(), samples: new Set(), least: new Set() });
  const gl = WebGL2RenderingContext.prototype;
  const used = new WeakSet();
  let using = null;
  window.forget = () => Object.assign(seen, { waits: 0, cold: 0, most: 0, known: seen.links });
  // WHY: the sky is baked while the stage is made, before there is a frame to keep moving.
  window.hear = ({ phase }) => phase === "stage" && window.forget();
  const { getExtension, getInternalformatParameter, getProgramParameter, renderbufferStorageMultisample, linkProgram, shaderSource } = gl;
  for (const name of ["getProgramInfoLog", "getActiveUniform", "getActiveAttrib", "getUniformLocation", "getAttribLocation", "useProgram"]) {
    const real = gl[name];
    gl[name] = function (program, ...rest) {
      if (name === "useProgram") using = program;
      else [late, owed] = [late + owed, 0];
      seen.waits += seen.linking.delete(program);
      return real.call(this, program, ...rest);
    };
  }
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"]) {
    const real = gl[name];
    gl[name] = function (...args) {
      seen.draws += 1;
      if (!used.has(using)) {
        const [, , width, height] = this.getParameter(this.SCISSOR_BOX);
        used.add(using);
        owed += heavy;
        seen.fresh += 1;
        seen.cold += !this.isEnabled(this.SCISSOR_TEST) || width * height > 0;
      }
      return real.apply(this, args);
    };
  }
  Object.assign(gl, {
    getExtension(name) {
      return patient && name === "KHR_parallel_shader_compile" ? null : getExtension.call(this, name);
    },
    getProgramParameter(program, key) {
      const asking = key === 0x91b1;
      if (asking && window.stuck) return false;
      const value = getProgramParameter.call(this, program, key);
      if (value || !asking) seen.waits += seen.linking.delete(program) && !asking;
      return value;
    },
    getInternalformatParameter(...args) {
      return counts && args[2] === this.SAMPLES ? new Int32Array(counts) : getInternalformatParameter.apply(this, args);
    },
    renderbufferStorageMultisample(target, samples, ...rest) {
      seen.samples.add(samples);
      return renderbufferStorageMultisample.call(this, target, samples, ...rest);
    },
    linkProgram(program) {
      seen.links += 1;
      seen.linking.add(program);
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

async function open(browser, { look = "look", counts, lossy, patient, heavy, userAgent } = {}) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1, userAgent });
  const errors = [];
  let release;
  const gate = new Promise((done) => (release = done));
  page.on("pageerror", (error) => errors.push(String(error.stack || error)));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && !message.text().includes("GPU stall")) errors.push(message.text());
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
  await page.addInitScript(install, { counts, lossy, patient, heavy });
  await page.goto("http://localhost/index.html");
  const ready = (key) => page.waitForFunction((at) => window[at], key, { timeout: 30000, polling: 50 }).catch((error) => {
    throw new Error([error.message, ...errors].join("\n"));
  });
  await ready("kegaStarted");
  await page.evaluate(() => window.pump(1));
  await ready("kegaLoaded");
  const press = (which) => page.keyboard.press(String.fromCharCode(97 + which));
  const draw = async (frames, label) => {
    const pixels = await page.evaluate((times) => {
      window.pump(times);
      return window.shoot();
    }, frames);
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      await page.screenshot({ path: path.join(out, `${label}.png`) });
    }
    return Buffer.from(pixels, "base64");
  };
  const settle = () => page.evaluate(async (most) => {
    const end = performance.now() + most;
    do {
      if (performance.now() > end) throw new Error("something never comes back into the picture");
      await new Promise((done) => setTimeout(done, 4));
      window.pump(1);
    } while (!window.kegaSettled || window.seen.linking.size > 0);
    window.pump(window.seen.links - window.seen.known);
  }, 60000);
  const show = async (which, label) => {
    await press(which);
    await settle();
    await press(which);
    return draw(6, label);
  };
  const stick = (stuck) => page.evaluate((now) => (window.stuck = now), stuck);
  const state = () => page.evaluate(() => ({ settled: window.kegaSettled, links: window.seen.links, waits: window.seen.waits, cold: window.seen.cold }));
  const busy = () => page.evaluate(() => {
    const { draws } = window.seen;
    window.pump(1);
    return window.seen.draws - draws;
  });
  const arrive = async () => {
    release();
    await ready("kegaLaterLoaded");
  };
  const close = async () => {
    assert.deepEqual(errors, []);
    await page.close();
  };
  return { page, press, draw, settle, show, stick, state, busy, arrive, close };
}

const CHECKS = {
  async smoothed(name, browser) {
    for (const { look, counts, used } of SMOOTHED) {
      const { page, press, draw, close } = await open(browser, { look, counts });
      await press(WEAK);
      await draw(2, `${name}-smoothed-${look}-${counts.join("")}`);
      const seen = await page.evaluate(() => ({ samples: [...window.seen.samples], least: [...window.seen.least] }));
      assert.deepEqual(seen, { samples: used > 0 ? [used] : [], least: [used > 0 ? 0.5 / used : 0.5] }, `${name}: ${look} on a GPU that has ${counts} samples`);
      await close();
    }
  },
  async shared(name, browser) {
    const { show, arrive, close, state } = await open(browser);
    const madeBy = async (which, label) => {
      const { links } = await state();
      return [await show(which, `${name}-${label}`), (await state()).links - links];
    };
    const [whole] = await madeBy(WEAK, "weak");
    const poor = await open(browser, { lossy: name === "chrome", userAgent: IN_AN_APP });
    assert.equal(apart(whole, await poor.show(WEAK, `${name}-weak-app`)), 0, `${name}: a browser whose bitmaps lose the colors of see-through pixels draws the same cut-out`);
    await poor.close();
    const [, more] = await madeBy(LEAVES, "leaves");
    assert.equal(more, 0, `${name}: materials that differ in how much light they let through share their shaders`);
    const [early] = await madeBy(EARLY, "early");
    await arrive();
    const [late, extra] = await madeBy(LATE, "late");
    assert.equal(apart(early, late), 0, `${name}: a mesh that comes after the contact shadows is drawn like one that came before`);
    assert.equal(extra, 0, `${name}: a mesh that comes after the contact shadows makes no new shader`);
    await close();
  },
  async newcomers(name, browser) {
    const whole = await open(browser, { look: "look_shaded", patient: true });
    const taken = async ({ press, draw }, which, label) => {
      await press(which);
      return [await draw(1, `${name}-${label}-1`), await draw(1, `${name}-${label}-2`), await draw(4, `${name}-${label}-6`)];
    };
    const bare = await taken(whole, NOTHING, "bare");
    const full = await taken(whole, NEWCOMERS, "full");
    const coated = await taken(whole, COATED, "coated");
    const lit = await taken(whole, LIT, "lit");
    const sparks = await taken(whole, SPARKS, "sparks");
    await whole.close();

    for (const back of [false, true]) {
      const label = back ? "back" : "first";
      const first = await open(browser, { look: "look_shaded" });
      await first.show(NOTHING, `${name}-${label}`);
      if (back) await loseContext(first.page);
      await first.stick(true);
      (await taken(first, SPARKS, `${label}-sparks`)).forEach((shot, k) => assert.equal(apart(shot, sparks[k]), 0, `${name}: sparks are ready before the first one flies, and nothing is missing when the GPU comes back (${label} ${k})`));
      if (back) await first.page.evaluate(() => window.forget());
      const during = await taken(first, NEWCOMERS, `${label}-during`);
      during.forEach((shot, k) => assert.equal(apart(shot, bare[k]), 0, `${name}: what waits for its shaders leaves no part of itself in the picture, and the rest moves on (${label} ${k})`));
      assert(apart(during[0], during[1]) > 0, `${name}: the picture moves while shaders are made`);
      const { settled, links } = await first.state();
      assert.equal(settled, false, `${name}: a picture that lacks something does not count as settled`);
      await first.press(CROWDED);
      await first.draw(2, `${name}-${label}-crowded`);
      assert.equal(apart((await taken(first, NEWCOMERS, `${label}-left`))[0], bare[0]), 0, `${name}: what leaves while something is still missing does not bring the missing one in`);
      await first.stick(false);
      await first.settle();
      (await taken(first, NEWCOMERS, `${label}-after`)).forEach((shot, k) => assert.equal(apart(shot, full[k]), 0, `${name}: what waited is drawn like what was drawn at once (${label} ${k})`));
      assert.deepEqual(await first.state(), { settled: true, links, waits: 0, cold: 0 }, `${name}: no frame waits for a shader, and every shader has drawn out of sight before it is seen (${label})`);
      await first.close();
    }

    const warmed = await open(browser, { look: "look_shaded", heavy: 20 });
    await warmed.show(NOTHING, `${name}-warmed`);
    await warmed.press(NEWCOMERS);
    await warmed.draw(1, `${name}-glimpse`);
    await warmed.press(NOTHING);
    await warmed.settle();
    const ready = await warmed.state();
    await warmed.press(NEWCOMERS);
    assert.equal(apart(await warmed.draw(1, `${name}-at-once`), full[0]), 0, `${name}: what was shown for one frame is ready the next time`);
    assert.deepEqual(await warmed.state(), { settled: true, links: ready.links, waits: 0, cold: 0 }, `${name}: one frame is enough to make every shader`);
    assert.equal(await warmed.page.evaluate(() => window.seen.most), 1, `${name}: where a new shader holds the page up, no frame readies two`);
    await warmed.close();

    const hasty = await open(browser, { look: "look_shaded" });
    await hasty.show(NOTHING, `${name}-hasty`);
    await hasty.stick(true);
    for (const which of [NEWCOMERS, PLAIN, COATED]) {
      await hasty.press(which);
      const shot = await hasty.draw(1, `${name}-hasty-${which}`);
      if (which === COATED) assert.equal(apart(shot, coated[0]), 0, `${name}: what was in the picture stays in it when its next shader is still being made`);
    }
    const draws = await hasty.busy();
    assert.equal((await hasty.state()).settled, true, `${name}: what came back early does not leave again`);
    await hasty.stick(false);
    await hasty.settle();
    assert.equal(draws, await hasty.busy(), `${name}: a picture that lacks nothing is drawn once`);
    await hasty.stick(true);
    for (const [which, settled] of [[MIST, false], [NOTHING, true]]) {
      await hasty.press(which);
      await hasty.draw(1, `${name}-hasty-${which}`);
      assert.equal((await hasty.state()).settled, settled, `${name}: only what should be in the picture can be missing from it (${which})`);
    }
    await hasty.press(LIT);
    assert.equal(apart(await hasty.draw(1, `${name}-hasty-lit`), lit[0]), 0, `${name}: what was in the picture stays in it under another light`);
    await hasty.close();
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
