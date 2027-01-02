const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const [site, out] = process.argv.slice(2);
const SETS = ["full", "holes", "relief", "glass", "two sided", "odd glb", "game shaders", "crowd", "updated", "missing"];
const OWN_TEXTURES = ["two sided", "odd glb"];
const MISSING = SETS.indexOf("missing");
const BARE = 20;
const KEPT = 21;

function count() {
  window.made = { programs: 0, textures: 0 };
  const gl = WebGL2RenderingContext.prototype;
  for (const [name, key] of [["linkProgram", "programs"], ["createTexture", "textures"]]) {
    const real = gl[name];
    gl[name] = function (...args) {
      window.made[key] += 1;
      return real.apply(this, args);
    };
  }
}

async function open(browser, lost = "", query = "") {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const errors = [];
  const told = [];
  let release;
  const gate = new Promise((done) => (release = done));
  page.on("pageerror", (error) => errors.push(String(error.stack || error)));
  page.on("console", (message) => {
    if (message.text().startsWith("mesh_data:")) told.push(Number(message.text().split(" ").at(-1)));
    else if (message.type() === "error" && !lost) errors.push(message.text());
  });
  await page.route("http://localhost/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    const file = path.join(site, name);
    if (name.endsWith(".glb")) await gate;
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file) || name === `models/${lost}.glb`) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ path: file });
  });
  await page.addInitScript(count);
  if (query) release();
  await page.goto(`http://localhost/index.html${query}`);
  await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 }).catch((error) => {
    throw new Error(`${error.message}\n${errors.join("\n")}`);
  });
  return { page, errors, told, release };
}

async function shoot(page, which) {
  await page.keyboard.press(String.fromCharCode(97 + which));
  const { pixels, ...made } = await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    do await frame(); while (!window.kegaSettled);
    const copy = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d", { willReadFrequently: true });
    copy.fillRect(0, 0, 640, 360);
    for (const canvas of document.querySelectorAll("#stage canvas")) {
      if (canvas.style.display !== "none") copy.drawImage(canvas, 0, 0, 640, 360);
    }
    const bytes = copy.getImageData(0, 0, 640, 360).data;
    for (let k = 0; k < bytes.length; k += 4) [bytes[k], bytes[k + 2]] = [bytes[k + 2], bytes[k]];
    let text = "";
    for (let k = 0; k < bytes.length; k += 32768) text += String.fromCharCode(...bytes.subarray(k, k + 32768));
    return { pixels: btoa(text), ...window.made };
  });
  return { pixels: Buffer.from(pixels, "base64"), ...made };
}

function apart(a, b) {
  let far = 0;
  for (let k = 0; k < a.pixels.length; k += 4) {
    if ([0, 1, 2].some((c) => Math.abs(a.pixels[k + c] - b.pixels[k + c]) > 2)) far += 1;
  }
  return far;
}

async function early(name, browser) {
  const { page, errors, told, release } = await open(browser);
  await shoot(page, BARE);
  const bare = await shoot(page, BARE);
  for (let set = 0; set < MISSING; set += 1) {
    // WHY: an update of a glb that has not come answers false, and that picture shows a red mark.
    if (SETS[set] !== "updated") assert.equal(apart(bare, await shoot(page, set * 2)), 0, `${name} ${SETS[set]}: a shape made under the number of a glb does not stand in for it`);
    assert.equal(apart(bare, await shoot(page, set * 2 + 1)), 0, `${name} ${SETS[set]}: nothing is drawn, and an update is kept, before the glb comes`);
  }
  const plain = await shoot(page, MISSING * 2);
  assert(apart(bare, plain) > 10000, `${name}: a shape without a glb`);
  assert.equal(apart(plain, await shoot(page, MISSING * 2 + 1)), 0, `${name}: a glb that never comes does not hold its shape back`);
  release();
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 30000 });
  assert.deepEqual(await page.evaluate(() => window.kegaLaterLoaded), []);
  const dir = path.join(out, name);
  fs.mkdirSync(dir, { recursive: true });
  await shoot(page, KEPT);
  const shots = [];
  for (const which of [KEPT, ...Array(KEPT).keys()]) {
    // WHY: three.js keys a new shadow program by the lights of the frame before, so every picture starts from the same one.
    await shoot(page, BARE);
    shots[which] = await shoot(page, which);
    fs.writeFileSync(path.join(dir, `${which}.raw`), shots[which].pixels);
  }
  for (const [set, title] of SETS.entries()) {
    const [own, worn] = [shots[set * 2], shots[set * 2 + 1]];
    assert.equal(worn.programs, own.programs, `${name} ${title}: worn materials make no new shader`);
    if (!OWN_TEXTURES.includes(title)) assert.equal(worn.textures, own.textures, `${name} ${title}: worn materials share the textures`);
  }
  assert.deepEqual(told, [900], `${name}: a missing glb is told once`);
  assert.deepEqual(errors, []);
  await page.close();
  return shots;
}

async function whole(name, browser, shots) {
  const { page, errors } = await open(browser, "", "?whole");
  for (const [set, title] of SETS.entries()) {
    await shoot(page, BARE);
    const far = apart(shots[set * 2], await shoot(page, set * 2));
    assert(far <= 8, `${name} ${title}: a shape made under the number of a glb takes its place in ${far} pixels`);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function broken(name, browser) {
  const { page, errors, told, release } = await open(browser, "full");
  release();
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => window.kegaLaterLoaded.length), 1);
  const plain = await shoot(page, MISSING * 2);
  assert.equal(apart(plain, await shoot(page, 1)), 0, `${name}: a glb that could not be read leaves its shape plain`);
  assert.deepEqual(told.sort((a, b) => a - b), [0, 900], `${name}: each missing glb is told once`);
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      const shots = await early(name, browser);
      await whole(name, browser, shots);
      await broken(name, browser);
    } finally {
      await browser.close();
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
