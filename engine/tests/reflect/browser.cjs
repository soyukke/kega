const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loseContext, farthest } = require("./lost.cjs");

const [site, out, count, ...bad] = process.argv.slice(2);
const SIZE = { width: 640, height: 360 };

async function shoot(browser, which) {
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  const errors = [];
  let told = 0;
  const broken = new Promise((_, fail) => page.on("pageerror", fail));
  broken.catch(() => {});
  page.on("console", (message) => {
    if (message.text().startsWith("look: reflect_image")) told += 1;
    else if (["error", "warning"].includes(message.type()) && !message.text().includes("GPU stall")) errors.push(message.text());
  });
  await page.route("http://localhost/**", (route) => {
    const file = path.join(site, new URL(route.request().url()).pathname);
    if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ path: file });
  });
  await page.goto(`http://localhost/index.html?look=${which}`);
  await Promise.race([broken, page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 })]);
  const draw = () => page.evaluate(async ({ width, height }) => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    do await frame(); while (!window.kegaSettled);
    const copy = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });
    copy.drawImage(document.querySelector("#stage canvas"), 0, 0, width, height);
    const bytes = copy.getImageData(0, 0, width, height).data;
    for (let k = 0; k < bytes.length; k += 4) [bytes[k], bytes[k + 2]] = [bytes[k + 2], bytes[k]];
    let packed = "";
    for (let k = 0; k < bytes.length; k += 32768) packed += String.fromCharCode(...bytes.subarray(k, k + 32768));
    return btoa(packed);
  }, SIZE).then((text) => Buffer.from(text, "base64"));
  const picture = await Promise.race([broken, draw()]);
  const again = await Promise.race([broken, loseContext(page).then(draw)]);
  await page.close();
  assert.deepEqual(errors, []);
  assert.equal(told, bad.includes(String(which)) ? 1 : 0, `look ${which}: a picture that can not be used is told once`);
  assert.ok(farthest(picture, again) <= 1, `look ${which}: the WebGL context came back with another picture (${farthest(picture, again)} levels)`);
  return picture;
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      fs.mkdirSync(path.join(out, name), { recursive: true });
      const left = [...Array(Number(count)).keys()];
      const worker = async () => {
        for (let which = left.shift(); which !== undefined; which = left.shift()) fs.writeFileSync(path.join(out, name, `${which}.raw`), await shoot(browser, which));
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    } finally {
      await browser.close();
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
