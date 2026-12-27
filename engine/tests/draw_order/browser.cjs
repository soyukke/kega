const fs = require("node:fs");
const path = require("node:path");
const { launchChromium } = require("../../../tools/browser.cjs");

const SIDES = ["crowds", "singles"];
const NOISE = /GL_CLOSE_PATH_NV|WEBGL_lose_context|CONTEXT_LOST|GPU stall/;

async function open(browser, root, look, light, errors) {
  const page = await browser.newPage({ viewport: { width: 480, height: 270 }, deviceScaleFactor: 1 });
  await page.route("**/*", (route) => {
    const file = path.join(root, new URL(route.request().url()).pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({ path: file });
  });
  page.on("pageerror", (error) => errors.push(`${look}: ${error.stack || error}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !NOISE.test(message.text())) errors.push(`${look}: ${message.text().slice(0, 600)}`);
  });
  await page.goto(`http://localhost/browser.html?look=${look}&light=${light}`);
  await page.waitForFunction(() => document.querySelector("#result").textContent === "ready", null, { timeout: 60000 }).catch((error) => {
    throw new Error([error.message, ...errors].join("\n"));
  });
  return page;
}

async function apart(pages, step) {
  const [one, other] = await Promise.all(pages.map(async (page) => Buffer.from(await page.evaluate((k) => window.pixels(k), step), "base64")));
  let pixels = 0;
  let most = 0;
  for (let k = 0; k < one.length; k += 4) {
    const gap = Math.max(...[0, 1, 2].map((c) => Math.abs(one[k + c] - other[k + c])));
    if (gap > 0) pixels += 1;
    most = Math.max(most, gap);
  }
  return { pixels, most };
}

async function main() {
  const [root, plan] = process.argv.slice(2);
  const { jobs, steps, out } = JSON.parse(plan);
  const browser = await launchChromium();
  const rows = [];
  const errors = [];
  try {
    for (const { light, motion, scenes, seeds } of jobs) {
      const looks = SIDES.map((side) => (motion ? `${side}-motion` : side));
      const pages = await Promise.all(looks.map((look) => open(browser, root, look, light, errors)));
      for (const seed of seeds) {
        for (const scene of scenes) {
          const [crowds, singles] = await Promise.all(pages.map((page) => page.evaluate(([name, n, count]) => window.play(name, n, count), [scene, seed, steps])));
          for (let step = 0; step < steps; step += 1) {
            const same = crowds[step].hash === singles[step].hash;
            rows.push({ scene, light, seed, step, draws: [crowds[step].draws, singles[step].draws], ...(same ? { pixels: 0, most: 0 } : await apart(pages, step)) });
          }
        }
      }
      await Promise.all(pages.map((page) => page.close()));
    }
  } finally {
    await browser.close();
  }
  if (errors.length > 0) throw new Error([...new Set(errors)].join("\n"));
  fs.writeFileSync(out, JSON.stringify(rows));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
