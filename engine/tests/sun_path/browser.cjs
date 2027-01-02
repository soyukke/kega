const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loseContext, farthest } = require("../reflect/lost.cjs");

const [site, out, pages] = process.argv.slice(2);
const SIZE = { width: 640, height: 360 };
const wrong = [];
const brief = (text) => (text.match(/ERROR: .*/) ?? [text])[0].slice(0, 200);

async function shoot(browser, folder, shots) {
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  const errors = [];
  const broken = new Promise((_, fail) => page.on("pageerror", fail));
  broken.catch(() => {});
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && !message.text().includes("GPU stall")) errors.push(message.text());
  });
  await page.route("http://localhost/**", (route) => {
    const file = path.join(site, new URL(route.request().url()).pathname);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ path: file });
  });
  await page.goto(`http://localhost/index.html?picture=${shots[0][1]}`);
  await Promise.race([broken, page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 })]);
  const draw = (next) => Promise.race([broken, page.evaluate(async ({ width, height, next }) => {
    window.picture = next;
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    for (let k = 0; k < 4 || !window.kegaSettled; k += 1) await frame();
    const copy = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });
    copy.drawImage(document.querySelector("#stage canvas"), 0, 0, width, height);
    const bytes = copy.getImageData(0, 0, width, height).data;
    for (let k = 0; k < bytes.length; k += 4) [bytes[k], bytes[k + 2]] = [bytes[k + 2], bytes[k]];
    let packed = "";
    for (let k = 0; k < bytes.length; k += 32768) packed += String.fromCharCode(...bytes.subarray(k, k + 32768));
    return btoa(packed);
  }, { ...SIZE, next }).then((text) => Buffer.from(text, "base64"))]);
  const pictures = new Map();
  for (const [name, next] of shots) {
    pictures.set(name, await draw(next));
    fs.writeFileSync(path.join(folder, `${name}.raw`), pictures.get(name));
  }
  if (shots[0][1] === 0) {
    const counts = await Promise.race([broken, page.evaluate(() => window.sweep?.())]);
    if (counts) fs.writeFileSync(path.join(folder, "rebuilds.json"), JSON.stringify(counts));
  }
  await draw(shots.at(-1)[1]);
  await Promise.race([broken, loseContext(page)]);
  for (const [name, next] of shots.toReversed()) {
    const most = farthest(pictures.get(name), await draw(next));
    // WHY: the baked sky rounds a few pixels on an edge to the next level or the one after it. A lost one is tens of levels off.
    if (most > 2) wrong.push(`${path.basename(folder)} picture ${name}: the WebGL context came back with another picture (${most} levels)`);
  }
  await page.close();
  if (errors.length) wrong.push(`${path.basename(folder)} picture ${shots[0][0]}: ${errors.length} errors, ${brief(errors[0])}`);
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      const folder = path.join(out, name);
      fs.mkdirSync(folder, { recursive: true });
      const left = JSON.parse(pages);
      const worker = async () => {
        for (let shots = left.shift(); shots; shots = left.shift()) await shoot(browser, folder, shots);
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(wrong, []);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
