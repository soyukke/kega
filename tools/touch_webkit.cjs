// flake の Playwright で WebKit を窓なしで開き、止められるまで開いたままにする (tools/touch_run.py から呼ぶ)。
const [core, url] = process.argv.slice(2);
const { webkit } = require(core);

(async () => {
  const browser = await webkit.launch({ headless: true, timeout: 60000 });
  const stop = () => browser.close().finally(() => process.exit(0));
  process.on("SIGTERM", stop);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(url, { waitUntil: "commit" });
  await page.waitForFunction(() => document.querySelector("#stage canvas"));
  const point = await page.evaluate(() => {
    const stage = document.querySelector("#stage");
    stage.style.setProperty("width", "600px", "important");
    stage.style.setProperty("height", "400px", "important");
    const box = stage.getBoundingClientRect();
    stage.addEventListener("pointerup", (event) => {
      if (event.isTrusted) {
        window.dragReleasedOutside = event.clientX >= box.right && stage.hasPointerCapture(event.pointerId);
      }
    });
    return { x: box.left + 30, y: box.top + 30, outside: box.right + 20 };
  });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.outside, point.y);
  await page.mouse.up();
  if (!await page.evaluate(() => window.dragReleasedOutside)) throw new Error("stage 外の pointerup が届かなかった");
})().catch((error) => {
  console.error(String(error.message).split("\n").slice(0, 4).join("\n"));
  process.exit(1);
});
