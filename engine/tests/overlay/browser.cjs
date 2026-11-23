const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
(async () => {
  const browser = await chromium.launch({channel:"chrome", args:["--allow-file-access-from-files", "--mute-audio"]});
  try {
    const page = await browser.newPage();
    page.on("pageerror", error => console.error(error));
    await page.goto(process.argv[2]);
    await page.waitForFunction(() => document.querySelector("#result").textContent !== "waiting", null, {timeout:60000});
    const result = await page.locator("#result").textContent();
    if (result !== "passed") throw Error(result);
    console.log("Web overlay pixels and 2 second audio crossfade passed");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
