const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const site = path.resolve(process.argv[2]);
const wanted = JSON.parse(process.argv[3]);
const BOXES = [[288, 180, 431, 251], [756, 378, 971, 485]];

function boxOf([red, green, blue]) {
  const canvas = [...document.querySelectorAll("#stage canvas")].at(-1);
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  const box = [width, height, -1, -1];
  for (let k = 0; k < width * height; k += 1) {
    if (Math.abs(data[4 * k] - red) + Math.abs(data[4 * k + 1] - green) + Math.abs(data[4 * k + 2] - blue) > 6 || data[4 * k + 3] < 250) continue;
    const [x, y] = [k % width, Math.floor(k / width)];
    box.splice(0, 4, Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y));
  }
  return box;
}

async function check(name, browser) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: "en-US" })).newPage();
  const problems = [];
  let asked = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.route("http://localhost/**", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith("/images/")) asked.push(pathname.slice("/images/".length));
    const file = path.join(site, pathname);
    return file.startsWith(site + path.sep) && fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://localhost/index.html");
  await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 });
  for (const language of ["en", "ja"]) {
    if (language === "ja") await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", key: "j" })));
    await page.waitForFunction((code) => document.documentElement.lang === code, language, { timeout: 30000 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
    const { files, colors } = wanted[language];
    assert.deepEqual(asked.sort(), files, `${name} ${language}: the pictures asked for`);
    const boxes = [];
    for (const color of colors) boxes.push(await page.evaluate(boxOf, color));
    assert.deepEqual(boxes, BOXES, `${name} ${language}: where the pictures are`);
    asked = [];
  }
  assert.deepEqual(problems, []);
  console.log(`webp pictures: ${name} ok (${wanted.en.files} then ${wanted.ja.files})`);
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  await Promise.all(kinds.map(async ([name, launch]) => {
    const browser = await launch();
    try {
      await check(name, browser);
    } finally {
      await browser.close();
    }
  }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
