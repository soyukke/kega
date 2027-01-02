const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { glb, pack, pageOf, serve, inBrowsers } = require("./site.cjs");

const PACKS = { "one.bin": ["holes", "relief", "glass"], "two.bin": ["full", "front", "both", "odd", "cloth"] };
const FILES = { "stone.glb": glb("stone"), ...Object.fromEntries(Object.entries(PACKS).map(([name, models]) => [name, pack(models)])) };
const NAMES = Object.keys(FILES);
const TOTAL = NAMES.reduce((sum, name) => sum + FILES[name].length, 0);
const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((count) => [count, 9]);

async function open(browser, send) {
  const wires = {};
  const answers = Promise.all(NAMES.map((name) => new Promise((done) => (wires[name] = (response) => done([name, response])))));
  const asked = [];
  const server = await serve(pageOf(PACKS, {}), (file, response) => {
    if (!file.startsWith("models/")) return false;
    const name = file.slice("models/".length);
    if (asked.includes(name)) response.writeHead(200, { "content-length": FILES[name].length }).end(FILES[name]);
    else wires[name]?.(response);
    asked.push(name);
    return name in wires;
  });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  const meshes = () => page.evaluate(() => window.news.filter(({ phase }) => phase === "meshes").map(({ loaded, total }) => [loaded, total]));
  try {
    await page.goto(server.url);
    await send(Object.fromEntries(await answers), (want) => page.waitForFunction((loaded) => Math.abs(window.news.findLast(({ phase }) => phase === "meshes")?.loaded - loaded) <= 1, want, { timeout: 20000 }));
    await page.waitForFunction(() => window.news.at(-1).ratio === 1, null, { timeout: 20000 });
  } catch (error) {
    throw new Error([error.message, JSON.stringify(await meshes()), ...problems].join("\n"));
  }
  const ratios = await page.evaluate(() => window.news.map(({ ratio }) => ratio));
  assert.ok(ratios.every((ratio, k) => k === 0 || ratio > ratios[k - 1]), `${ratios}`);
  const told = await meshes();
  assert.ok(told.every(([loaded, total], k) => (loaded === total) === (k === told.length - 1)), JSON.stringify(told));
  assert.deepEqual(problems, []);
  // WHY: 最初のコマは後のコマと 1 だけ違う色になることがある。
  await page.evaluate(async () => {
    for (let k = 0; k < 5 || !window.kegaSettled; k += 1) await new Promise(requestAnimationFrame);
  });
  const picture = await page.screenshot();
  await page.close();
  server.close();
  return { told, picture, asked };
}

async function check(name, browser) {
  const whole = await open(browser, async (answers, reach) => {
    const came = {};
    for (const name of NAMES) answers[name].writeHead(200, { "content-length": FILES[name].length }).flushHeaders();
    for (const [name, part] of [["one.bin", 0.5], ["two.bin", 0.25], ["stone.glb", 1], ["two.bin", 0.75], ["one.bin", 1], ["two.bin", 1]]) {
      const end = Math.round(FILES[name].length * part);
      answers[name].write(FILES[name].subarray(came[name] ?? 0, end));
      came[name] = end;
      await reach(NAMES.reduce((sum, each) => sum + (came[each] ?? 0) * (came[each] === FILES[each].length ? 1 : 0.9), 0));
    }
  });
  assert.equal(whole.told.at(-1)[1], TOTAL);
  const packed = await open(browser, async (answers) => {
    for (const name of NAMES) {
      const data = zlib.gzipSync(FILES[name]);
      answers[name].writeHead(200, { "content-length": data.length, "content-encoding": "gzip" }).end(data);
    }
  });
  assert.deepEqual(packed.told, COUNTS, `${name}: files of unknown sizes`);
  const cut = await open(browser, async (answers, reach) => {
    for (const name of NAMES) answers[name].writeHead(200, { "content-length": FILES[name].length });
    const half = FILES["two.bin"].length >> 1;
    answers["two.bin"].write(FILES["two.bin"].subarray(0, half));
    await reach(half * 0.9);
    answers["two.bin"].destroy();
    for (const name of ["one.bin", "stone.glb"]) answers[name].end(FILES[name]);
  });
  const broken = await open(browser, async (answers) => {
    for (const name of NAMES) answers[name].writeHead(200, { "content-length": FILES[name].length }).end(name === "two.bin" ? Buffer.alloc(FILES[name].length) : FILES[name]);
  });
  const again = ({ asked }) => asked.filter((each, k) => !NAMES.includes(each) || asked.indexOf(each) < k).sort();
  assert.deepEqual([whole, packed, cut, broken].map(again), [[], [], ["two.bin"], PACKS["two.bin"].map((each) => `${each}.glb`).sort()], `${name}: a cut bundle is read again, a broken one goes on with its loose files`);
  for (const [label, { picture }] of Object.entries({ packed, cut, broken })) assert.ok(picture.equals(whole.picture), `${name}: ${label} draws another picture`);
  console.log(`web boot models: ${name} ${whole.told.length} steps for ${TOTAL} bytes, ${cut.told.length} with a cut bundle, ${broken.told.length} with a broken one`);
}

inBrowsers(check);
