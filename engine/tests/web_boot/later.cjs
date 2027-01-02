const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { glb, pack, pageOf, serve, inBrowsers } = require("./site.cjs");

const LATE = ["full", "holes", "relief", "glass", "front", "both", "odd", "cloth"];
const PACKS = { "c.bin": ["odd"], "a.bin": ["holes", "relief"], "b.bin": ["full", "front", "both"] };
const FIRST = { first: { meshes: ["stone"] } };
const input = ["ids", "input"].map((name) => fs.readFileSync(path.join(__dirname, `../../kizu/engine/${name}.kizu`), "utf8")).join("\n");
const number = (name) => Number(new RegExp(`fn ${name}\\(\\) -> i64 \\{\\s*return (\\d+);`).exec(input)[1]);
const EVENT = number("event_mesh_state");
const [COMING, READY, MISSING] = ["coming", "ready", "missing"].map((state) => number(`mesh_state_${state}`));
const BARE = 20;
const HOLES = 2;
const WORN_HOLES = 3;
const states = (state, ...names) => names.map((name) => [LATE.indexOf(name), state]);
const sorted = (list) => list.toSorted(([a], [b]) => a - b);

async function listen(page) {
  await page.route("**/dist/app.mjs", async (route) => {
    const response = await route.fetch();
    const module = (await response.text()).replace("export async function instantiateKizu(", "async function original(");
    await route.fulfill({ response, body: `${module}
      export async function instantiateKizu(...args) {
        const program = await original(...args);
        const { app_event, app_frame } = program.exports;
        const told = [];
        (window.apps ??= []).push({ told, early: null });
        const mine = window.apps.at(-1);
        return { ...program, exports: { ...program.exports, app_event(app, kind, a, b, c) {
          if (kind === ${EVENT}) told.push([a, b]);
          return app_event(app, kind, a, b, c);
        }, app_frame(app, micros) {
          mine.early ??= told.slice();
          return app_frame(app, micros);
        } } };
      }` });
  });
}

async function open(browser, options, query = "", times = {}) {
  const waiting = [];
  const asked = [];
  let up = true;
  let now = 0;
  let most = 0;
  const server = await serve(pageOf(PACKS, options), (file, response) => {
    if (!file.startsWith("models/")) return false;
    const name = file.slice("models/".length);
    asked.push(name);
    now += 1;
    most = Math.max(most, now);
    const wire = { name, response };
    if (up) waiting.push(wire);
    else response.destroy();
    response.on("close", () => {
      now -= 1;
      forget(wire);
    });
    return true;
  }, { "engine/first-assets.js": times });
  function forget(wire) {
    if (waiting.includes(wire)) waiting.splice(waiting.indexOf(wire), 1);
  }
  function connect(value) {
    up = value;
    if (!up) for (const { response } of waiting.slice()) response.destroy();
  }
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  await listen(page);
  await page.goto(server.url + query);
  async function ask(name) {
    for (const end = Date.now() + 20000; Date.now() < end; await new Promise((done) => setTimeout(done, 5))) {
      const wire = waiting.find((each) => each.name === name);
      if (wire) return wire;
    }
    throw new Error(`${name} is not asked for: ${asked}`);
  }
  async function take(name) {
    const wire = await ask(name);
    forget(wire);
    return wire.response;
  }
  const fileOf = (name) => (PACKS[name] ? pack(PACKS[name]) : glb(path.parse(name).name));
  const answer = async (name, data = fileOf(name)) => (await take(name)).writeHead(200, { "content-length": data.length }).end(data);
  const lose = async (name) => (await take(name)).writeHead(404).end();
  async function cut(name) {
    const data = fileOf(name);
    const response = await take(name);
    response.writeHead(200, { "content-length": data.length }).write(data.subarray(0, data.length >> 1), () => response.destroy());
  }
  const heard = () => page.evaluate(() => window.apps.at(-1));
  async function told(...want) {
    const { early } = await heard();
    await page.waitForFunction((count) => window.apps.at(-1).told.length >= count, early.length + want.length, { timeout: 20000 }).catch(() => {});
    assert.deepEqual(sorted((await heard()).told.slice(early.length)), sorted(want));
  }
  async function close() {
    assert.deepEqual(problems, []);
    await page.close();
    server.close();
    return { asked, most };
  }
  return { page, connect, ask, take, answer, lose, cut, heard, told, close };
}

async function shoot(page, which, label) {
  await page.keyboard.press(String.fromCharCode(97 + which));
  await page.evaluate(async (label) => {
    for (let k = 0; k < 3 || !window.kegaSettled; k += 1) await new Promise(requestAnimationFrame);
    const copy = Object.assign(document.createElement("canvas"), { width: 640, height: 360 }).getContext("2d", { willReadFrequently: true });
    for (const canvas of document.querySelectorAll("#stage canvas")) copy.drawImage(canvas, 0, 0, 640, 360);
    (window.pictures ??= {})[label] = copy.getImageData(0, 0, 640, 360).data;
  }, label);
}

const apart = (page, a, b) => page.evaluate(([a, b]) => window.pictures[a].reduce((far, value, k) => far + (Math.abs(value - window.pictures[b][k]) > 2), 0), [a, b]);

async function late(name, browser) {
  const { page, answer, lose, cut, heard, told, close } = await open(browser, FIRST);
  await answer("stone.glb");
  await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 20000 });
  assert.deepEqual(sorted((await heard()).early), states(COMING, ...LATE), `${name}: every mesh that comes later is told before the first frame`);
  await told();
  await shoot(page, BARE, "bare");
  await answer("a.bin");
  await told(...states(READY, "holes", "relief"));
  for (const which of [HOLES, WORN_HOLES]) await shoot(page, which, `${which} told`);
  await cut("b.bin");
  await answer("b.bin");
  await lose("glass.glb");
  await told(...states(READY, "holes", "relief", "full", "front", "both"), ...states(MISSING, "glass"));
  await answer("cloth.glb");
  await lose("c.bin");
  await answer("odd.glb");
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 20000 });
  await told(...states(READY, ...LATE.filter((each) => each !== "glass")), ...states(MISSING, "glass"));
  assert.deepEqual(await page.evaluate(() => window.kegaLaterLoaded.map((text) => text.split(":")[0])), ["glass"]);
  for (const which of [HOLES, WORN_HOLES]) {
    await shoot(page, which, `${which} last`);
    assert.equal(await apart(page, `${which} told`, `${which} last`), 0, `${name}: a mesh is drawn as soon as it is told`);
    assert.ok(await apart(page, `${which} told`, "bare") > 10000, `${name}: picture ${which} has its mesh`);
  }
  assert.deepEqual(await close(), { asked: ["stone.glb", ...Object.keys(PACKS), "b.bin", "glass.glb", "cloth.glb", "odd.glb"], most: 2 }, `${name}: a cut bundle is read again, a lost one goes on with its loose files`);
}

async function dropped(name, browser) {
  const { page, connect, ask, answer, cut, told, close } = await open(browser, FIRST);
  await cut("stone.glb");
  await answer("stone.glb");
  await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 20000 });
  for (const file of ["c.bin", "a.bin"]) await ask(file);
  connect(false);
  await page.waitForTimeout(1500);
  await told();
  connect(true);
  for (const file of [...Object.keys(PACKS), "glass.glb", "cloth.glb"]) await answer(file);
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 20000 });
  await told(...states(READY, ...LATE));
  assert.deepEqual(await page.evaluate(() => window.kegaLaterLoaded), [], `${name}: nothing stays missing after the network was gone for 1.5 seconds`);
  await shoot(page, BARE, "bare");
  await shoot(page, HOLES, "holes");
  assert.ok(await apart(page, "holes", "bare") > 10000, `${name}: a mesh that was read again is drawn`);
  await close();
}

async function silent(name, browser) {
  const { page, connect, take, answer, told, close } = await open(browser, FIRST, "", { QUIET: 800, KEEP: 2500 });
  await answer("stone.glb");
  await page.waitForFunction(() => window.kegaLoaded, null, { timeout: 20000 });
  await answer("c.bin");
  await take("a.bin");
  await answer("a.bin");
  await told(...states(READY, "odd", "holes", "relief"));
  connect(false);
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 30000 });
  const gone = LATE.filter((each) => !["odd", "holes", "relief"].includes(each));
  await told(...states(READY, "odd", "holes", "relief"), ...states(MISSING, ...gone));
  assert.deepEqual((await page.evaluate(() => window.kegaLaterLoaded.map((text) => text.split(":")[0]))).sort(), gone.sort(), `${name}: what never comes back is missing`);
  await close();
}

async function again(name, browser) {
  const { page, answer, lose, heard, told, close } = await open(browser, FIRST, "?dev");
  await answer("stone.glb");
  await page.waitForFunction(() => window.kegaDev?.getState().frame > 2, null, { timeout: 20000 });
  for (const file of ["a.bin", "b.bin"]) await answer(file);
  await lose("glass.glb");
  await told(...states(READY, "holes", "relief", "full", "front", "both"), ...states(MISSING, "glass"));
  await page.evaluate(() => window.kegaDev.blank({ pauseAfter: false }));
  await page.waitForFunction(() => window.kegaDev.getState().frame > 2, null, { timeout: 20000 });
  assert.deepEqual(sorted((await heard()).early), sorted([...states(MISSING, "glass"), ...states(COMING, "odd", "cloth")]), `${name}: a new App is told what it cannot draw yet`);
  for (const file of ["c.bin", "cloth.glb"]) await answer(file);
  await told(...states(READY, "odd", "cloth"));
  await close();
}

async function quiet(name, browser, options, query) {
  const { page, ask, answer, heard, close } = await open(browser, options, query);
  const files = [...Object.keys(PACKS), "glass.glb", "cloth.glb"];
  await answer("stone.glb");
  await Promise.all(files.map(ask));
  for (const file of files) await answer(file);
  await page.waitForFunction(() => window.apps?.at(-1).early, null, { timeout: 20000 });
  assert.deepEqual((await heard()).told, [], `${name}: nothing is told when everything is read before the start`);
  await close();
}

inBrowsers(async (name, browser) => {
  await Promise.all([late(name, browser), dropped(name, browser), silent(name, browser)]);
  await again(name, browser);
  await quiet(name, browser, FIRST, "?at=0");
  await quiet(name, browser, {}, "");
  console.log(`web boot later: ${name} ok`);
});
