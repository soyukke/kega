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

async function open(browser, options, query = "") {
  const wires = {};
  const wire = (name) => (wires[name] ??= Promise.withResolvers());
  const asked = [];
  let now = 0;
  let most = 0;
  const server = await serve(pageOf(PACKS, options), (name, response) => {
    asked.push(name);
    now += 1;
    most = Math.max(most, now);
    response.on("close", () => (now -= 1));
    wire(name).resolve(response);
    return true;
  });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  await listen(page);
  await page.goto(server.url + query);
  const ask = (name) => Promise.race([wire(name).promise, new Promise((done, fail) => setTimeout(() => fail(new Error(`${name} is not asked for: ${asked}`)), 20000))]);
  const answer = async (name, data = PACKS[name] ? pack(PACKS[name]) : glb(path.parse(name).name)) => (await ask(name)).writeHead(200, { "content-length": data.length }).end(data);
  const lose = async (name) => (await ask(name)).writeHead(404).end();
  async function cut(name) {
    const data = pack(PACKS[name]);
    const response = await ask(name);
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
  return { page, ask, answer, lose, cut, heard, told, close };
}

async function shoot(page, which, label) {
  await page.keyboard.press(String.fromCharCode(97 + which));
  await page.evaluate(async (label) => {
    for (let k = 0; k < 3; k += 1) await new Promise(requestAnimationFrame);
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
  for (const file of ["full.glb", "front.glb", "both.glb"]) await answer(file);
  await lose("glass.glb");
  await told(...states(READY, "holes", "relief", "full", "front", "both"), ...states(MISSING, "glass"));
  for (const file of ["cloth.glb", "c.bin"]) await answer(file);
  await page.waitForFunction(() => window.kegaLaterLoaded, null, { timeout: 20000 });
  await told(...states(READY, ...LATE.filter((each) => each !== "glass")), ...states(MISSING, "glass"));
  assert.deepEqual(await page.evaluate(() => window.kegaLaterLoaded.map((text) => text.split(":")[0])), ["glass"]);
  for (const which of [HOLES, WORN_HOLES]) {
    await shoot(page, which, `${which} last`);
    assert.equal(await apart(page, `${which} told`, `${which} last`), 0, `${name}: a mesh is drawn as soon as it is told`);
    assert.ok(await apart(page, `${which} told`, "bare") > 10000, `${name}: picture ${which} has its mesh`);
  }
  assert.deepEqual(await close(), { asked: ["stone.glb", ...Object.keys(PACKS), "full.glb", "front.glb", "both.glb", "glass.glb", "cloth.glb"], most: 2 });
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
  await late(name, browser);
  await again(name, browser);
  await quiet(name, browser, FIRST, "?at=0");
  await quiet(name, browser, {}, "");
  console.log(`web boot later: ${name} ok`);
});
