// flake の Playwright で WebKit を窓なしで開き、止められるまで開いたままにする (tools/touch_run.py から呼ぶ)。
const [core, url] = process.argv.slice(2);
const { webkit } = require(core);

(async () => {
  const browser = await webkit.launch({ headless: true, timeout: 60000 });
  const stop = () => browser.close().finally(() => process.exit(0));
  process.on("SIGTERM", stop);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(url, { waitUntil: "commit" });
})().catch((error) => {
  console.error(String(error.message).split("\n").slice(0, 4).join("\n"));
  process.exit(1);
});
