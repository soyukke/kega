import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createArchive } from "../../web/archive.js";
import { byteInput } from "../../web/byte-input.js";
import { loadWasm } from "../wasm.mjs";
import { AFTER_DAMAGE, FIRST, Model, PAGES, SECOND, same, withoutTimes } from "./model.mjs";

const [probe, dist, work] = process.argv.slice(2);

function native(place, script, env = {}) {
  const file = join(work, "script.txt");
  writeFileSync(file, script);
  const options = { encoding: "utf8", maxBuffer: 1 << 26, env: { ...process.env, ...env } };
  return withoutTimes(execFileSync(probe, [place, file], options).trimEnd().split("\n"));
}

function checkMemory() {
  const { trace, times } = native("memory", FIRST + SECOND + PAGES);
  same("memory", trace, new Model().trace(FIRST + SECOND + PAGES));
  assert.ok(times.every((time) => time > 0 && time < 1000));
}

function checkDisk() {
  const dir = join(mkdtempSync(join(work, "disk-")), "deep", "folder");
  const model = new Model();
  const began = Math.floor(Date.now() / 1000);
  const first = native(dir, FIRST);
  same("disk", first.trace, model.trace(FIRST));
  assert.ok(first.times.every((time) => time >= began && time <= Date.now() / 1000));

  const folder = join(dir, "archives", "world_01");
  assert.deepEqual(readdirSync(join(dir, "archives")).sort(), ["world_01", "world_02"]);
  assert.deepEqual(readdirSync(folder).filter((file) => !/^(auto|manual)_\d\d\.dat$/.test(file)), ["auto_01.dat.bak"]);
  assert.equal(readFileSync(join(folder, "auto_09.dat")).subarray(0, 4).toString(), "KSAV");
  const text = readFileSync(join(folder, "manual_01.dat"), "latin1");
  assert.ok(!text.includes("storm"), "a label should not be readable in the file");

  damage(folder, model);
  writeFileSync(join(folder, "notes.txt"), "keep");
  writeFileSync(join(folder, "bad name.dat"), "keep");
  mkdirSync(join(folder, "folder.dat"));
  same("damaged", native(dir, AFTER_DAMAGE).trace, model.trace(AFTER_DAMAGE));
  same("second", native(dir, SECOND).trace, model.trace(SECOND));
  assert.ok(!existsSync(join(dir, "archives", "world_02")));

  writeFileSync(join(folder, "auto_01.dat.new"), "cut");
  writeFileSync(join(folder, "auto_99.dat.new"), "cut");
  const drop = "drop world_01\ngroups 0\nlist world_01 0\n";
  same("drop", native(dir, drop).trace, model.trace(drop));
  assert.deepEqual(readdirSync(folder).sort(), ["bad name.dat", "folder.dat", "notes.txt"]);
}

function checkOpen() {
  const dir = mkdtempSync(join(work, "open-"));
  const script = "save world_01 auto_01 2 1 100 1 Day 1\nload world_01 auto_01\n";
  same("open", native("open", script, { KEGA_SAVE: dir }).trace, new Model().trace(script));
  assert.deepEqual(readdirSync(join(dir, "archives", "world_01")), ["auto_01.dat"]);
}

function flip(file, at) {
  const bytes = readFileSync(file);
  bytes[at < 0 ? bytes.length + at : at] ^= 1;
  writeFileSync(file, bytes);
}

function damage(folder, model) {
  flip(join(folder, "auto_01.dat"), -1);
  model.damage("world_01", "auto_01", "body");
  flip(join(folder, "auto_02.dat"), 30);
  model.damage("world_01", "auto_02", "head");
  const cut = readFileSync(join(folder, "auto_03.dat"));
  writeFileSync(join(folder, "auto_03.dat"), cut.subarray(0, cut.length - 5));
  model.damage("world_01", "auto_03", "head");
}

function checkRecovery() {
  const dir = mkdtempSync(join(work, "recover-"));
  const folder = join(dir, "archives", "world_01");
  const file = join(folder, "auto_01.dat");
  const row = (script) => native(dir, script).trace;
  row("save world_01 auto_01 2 1 100000 1 old\nsave world_01 auto_01 2 2 100000 2 new\n");
  const good = readFileSync(file);
  const load = "load world_01 auto_01\n";
  const old = row(load).join();
  for (const at of [0, 4, 5, 6, 8, 12, 16, 20, 33, 40, 50000, 100035]) {
    writeFileSync(file, good);
    const fresh = row(load).join();
    flip(file, at);
    const recovered = row(load);
    assert.ok(recovered[1] === "event 1 0 100000" && recovered[2].startsWith("data 1 "), `byte ${at}: ${recovered}`);
    assert.notEqual(recovered.join(), fresh);
  }
  rmSync(file);
  assert.ok(row(load)[2].startsWith("data 1 "));
  assert.deepEqual(row("list world_01 0\n").slice(2, 4), ["list 1 1 world_01", "row auto_01 2 1 100000 1 0 old"]);
  flip(`${file}.bak`, 60);
  assert.deepEqual(row(load).slice(0, 2), ["ask 1", "event 1 3 0"]);
  writeFileSync(`${file}.bak`, "broken");
  assert.deepEqual(row("groups 0\n").slice(2, 4), ["list 1 1 -", "row world_01 0 0 0 1 1 "]);
  assert.deepEqual(row("delete world_01 auto_01\n").slice(1, 2), ["event 1 0 0"]);
  assert.ok(!existsSync(folder) && old.length > 0);
}

function checkFailures() {
  const dir = mkdtempSync(join(work, "blocked-"));
  writeFileSync(join(dir, "archives"), "a file in the way");
  assert.deepEqual(native(dir, "save world_01 auto_01 0 0 1 1 x\ngroups 0\nload world_01 auto_01\n").trace, ["ask 1", "event 1 1 0", "ask 2", "event 2 0 0", "list 0 0 -", "ask 3", "event 3 2 0", "done"]);
  assert.deepEqual(native("", "save world_01 auto_01 0 0 1 1 x\ngroups 0\n").trace, ["ask 1", "event 1 1 0", "ask 2", "event 2 1 0", "list 0 0 -", "done"]);
}

async function checkWasm() {
  let output = "";
  const input = byteInput(() => {});
  let program;
  let app;
  let script;
  const archive = createArchive({
    name: "demo",
    memory: true,
    deliver: (id, code, amount, bytes) => input.lend(bytes, () => program.app_event(app, 43, id, code, amount)),
  });
  program = await loadWasm(dist, {
    read_web_asset: (host, _id, offset, pointer, capacity) => host.writeBytes(pointer, script.subarray(offset, offset + capacity)),
    read_web_input: input.read,
    ask_web_archive: archive.ask,
  }, (_stream, bytes) => {
    output += Buffer.from(bytes).toString("latin1");
    return true;
  });
  const run = (text) => {
    script = Buffer.from(text);
    output = "";
    app = program.app_new(0);
    for (let frames = 0; !output.endsWith("done\n"); frames += 1) {
      assert.ok(frames < 5000, "the script does not end");
      archive.drain();
      program.app_frame(app, 16000);
    }
    return withoutTimes(Buffer.from(output, "latin1").toString().trimEnd().split("\n"));
  };
  const model = new Model();
  const all = run(FIRST + SECOND + PAGES);
  same("wasm", all.trace, model.trace(FIRST + SECOND + PAGES));
  assert.ok(all.times.every((time) => time > 0 && time < 1000));
  archive.reset();
  same("wasm after a reset", run("groups 0\n").trace, new Model().trace("groups 0\n"));
}

checkMemory();
checkDisk();
checkOpen();
checkRecovery();
checkFailures();
await checkWasm();
console.log("archives: ok");
