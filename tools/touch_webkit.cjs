const assert = require("node:assert/strict");
const { launchChromium } = require("./browser.cjs");
const args = process.argv.slice(2);
const [core, url, channel] = args[0] && args[0].startsWith("http")
  ? [process.env.PLAYWRIGHT_CORE || "playwright-core", args[0], args[1]]
  : args;
const pw = require(core);

(async () => {
  const browser = channel === "chrome"
    ? await launchChromium({ args: ["--mute-audio"] }, pw)
    : await pw.webkit.launch({
        headless: true,
        timeout: 60000,
        ...(process.env.KEGA_WEBKIT_EXECUTABLE ? { executablePath: process.env.KEGA_WEBKIT_EXECUTABLE } : {}),
      });
  const stop = () => browser.close().finally(() => process.exit(0));
  process.on("SIGTERM", stop);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(() => { globalThis.__kegaMute = true; });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/dist/app.mjs", async route => {
    const response = await route.fetch();
    const module = (await response.text()).replace("export async function instantiateKizu(", "async function original(");
    await route.fulfill({response, body: module + `
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        window.gameEvents = [];
        return {...program, exports: {...program.exports, app_event(app, kind, a, b, c) {
          if ([1, 11, 13, 14, 27].includes(kind)) window.gameEvents.push([kind, a, b, c]);
          return program.exports.app_event(app, kind, a, b, c);
        }}};
      }
    `});
  });
  await page.goto(url, { waitUntil: "commit" });
  await page.waitForFunction(() => window.kegaStarted && window.gameEvents, null, { timeout: 90000 });
  const point = await page.evaluate(() => {
    const stage = document.querySelector("#stage");
    Object.assign(stage.style, {position:"fixed", left:"0px", top:"0px"});
    stage.style.setProperty("width", "600px", "important");
    stage.style.setProperty("height", "400px", "important");
    const box = stage.getBoundingClientRect();
    stage.addEventListener("pointerup", (event) => {
      if (event.isTrusted) window.dragReleasedOutside = event.clientX >= box.right && stage.hasPointerCapture(event.pointerId);
    });
    return {x: box.left + 30, y: box.top + 30, outside: box.right + 20};
  });
  await page.waitForFunction(({x, y}) => document.querySelector("#stage").contains(document.elementFromPoint(x, y)), point, { timeout: 90000 });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.outside, point.y);
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.dragReleasedOutside), true);
  const release = await page.evaluate(() => window.gameEvents.filter(e => e[0] === 13));
  assert.deepEqual(release.at(-1), [13, 1550, 75, 0]);
  const events = await page.evaluate(() => {
    const stage = document.querySelector("#stage");
    window.gameEvents.length = 0;
    for (let n = 0; n < 2; n++) {
      for (const [deltaMode,deltaY] of [[0,0.125], [1,-3], [2,1]]) {
        stage.dispatchEvent(new WheelEvent("wheel", {deltaMode,deltaY,cancelable:true}));
      }
    }
    return window.gameEvents;
  });
  const sequence = [[27,1,125,2], [14,1,125,2], [27,-1,-3000,1], [14,-1,-3000,1], [27,1,400000,2], [14,1,400000,2]];
  assert.deepEqual(events, [...sequence,...sequence]);
  const keys = await page.evaluate(() => {
    const stage = document.querySelector("#stage");
    const overlayButton = document.createElement("button");
    stage.append(overlayButton);
    window.gameEvents.length = 0;
    try {
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", key: "ArrowRight", bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", key: "ArrowRight", bubbles: true }));
      overlayButton.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true, cancelable: true }));
      overlayButton.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true }));
    } finally {
      overlayButton.remove();
    }
    return window.gameEvents.slice();
  });
  assert.deepEqual(keys, [[1, 39, 0, 0], [11, 39, 0, 0]]);
  assert.deepEqual(pageErrors, []);
  if (channel === "chrome") await browser.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
