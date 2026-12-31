import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOX_SLOTS, boxKey, openBox, sealBox } from "../../web/save-box.js";
import { decodeSlots, encodeSlots } from "../../web/save.js";
import { checkWebSave } from "../save.mjs";

const NONE = 0;
const FILE = 1;
const BACKUP = 2;
const LEGACY = 3;

const [probe, work] = process.argv.slice(2);
const folder = () => mkdtempSync(join(work, "slots-"));
const main = (dir) => join(dir, "save.dat");
const backup = (dir) => join(dir, "save.dat.bak");
const fresh = (dir) => join(dir, "save.dat.new");
const plain = (dir) => join(dir, "save.txt");
const stored = (file, name = "demo") => decodeSlots(name, readFileSync(file, "base64"));
const sealed = (slots, name = "demo") => Buffer.from(encodeSlots(name, slots), "base64");

function run(command, dir, writes, name) {
  const numbers = execFileSync(probe, [command, dir, name, ...writes.flat().map(String)], { encoding: "utf8" }).trim().split("\n").map(Number);
  const [source, count] = numbers;
  const slots = Object.fromEntries(Array.from({ length: count }, (_, k) => [numbers[2 + k * 2], numbers[3 + k * 2]]));
  return { source, slots, result: numbers.slice(2 + count * 2) };
}

const slots = (dir, writes = [], name = "demo") => run("slots", dir, writes, name);

function filled() {
  const dir = folder();
  slots(dir, [[1, 10], [2, -20]]);
  slots(dir, [[1, 11]]);
  return dir;
}

function checkContainer() {
  const key = boxKey("demo");
  const known = sealBox(key, BOX_SLOTS, new Uint8Array(), new TextEncoder().encode("123456789"));
  assert.equal(new DataView(known.buffer).getUint32(12, true), 0xcbf43926);
  assert.equal(Buffer.from(known).toString("hex"), "4b53415601010000090000002639f4cb79027f8f756846e0d017d5dfce");
  for (const size of [0, 1, 3, 4, 5, 70001]) {
    const payload = Uint8Array.from({ length: size }, (_, k) => (k * 7 + (k >> 8)) & 255);
    const meta = Uint8Array.from({ length: size % 6 }, (_, k) => k + 1);
    const box = openBox(key, BOX_SLOTS, sealBox(key, BOX_SLOTS, meta, payload));
    assert.deepEqual([box.meta, box.payload], [meta, payload]);
  }
}

function checkRoundTrip() {
  const dir = folder();
  assert.deepEqual(slots(dir), { source: NONE, slots: {}, result: [] });
  assert.deepEqual(readdirSync(dir), []);
  assert.deepEqual(slots(dir, [[1, 10], [8191, -2147483647], [0, 2147483647]]).result, [0, 1, 3]);
  const want = { 0: 2147483647, 1: 10, 8191: -2147483647 };
  assert.deepEqual(slots(dir), { source: FILE, slots: want, result: [] });
  const bytes = readFileSync(main(dir));
  assert.equal(bytes.subarray(0, 4).toString(), "KSAV");
  assert.deepEqual(stored(main(dir)), want);
  assert.ok(!existsSync(backup(dir)) && !existsSync(fresh(dir)));

  assert.deepEqual(slots(dir, [[1, 11]]).result, [0, 1, 1]);
  assert.deepEqual(stored(main(dir)), { ...want, 1: 11 });
  assert.deepEqual(stored(backup(dir)), want);

  writeFileSync(main(dir), sealed({ 3: -3, 7: 70 }));
  assert.deepEqual(slots(dir), { source: FILE, slots: { 3: -3, 7: 70 }, result: [] });
}

function checkTampering() {
  const dir = filled();
  const good = readFileSync(main(dir));
  const older = readFileSync(backup(dir));
  const recovered = { source: BACKUP, slots: { 1: 10, 2: -20 }, result: [] };
  for (let k = 0; k < good.length; k += 1) {
    const changed = Buffer.from(good);
    changed[k] ^= 0x10;
    writeFileSync(main(dir), changed);
    assert.deepEqual(slots(dir), recovered, `changed byte ${k}`);
  }
  const broken = [
    good.subarray(0, good.length - 1),
    good.subarray(0, 19),
    Buffer.concat([good, Buffer.from([0])]),
    Buffer.alloc(0),
    Buffer.alloc(good.length),
    Buffer.from("1 999999\n"),
    sealed({ 1: 999999 }, "other"),
  ];
  for (const bytes of broken) {
    writeFileSync(main(dir), bytes);
    assert.deepEqual(slots(dir), recovered, `file of ${bytes.length} bytes`);
  }

  assert.deepEqual(slots(dir, [[3, 30]]).result, [0, 3, 1]);
  assert.deepEqual(stored(main(dir)), { 1: 10, 2: -20, 3: 30 });
  assert.deepEqual(readFileSync(backup(dir)), older, "a damaged file should not replace the backup");
  assert.deepEqual(slots(dir), { source: FILE, slots: { 1: 10, 2: -20, 3: 30 }, result: [] });

  rmSync(main(dir));
  assert.deepEqual(slots(dir), recovered);
  writeFileSync(backup(dir), "broken");
  assert.deepEqual(slots(dir), { source: NONE, slots: {}, result: [] });
}

function checkMigration() {
  const dir = folder();
  const text = "7 -3\n1023 2147483647\n9000 1\n";
  writeFileSync(plain(dir), text);
  const old = { 7: -3, 1023: 2147483647 };
  assert.deepEqual(slots(dir), { source: LEGACY, slots: old, result: [] });
  assert.deepEqual(readdirSync(dir), ["save.txt"]);
  assert.deepEqual(slots(dir, [[8, 80]]), { source: LEGACY, slots: old, result: [0, 8, 1] });
  assert.deepEqual(stored(main(dir)), { ...old, 8: 80 });
  assert.equal(readFileSync(plain(dir), "utf8"), text);

  writeFileSync(plain(dir), "7 999999\n");
  assert.deepEqual(slots(dir), { source: FILE, slots: { ...old, 8: 80 }, result: [] });
  slots(dir, [[8, 81]]);
  writeFileSync(main(dir), "7 999999\n");
  assert.deepEqual(slots(dir), { source: BACKUP, slots: { ...old, 8: 80 }, result: [] });
  writeFileSync(backup(dir), "broken");
  assert.deepEqual(slots(dir), { source: LEGACY, slots: { 7: 999999 }, result: [] });
}

function checkFailures() {
  const dir = filled();
  mkdirSync(fresh(dir));
  assert.deepEqual(slots(dir, [[1, 99]]).result, [1, 1, 1]);
  assert.deepEqual([stored(main(dir)), stored(backup(dir))], [{ 1: 11, 2: -20 }, { 1: 10, 2: -20 }]);
  rmSync(fresh(dir), { recursive: true });

  rmSync(backup(dir));
  mkdirSync(join(backup(dir), "blocked"), { recursive: true });
  assert.deepEqual(slots(dir, [[1, 12]]).result, [0, 1, 1]);
  assert.deepEqual(stored(main(dir)), { 1: 12, 2: -20 });
  assert.ok(!existsSync(fresh(dir)));

  const names = folder();
  slots(names, [[1, 1]], "demo");
  assert.deepEqual(slots(names, [], "other"), { source: NONE, slots: {}, result: [] });
}

function checkSandbox() {
  const dir = filled();
  const before = readFileSync(main(dir));
  assert.deepEqual(run("sandbox", dir, [], "demo"), { source: NONE, slots: {}, result: [0, 1, 1] });
  assert.deepEqual(readFileSync(main(dir)), before);
}

checkContainer();
checkRoundTrip();
checkTampering();
checkMigration();
checkFailures();
checkSandbox();
assert.deepEqual(checkWebSave(), []);
console.log("save slots: ok");
