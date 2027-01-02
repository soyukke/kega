const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const site = path.resolve(process.argv[2]);
const [WIDTH, HEIGHT] = [1200, 675];
const phone = { deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DEVICES = {
  same: { viewport: { width: WIDTH, height: HEIGHT } },
  tall: { viewport: { width: 390, height: 844 }, ...phone },
  wide: { viewport: { width: 844, height: 390 }, ...phone },
  desk: { viewport: { width: 1280, height: 720 } },
  fine: { viewport: { width: 390, height: 844 }, ...phone, deviceScaleFactor: 3 },
};
const TOLD = {
  same: [],
  tall: [["aspect", 1778], ["pixels", WIDTH, HEIGHT], ["aspect", 462], ["pixels", 780, 1688]],
  wide: [["aspect", 1778], ["pixels", WIDTH, HEIGHT], ["aspect", 2164], ["pixels", 1688, 780]],
  desk: [["pixels", WIDTH, HEIGHT], ["pixels", 1280, 720]],
  fine: [["aspect", 1778], ["pixels", WIDTH, HEIGHT], ["aspect", 462], ["pixels", 1170, 2532]],
};

async function visit(browser, device, query, use) {
  const context = await browser.newContext(DEVICES[device]);
  const problems = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error.stack || error)));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()) && !message.text().includes("GPU stall")) problems.push(message.text());
    });
    await page.route("http://localhost/**", (route) => {
      const file = path.join(site, new URL(route.request().url()).pathname);
      if (!file.startsWith(site + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ path: file });
    });
    await page.goto(`http://localhost/index.html${query}`);
    await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 30000 });
    await use((broken = "") => page.evaluate((way) => window.take(way), broken), page);
  } finally {
    await context.close();
  }
  assert.deepEqual(problems, []);
}

function box(pixels, is) {
  const found = [WIDTH, HEIGHT, -1, -1];
  for (let k = 0; k < WIDTH * HEIGHT; k += 1) {
    if (!is(pixels[4 * k], pixels[4 * k + 1], pixels[4 * k + 2])) continue;
    const [x, y] = [k % WIDTH, Math.floor(k / WIDTH)];
    found.splice(0, 4, Math.min(found[0], x), Math.min(found[1], y), Math.max(found[2], x), Math.max(found[3], y));
  }
  return found;
}
const near = (got, want, most, label) => assert.ok(got.every((side, k) => Math.abs(side - want[k]) <= most), `${label}: ${got} for ${want}`);

function checkPicture(pixels, label) {
  near(box(pixels, (r, g, b) => g > 180 && r < 60 && b < 90), [1032, 34, 1165, 167], 1, `${label}: the square 50 units from the right edge`);
  near(box(pixels, (r, g) => r - g > 40), [486, 223, 713, 451], 3, `${label}: the ball in the middle`);
  assert.equal(box(pixels, (r, g, b) => r > 200 && g > 180 && b < 60)[2], -1, `${label}: the button is in the picture`);
  assert.ok(pixels[4 * (HEIGHT - 1) * WIDTH] > 100, `${label}: the background is black`);
}

function checkScreen(got, device, label) {
  const { events, snapshots, notes, kept, sizes, screen } = got;
  assert.deepEqual(events, TOLD[device], `${label}: what the game was told`);
  assert.deepEqual(snapshots, [1, 0], `${label}: app_snapshot`);
  assert.deepEqual(notes, [[7, 65]], `${label}: the note after the picture`);
  assert.deepEqual(kept, [true, true], `${label}: the screen changed (right after, two frames later)`);
  assert.ok(Math.max(0, ...sizes) <= Math.max(WIDTH, ...screen.flat()), `${label}: made a target larger than the screen and the picture: ${sizes}`);
}

async function checkFine(name, browser) {
  const { width, height } = DEVICES.fine.viewport;
  const sized = (ratio) => [Math.floor(width * ratio), Math.floor(height * ratio)];
  await visit(browser, "fine", "?fine=1.5", async (_take, page) => {
    let ball = null;
    for (const [fine, ratio] of [[1.5, 1.5], [2.5, 2.5], [1, 1], [9, 3], [0, 0.5], [Number.NaN, 3], ["2", 3], [2, 2]]) {
      const label = `${name}: sceneRatio ${fine}`;
      const got = await page.evaluate((next) => window.look(next), fine);
      assert.deepEqual([got.scene, got.layer, got.events], [sized(ratio), sized(3), []], label);
      ball ??= got.ball;
      near(got.ball, ball, 2, `${label}: the ball in the same place`);
    }
    assert.ok(ball[2] - ball[0] > 60, `${name}: sceneRatio: no ball: ${ball}`);
  });
}

async function check(name, browser) {
  let reference = null;
  for (const device of Object.keys(DEVICES)) {
    const label = `${name} ${device}`;
    await visit(browser, device, device === "fine" ? "?fixed&fine=1.5" : "?fixed", async (take) => {
      for (const broken of device === "tall" ? ["snapshot", "draw", ""] : [""]) {
        const got = await take(broken);
        checkScreen(got, device, `${label} ${broken}`);
        assert.equal(got.error, broken ? `broken ${broken}` : undefined, label);
        if (broken) continue;
        assert.deepEqual(got.size, [WIDTH, HEIGHT], label);
        const picture = Buffer.from(got.picture, "base64");
        if (!reference) checkPicture(picture, label);
        reference ??= picture;
        assert.ok(picture.equals(reference), `${label}: not the picture of a ${WIDTH} x ${HEIGHT} screen`);
      }
    });
  }
  await checkFine(name, browser);
  await visit(browser, "tall", "", async (take) => {
    const got = await take();
    assert.deepEqual([got.size, got.events, got.sizes, got.notes, got.kept], [[554, 1200], [], [554, 1200], [[7, 65]], [true, true]], `${name}: without image`);
  });
  console.log(`fixed image: ${name} ok`);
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
