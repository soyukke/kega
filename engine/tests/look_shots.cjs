const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const [site, out, looks, pictures] = process.argv.slice(2);
const SIZE = { width: 640, height: 360 };

async function shoot(browser, look, save) {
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
  await page.goto(`http://localhost/index.html?look=${look}`);
  await Promise.race([broken, page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 })]);
  for (let which = 0; which < pictures; which += 1) {
    await page.keyboard.press(String.fromCharCode(97 + which));
    const text = await Promise.race([broken, page.evaluate(async ({ width, height }) => {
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
    }, SIZE)]);
    save(which, Buffer.from(text, "base64"));
  }
  await page.close();
  assert.deepEqual(errors, []);
}

(async () => {
  const kinds = [["chrome", () => launchChromium({ args: ["--mute-audio"] })]];
  if (process.env.KEGA_WEBKIT_EXECUTABLE) kinds.push(["webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE })]);
  for (const [name, launch] of kinds) {
    const browser = await launch();
    try {
      fs.mkdirSync(path.join(out, name), { recursive: true });
      const left = [...Array(Number(looks)).keys()];
      const worker = async () => {
        for (let look = left.shift(); look !== undefined; look = left.shift()) {
          const first = look * Number(pictures);
          await shoot(browser, look, (which, shot) => fs.writeFileSync(path.join(out, name, `${first + which}.raw`), shot));
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      await browser.close();
    }
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
