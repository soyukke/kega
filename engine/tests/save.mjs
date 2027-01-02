import { readFileSync } from "node:fs";
import { SAVE_RESULT, createSave, decodeSlots, encodeSlots, pageStorage } from "../web/save.js";

const NOTE_SAVE = 1001;
const KEY = "demo.save";
const BACKUP = "demo.save.bak";

function memoryStorage(entries = {}) {
  const items = new Map(Object.entries(entries));
  const storage = {
    items,
    sets: 0,
    failGet: false,
    failSet: false,
    getItem(key) {
      if (storage.failGet) throw new Error("SecurityError");
      return items.get(key) ?? null;
    },
    setItem(key, value) {
      if (key === KEY) storage.sets += 1;
      if (storage.failSet) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
  return storage;
}

function loaded(save) {
  const entries = [];
  save.load((slot, value) => entries.push([slot, value]));
  return JSON.stringify(entries);
}

function quietly(run) {
  const warn = console.warn;
  const warnings = [];
  console.warn = (text) => warnings.push(text);
  try {
    return [run(), warnings.length];
  } finally {
    console.warn = warn;
  }
}

const note = (a, b, kind = NOTE_SAVE) => ({ kind, a, b, c: 0 });

function checkResults(check) {
  const storage = memoryStorage({ [KEY]: encodeSlots("demo", { 0: 12, 1: -5 }) });
  const stored = () => decodeSlots("demo", storage.items.get(KEY)) ?? {};
  const save = createSave(storage, KEY);
  check(loaded(save) === "[[0,12],[1,-5]]" && storage.sets === 0, `loaded ${loaded(save)}`);

  const ignored = save.apply([note(-1, 1), note(8192, 1), note(3, 2 ** 31), note(0, 1, 999)], NOTE_SAVE);
  check(ignored === null && storage.sets === 0, "invalid notes should not write");

  const ok = save.apply([note(5, 100), note(3, 200)], NOTE_SAVE);
  check(ok?.result === SAVE_RESULT.ok && ok.slot === 5 && ok.count === 2 && storage.sets === 1, `ok result ${JSON.stringify(ok)}`);
  check(stored()["5"] === 100 && stored()["3"] === 200 && stored()["0"] === 12, `stored after ok ${JSON.stringify(stored())}`);

  storage.failSet = true;
  const failed = save.apply([note(5, 999), note(6, 777)], NOTE_SAVE);
  check(failed?.result === SAVE_RESULT.failed && failed.slot === 5 && failed.count === 2, `failed result ${JSON.stringify(failed)}`);
  const retryFail = save.apply([note(5, 999)], NOTE_SAVE);
  check(retryFail?.result === SAVE_RESULT.failed && retryFail.slot === 5 && retryFail.count === 1, `retry fail ${JSON.stringify(retryFail)}`);

  storage.failSet = false;
  const otherOk = save.apply([note(7, 42)], NOTE_SAVE);
  check(otherOk?.result === SAVE_RESULT.ok && otherOk.slot === 7 && otherOk.count === 1, `other ok ${JSON.stringify(otherOk)}`);
  check(stored()["5"] === 100 && stored()["6"] === undefined && stored()["7"] === 42, `rollback leaked: ${JSON.stringify(stored())}`);

  const retryOk = save.apply([note(5, 999)], NOTE_SAVE);
  check(retryOk?.result === SAVE_RESULT.ok && retryOk.slot === 5 && retryOk.count === 1, `retry ok ${JSON.stringify(retryOk)}`);
  check(stored()["5"] === 999, `stored after retry ${JSON.stringify(stored())}`);
  check(loaded(createSave(storage, KEY)) === "[[0,12],[1,-5],[3,200],[5,999],[7,42]]", "reopened save should return every slot");

  storage.failGet = true;
  storage.failSet = true;
  const restricted = createSave(storage, KEY);
  const res = restricted.apply([note(2, 1)], NOTE_SAVE);
  check(loaded(restricted) === "[]" && res?.result === SAVE_RESULT.failed && res.slot === 2 && res.count === 1, `restricted ${JSON.stringify(res)}`);
}

function checkMigration(check) {
  const plain = JSON.stringify({ 0: 12, 1: -5, bad: 9, 8192: 1, 2: 2 ** 31 });
  const storage = memoryStorage({ [KEY]: plain });
  check(loaded(createSave(storage, KEY)) === "[[0,12],[1,-5]]", "plain save should load");
  const moved = storage.items.get(KEY);
  check(storage.sets === 1 && moved.startsWith("S1NBV") && !moved.includes("{"), `plain save should be sealed on load: ${moved}`);
  check(loaded(createSave(storage, KEY)) === "[[0,12],[1,-5]]" && storage.sets === 1, "plain save should be sealed once");

  storage.items.set(KEY, JSON.stringify({ 0: 999999 }));
  const [edited, warnings] = quietly(() => createSave(storage, KEY));
  check(loaded(edited) === "[[0,12],[1,-5]]" && warnings === 1, "plain text put over a sealed save should be rejected");

  const full = memoryStorage({ [KEY]: plain });
  full.failSet = true;
  const kept = createSave(full, KEY);
  check(loaded(kept) === "[[0,12],[1,-5]]" && full.items.get(KEY) === plain, "plain save should survive a failed move");
}

function checkDamage(check) {
  const storage = memoryStorage();
  const save = createSave(storage, KEY);
  save.apply([note(1, 10)], NOTE_SAVE);
  save.apply([note(1, 20)], NOTE_SAVE);
  const sealed = storage.items.get(KEY);
  check(JSON.stringify(decodeSlots("demo", storage.items.get(BACKUP))) === '{"1":10}', "previous save should be kept as the backup");
  check(decodeSlots("other", sealed) === null, "a save of another app should be rejected");

  const bytes = Buffer.from(sealed, "base64");
  for (let k = 0; k < bytes.length; k += 1) {
    const changed = Buffer.from(bytes);
    changed[k] ^= 1;
    check(decodeSlots("demo", changed.toString("base64")) === null, `changed byte ${k} should be detected`);
  }
  check(decodeSlots("demo", bytes.subarray(0, bytes.length - 1).toString("base64")) === null, "a cut save should be detected");

  for (const bad of [sealed.replace(/.$/, "?"), sealed.slice(0, 20), "", "[]", "hello"]) {
    storage.items.set(KEY, bad);
    const [again, warnings] = quietly(() => createSave(storage, KEY));
    check(loaded(again) === "[[1,10]]" && warnings === 1, `damaged save should fall back to the backup: ${JSON.stringify(bad)}`);
  }
  const [recovered] = quietly(() => createSave(storage, KEY));
  recovered.apply([note(2, 5)], NOTE_SAVE);
  check(JSON.stringify(decodeSlots("demo", storage.items.get(KEY))) === '{"1":10,"2":5}', "a recovered save should be written again");
  check(JSON.stringify(decodeSlots("demo", storage.items.get(BACKUP))) === '{"1":10}', "a damaged save should not replace the backup");

  storage.items.set(KEY, "broken");
  storage.items.set(BACKUP, "broken");
  const [empty, warnings] = quietly(() => createSave(storage, KEY));
  check(loaded(empty) === "[]" && warnings === 1, "a save without a readable copy should start empty");
}

function checkDenied(check) {
  const storage = memoryStorage();
  check(pageStorage({ localStorage: storage }) === storage, "a page that may keep a save should use it");
  const denied = { get localStorage() {
    throw new Error("SecurityError");
  } };
  const save = createSave(pageStorage(denied), KEY);
  const result = save.apply([note(4, 8)], NOTE_SAVE);
  check(loaded(save) === "[]" && result?.result === SAVE_RESULT.failed && result.slot === 4 && result.count === 1, `a page that may not read localStorage should start empty and tell the failure ${JSON.stringify(result)}`);
}

export function savedSlots(file, name = "") {
  return JSON.stringify(decodeSlots(name, readFileSync(file, "base64")));
}

export function checkWebSave() {
  const problems = [];
  const check = (ok, message) => {
    if (!ok) problems.push(`web save: ${message}`);
  };
  checkResults(check);
  checkMigration(check);
  checkDamage(check);
  checkDenied(check);
  return problems;
}
