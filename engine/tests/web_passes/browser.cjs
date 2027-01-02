const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const [site, out] = process.argv.slice(2);
const [ADD, CUT, BEHIND] = [1, 2, 3];
const LOOKS = [
  { look: "look", passes: [ADD, CUT, BEHIND], shadows: 5, resolves: 3 },
  { look: "look_standard", passes: [CUT, BEHIND], shadows: 2, resolves: 2 },
];
const WARM = 10;
const SHEET = { x: 340, y: 82, width: 72, height: 74 };
const SAME = 1;

function neverCompare() {
  const gl = WebGL2RenderingContext.prototype;
  const { texParameteri } = gl;
  gl.texParameteri = function (target, name, value) {
    return texParameteri.call(this, target, name, name === gl.TEXTURE_COMPARE_FUNC ? gl.NEVER : value);
  };
}

function install() {
  const queue = [];
  window.requestAnimationFrame = (call) => queue.push(call);
  window.cancelAnimationFrame = () => {};
  let clock = 0;
  window.pump = () => {
    clock += 1000 / 60;
    for (const call of queue.splice(0)) call(clock);
  };
  const seen = (window.seen = { chosen: [], layers: new Set(), links: 0, shadows: 0, resolves: 0, compared: 0 });
  const gl = WebGL2RenderingContext.prototype;
  const { viewport, linkProgram, clear, blitFramebuffer, shaderSource } = gl;
  let square = false;
  Object.assign(gl, {
    viewport(x, y, width, height) {
      square = width === height;
      return viewport.call(this, x, y, width, height);
    },
    linkProgram(program) {
      seen.links += 1;
      return linkProgram.call(this, program);
    },
    clear(bits) {
      if (square) seen.shadows += 1;
      return clear.call(this, bits);
    },
    blitFramebuffer(...area) {
      seen.resolves += 1;
      return blitFramebuffer.apply(this, area);
    },
    shaderSource(shader, text) {
      if (text.includes("sampler2DShadow kegaSunDepth")) seen.compared += 1;
      return shaderSource.call(this, shader, text);
    },
  });
  window.frame = () => {
    Object.assign(seen, { links: 0, shadows: 0, resolves: 0 });
    seen.chosen.length = 0;
    seen.layers.clear();
    window.pump();
    return { chosen: seen.chosen.sort().join(" "), layers: [...seen.layers].sort(), links: seen.links, shadows: seen.shadows, resolves: seen.resolves };
  };
  window.sheet = ({ x, y, width, height }) => {
    const copy = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d", { willReadFrequently: true });
    copy.drawImage(document.querySelector("#stage canvas"), 0, 0, 640, 360);
    const { data } = copy.getImageData(x, y, width, height);
    const found = { red: 0, green: 0 };
    for (let k = 0; k < data.length; k += 4) {
      const lead = data[k] - data[k + 1];
      if (Math.abs(lead) > 50 && Math.max(data[k], data[k + 1]) > data[k + 2] + 50) found[lead > 0 ? "red" : "green"] += 1;
    }
    return found;
  };
}

async function open(browser, look, scripts = []) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error.stack || error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.route("http://localhost/**", (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    const file = path.join(site, name);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    if (name !== "dist/app.mjs") return route.fulfill({ path: file });
    const text = fs.readFileSync(file, "utf8").replace("export async function instantiateKizu(", "async function original(");
    return route.fulfill({ contentType: "text/javascript", body: `${text}
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        const { ${look}: look, app_frame } = program.exports;
        window.ticks = 0;
        return { ...program, exports: { ...program.exports, look, app_frame(...at) { window.ticks += 1; return app_frame(...at); } } };
      }` });
  });
  for (const script of [install, ...scripts]) await page.addInitScript(script);
  await page.goto("http://localhost/index.html");
  const ready = (key) => page.waitForFunction((at) => window[at], key, { timeout: 30000, polling: 50 }).catch((error) => {
    throw new Error([error.message, ...errors].join("\n"));
  });
  await ready("kegaStarted");
  await page.evaluate(() => window.pump());
  await ready("kegaLoaded");
  return { page, errors };
}

async function check(name, browser, { look, passes, shadows, resolves }) {
  const { page, errors } = await open(browser, look);
  const { frames, ticks } = await page.evaluate((warm) => {
    for (let k = 0; k < warm && window.ticks < warm; k += 1) window.pump();
    return { frames: [window.frame(), window.frame(), window.frame()], ticks: window.ticks };
  }, WARM);
  if (out) {
    fs.mkdirSync(out, { recursive: true });
    await page.screenshot({ path: path.join(out, `${name}-${look}.png`) });
  }
  assert.deepEqual(errors, []);
  assert.equal(ticks, WARM + 3, `${name} ${look}: every run measures the same frame`);
  for (const frame of frames) {
    for (const pass of passes) assert(frame.layers.includes(pass), `${name} ${look}: the scene draws the pass of layer ${pass}`);
    assert.equal(frame.chosen, "", `${name} ${look}: a settled frame chooses no program again`);
    assert.equal(frame.links, 0, `${name} ${look}: a settled frame links no program`);
    assert.equal(frame.shadows, shadows, `${name} ${look}: a frame draws one shadow map per light`);
    assert.equal(frame.resolves, resolves, `${name} ${look}: only the passes that draw shapes pay for the samples of an edge`);
  }
  const { red, green } = await page.evaluate((at) => window.sheet(at), SHEET);
  assert(green > 600, `${name} ${look}: a cut-out that reads the depth behind it does not read its own (${green} pixels)`);
  assert(red > 500, `${name} ${look}: the depth behind holds a solid part under a see-through parent (${red} pixels)`);
  await page.close();
}

async function sunlight(name, browser) {
  const shots = [];
  for (const scripts of [[], [neverCompare]]) {
    const { page, errors } = await open(browser, "look_standard", scripts);
    shots.push(await page.evaluate((warm) => {
      for (let k = 0; k < warm && window.ticks < warm; k += 1) window.pump();
      const copy = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d");
      copy.drawImage(document.querySelector("#stage canvas"), 0, 0, 640, 360);
      return { ticks: window.ticks, compared: window.seen.compared, color: [...copy.getImageData(0, 0, 640, 360).data] };
    }, WARM));
    assert.deepEqual(errors, []);
    await page.close();
  }
  const [plain, blind] = shots;
  const apart = plain.color.reduce((sum, value, k) => sum + Math.abs(value - blind.color[k]), 0) / plain.color.length;
  assert.equal(plain.ticks, blind.ticks);
  assert(plain.compared > 0, `${name}: the sun reads its shadow by comparing depths`);
  assert.equal(blind.compared, 0, `${name}: a browser whose depth comparisons never pass is not asked to compare`);
  assert(apart < SAME, `${name}: the sun falls on the same places in a browser whose depth comparisons never pass (${apart.toFixed(2)})`);
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      for (const row of LOOKS) await check(name, browser, row);
      await sunlight(name, browser);
    } finally {
      await browser.close();
    }
    console.log(`web passes: ${name} ok`);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
