import assert from "node:assert/strict";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { decodeSlots } from "../../web/save.js";
import { AFTER_DAMAGE, FIRST, Model, SECOND, same, withoutTimes } from "./model.mjs";

const require = createRequire(import.meta.url);
const { webkit } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const { launchChromium } = require("../../../tools/browser.cjs");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".txt": "text/plain" };
const site = process.argv[2];

function serve() {
  const server = createServer((request, response) => {
    const file = join(site, decodeURIComponent(new URL(request.url, "http://x").pathname.replace(/\/$/, "/index.html")));
    if (!file.startsWith(site) || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(response);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done(server)));
}

async function play(context, url, script, { before = () => {}, until = (lines) => lines.at(-1) === "done" } = {}) {
  const page = await context.newPage();
  const lines = [];
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error.stack || error)));
  page.on("console", (message) => {
    if (message.type() === "log" && message.text().trim() !== "") lines.push(message.text());
  });
  await page.addInitScript((text) => { window.script = text; }, script);
  await page.addInitScript(before);
  await page.goto(url);
  const limit = Date.now() + 30000;
  while (!until(lines)) {
    assert.ok(problems.length === 0 && Date.now() < limit, `the script does not end: ${JSON.stringify(lines.slice(-5))} ${problems}`);
    await page.waitForTimeout(20);
  }
  const stored = await page.evaluate(() => [localStorage.getItem("demo.save"), localStorage.getItem("demo.save.bak")]);
  assert.deepEqual(problems, []);
  return { page, lines, stored };
}

async function run(context, url, script, options) {
  const { page, lines, stored } = await play(context, url, script, options);
  await page.close();
  const host = lines.filter((line) => /^(feature|slot|saved) /.test(line));
  return { host, stored, ...withoutTimes(lines.filter((line) => !host.includes(line))) };
}

async function damage(context, url) {
  const page = await context.newPage();
  await page.route("**/main.js", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
  await page.goto(url);
  await page.evaluate(() => new Promise((resolve, reject) => {
    const flip = (bytes, at) => { bytes[at < 0 ? bytes.length + at : at] ^= 1; };
    const edits = {
      auto_01: (_head, body) => flip(body.body, -1),
      auto_02: (head, body) => { flip(head.head, 30); flip(body.body, 30); },
      auto_03: (head, body) => { head.size -= 5; body.body = body.body.slice(0, -5); },
    };
    const request = indexedDB.open("demo.archives");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(["heads", "bodies"], "readwrite");
      const heads = transaction.objectStore("heads");
      const bodies = transaction.objectStore("bodies");
      for (const [name, edit] of Object.entries(edits)) {
        const key = ["world_01", name];
        const head = heads.get(key);
        const body = bodies.get(key);
        body.onsuccess = () => {
          edit(head.result, body.result);
          heads.put(head.result, key);
          bodies.put(body.result, key);
        };
      }
      for (const key of [["world_01"], ["world_01", "bad name"], ["world_01", 7], ["Bad Group", "auto_01"], "loose"]) heads.put({}, key);
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  }));
  await page.close();
}

async function checkArchives(browser, base) {
  const context = await browser.newContext();
  const model = new Model();
  const began = Math.floor(Date.now() / 1000);
  const first = await run(context, base, FIRST);
  same("first", first.trace, model.trace(FIRST));
  assert.deepEqual(first.host, ["feature 1"]);
  assert.ok(first.times.every((time) => time >= began && time <= Date.now() / 1000));

  await damage(context, base);
  model.damage("world_01", "auto_01", "body");
  model.damage("world_01", "auto_02", "head");
  model.damage("world_01", "auto_03", "head");
  same("damaged", (await run(context, base, AFTER_DAMAGE)).trace, model.trace(AFTER_DAMAGE));
  same("second", (await run(context, base, SECOND)).trace, model.trace(SECOND));

  const scratch = "save world_01 auto_01 0 1 10 1 dev\nlist world_01 0\ngroups 0\n";
  same("dev", (await run(context, `${base}?dev`, scratch)).trace, new Model().trace(scratch));
  same("after dev", (await run(context, base, "list world_01 0\n")).trace, model.trace("list world_01 0\n"));
  await context.close();
}

async function checkRefusals(browser, base) {
  const context = await browser.newContext();
  const script = "save world_01 auto_01 0 1 10 1 x\ngroups 0\n";
  const still = await play(context, `${base}?at=1`, script, { until: (lines) => lines.includes("ask 1") });
  await still.page.waitForFunction(() => document.title === "still 1");
  assert.deepEqual(still.lines, ["feature 0", "ask 1"]);
  await still.page.close();

  const blocked = await run(context, base, script, {
    before: () => { IDBFactory.prototype.open = () => { throw new Error("blocked"); }; },
  });
  assert.deepEqual(blocked.trace, ["ask 1", "event 1 1 0", "ask 2", "event 2 1 0", "list 0 0 -", "done"]);

  const full = await run(context, base, script, {
    before: () => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        put.apply(this, args);
        if (this.name === "bodies") this.transaction.abort();
      };
    },
  });
  assert.deepEqual(full.trace, ["ask 1", "event 1 1 0", "ask 2", "event 2 0 0", "list 0 0 -", "done"]);
  await context.close();
}

async function checkSlots(browser, base) {
  const context = await browser.newContext();
  const plain = () => { if (!localStorage.getItem("demo.save")) localStorage.setItem("demo.save", '{"0":7,"3":-5}'); };
  const moved = await run(context, base, "groups 0\n", { before: plain });
  assert.deepEqual(moved.host, ["feature 1", "slot 0 7", "slot 3 -5"]);
  assert.deepEqual(decodeSlots("demo", moved.stored[0]), { 0: 7, 3: -5 });

  const saved = await run(context, base, "put 3 42\nput 9 1\n");
  assert.deepEqual(saved.host, ["feature 1", "slot 0 7", "slot 3 -5", "saved 0 3 1", "saved 0 9 1"]);
  assert.deepEqual(decodeSlots("demo", saved.stored[0]), { 0: 7, 3: 42, 9: 1 });
  assert.deepEqual(decodeSlots("demo", saved.stored[1]), { 0: 7, 3: 42 });

  const tamper = () => localStorage.setItem("demo.save", '{"0":999999}');
  const recovered = await run(context, base, "put 1 1\n", { before: tamper });
  assert.deepEqual(recovered.host, ["feature 1", "slot 0 7", "slot 3 42", "saved 0 1 1"]);
  await context.close();
}

async function check(name, launch, base) {
  const browser = await launch();
  try {
    await Promise.all([checkArchives, checkRefusals, checkSlots].map((run) => run(browser, base)));
    console.log(`archives web: ${name} ok`);
  } finally {
    await browser.close();
  }
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}/`;
const checks = [check("chrome", () => launchChromium(), base)];
if (process.env.KEGA_WEBKIT_EXECUTABLE) checks.push(check("webkit", () => webkit.launch({ executablePath: process.env.KEGA_WEBKIT_EXECUTABLE }), base));
try {
  await Promise.all(checks);
} finally {
  server.closeAllConnections();
  server.close();
}
