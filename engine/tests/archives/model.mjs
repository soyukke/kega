import assert from "node:assert/strict";

const OK = 0;
const MISSING = 2;
const DAMAGED = 3;
const TOO_LARGE = 4;
const BUFFER = 300000;
const LARGEST = 16777216;
const DEVICES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

const pad = (number) => String(number).padStart(2, "0");

function payload(seed, size) {
  return Uint8Array.from({ length: size }, (_, k) => (seed * 31 + k * 7 + (k >> 8)) & 255);
}

function hash(bytes) {
  let value = 7;
  for (const byte of bytes) value = (Math.imul(value, 31) + byte) >>> 0;
  return value;
}

function clipLabel(label) {
  let text = label;
  while (Buffer.byteLength(text) > 128) text = [...text].slice(0, -1).join("");
  return text;
}

const keyOk = (key) => /^[0-9A-Za-z_-]{1,64}$/.test(key) && !DEVICES.test(key.toLowerCase());

export class Model {
  constructor() {
    this.groups = new Map();
    this.clock = 0;
  }

  damage(group, name, part) {
    this.groups.get(group).get(name).main.bad = part;
  }

  trace(script) {
    const lines = [];
    let events = [];
    let id = 0;
    let saving = false;
    for (const line of script.split("\n").filter(Boolean)) {
      const joined = line.startsWith("&");
      const request = joined ? line.slice(1) : line;
      const save = request.startsWith("save ");
      const answer = save && saving ? null : this.answer(request);
      saving = joined && (saving || (save && answer !== null));
      if (answer) id += 1;
      lines.push(`ask ${answer ? id : 0}`);
      if (answer) events.push(`event ${id} ${answer.code} ${answer.amount ?? 0}`, ...(answer.lines ?? []));
      if (!joined) {
        lines.push(...events);
        events = [];
      }
    }
    return [...lines, ...events, "done"];
  }

  answer(line) {
    const [op, group, name, kind, version, size, seed] = line.split(" ");
    const label = line.split(" ").slice(7).join(" ");
    if (op === "groups") return this.list("-", [...this.groups].filter(([, inside]) => inside.size > 0).map(([key, inside]) => ({ ...this.rows(inside)[0], name: key, snapshots: inside.size })), Number(group));
    if (!keyOk(group)) return null;
    const place = group.toLowerCase();
    const inside = this.groups.get(place) ?? new Map();
    if (op === "list") return this.list(place, this.rows(inside), Number(name));
    if (op === "drop") {
      this.groups.delete(place);
      return { code: inside.size > 0 ? OK : MISSING };
    }
    if (!keyOk(name)) return null;
    const file = name.toLowerCase();
    if (op === "save") return this.save(place, file, { kind: Number(kind), version: Number(version), size: Number(size), seed: Number(seed), label: clipLabel(label) });
    const record = inside.get(file);
    if (!record) return { code: MISSING };
    if (op === "delete") {
      inside.delete(file);
      return { code: OK };
    }
    const found = !record.main.bad ? record.main : record.backup && !record.backup.bad ? record.backup : null;
    if (!found) return { code: DAMAGED };
    if (found.size > BUFFER) return { code: TOO_LARGE, amount: found.size };
    return { code: OK, amount: found.size, lines: [`data ${found === record.main ? 0 : 1} ${hash(payload(found.seed, found.size))}`] };
  }

  save(group, name, snapshot) {
    if (snapshot.size < 0 || snapshot.size > LARGEST || snapshot.kind > 255 || snapshot.version < 0) return null;
    if (snapshot.size > BUFFER) return { code: TOO_LARGE, amount: snapshot.size };
    if (!this.groups.has(group)) this.groups.set(group, new Map());
    const inside = this.groups.get(group);
    const old = inside.get(name);
    this.clock += 1;
    inside.set(name, { main: { ...snapshot, name, at: this.clock }, backup: old ? (old.main.bad ? old.backup : old.main) : null });
    return { code: OK };
  }

  rows(inside) {
    const shown = [...inside].map(([name, { main, backup }]) => {
      const found = main.bad !== "head" ? main : backup && backup.bad !== "head" ? backup : null;
      return found ? { ...found, snapshots: 1, damaged: 0 } : { name, kind: 0, version: 0, size: 0, snapshots: 1, damaged: 1, label: "", at: 0 };
    });
    return shown.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  }

  list(group, rows, from) {
    const sorted = rows.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
    const shown = sorted.slice(Math.max(from, 0), Math.max(from, 0) + 128);
    const lines = [`list ${shown.length} ${sorted.length} ${group}`];
    for (const row of shown) lines.push(`row ${row.name} ${row.kind} ${row.version} ${row.size} ${row.snapshots} ${row.damaged} ${row.label}`);
    return { code: OK, amount: sorted.length, lines };
  }
}

export function withoutTimes(lines) {
  const times = lines.filter((line) => line.startsWith("time ")).map((line) => Number(line.slice(5)));
  return { trace: lines.filter((line) => !line.startsWith("time ")), times };
}

export function same(label, got, want) {
  got.forEach((line, k) => assert.equal(line, want[k], `${label}: line ${k + 1}`));
  assert.equal(got.length, want.length, `${label}: lines`);
}

const world = (group, shift) => {
  const lines = [];
  for (let n = 1; n <= 22; n += 1) {
    lines.push(`save ${group} auto_${pad(n)} 2 3 ${n === 9 ? 200000 : 900 + n * 10} ${shift + n} Day ${n}`);
    if (n % 7 === 0) lines.push(`save ${group} manual_${pad(n / 7)} 1 3 ${70000 + n} ${shift + 100 + n} Before the storm ${n / 7}`);
  }
  return lines;
};

export const FIRST = [
  "groups 0",
  "list world_01 0",
  "load world_01 auto_01",
  "delete world_01 auto_01",
  "drop world_01",
  ...world("world_01", 0),
  ...world("world_02", 1000),
  "groups 0",
  "list world_01 0",
  "list world_02 0",
  "list world_02 20",
  "list world_02 99",
  ...[1, 2].flatMap((w) => Array.from({ length: 22 }, (_, n) => `load world_0${w} auto_${pad(n + 1)}`)),
  "load world_01 manual_03",
  "load world_02 manual_03",
  "save world_01 auto_01 2 4 1234 777 Day 23",
  "load world_01 auto_01",
  "load world_02 auto_01",
  "list world_01 0",
  "",
].join("\n");

export const SECOND = [
  "groups 0",
  "&save world_03 checkpoint-A 3 9 0 0 ",
  "&save world_03 second 3 9 1 1 refused",
  "&list world_03 0",
  "&load world_03 CHECKPOINT-a",
  "&load world_03 second",
  "groups 0",
  "&save ../world_03 checkpoint-B 3 9 1 1 refused",
  "&save world_03 checkpoint-B 3 9 1 1 x",
  "load world_03 checkpoint-b",
  `save World_03 long 0 2147483647 300000 5 ${"春".repeat(60)}`,
  "load world_03 long",
  "save world_03 big 0 0 300001 5 big",
  "save world_03 huge 0 0 16777217 5 huge",
  "save world_03 kind 256 0 1 1 x",
  "save world_03 version 0 -1 1 1 x",
  ...["..", "../world_01", "a/b", "a\\b", "", ".", "a.b", "con", "NUL", "com1", "Lpt9", "名前", "x".repeat(65)].flatMap((bad) => [
    `save ${bad} auto_01 0 0 1 1 x`,
    `save world_03 ${bad} 0 0 1 1 x`,
    `load world_03 ${bad}`,
    `delete world_03 ${bad}`,
    `drop ${bad}`,
    `list ${bad} 0`,
  ]),
  `save ${"y".repeat(64)} com10 0 0 1 1 edge`,
  `load ${"y".repeat(64)} com10`,
  "list world_03 0",
  "delete world_01 auto_05",
  "load world_01 auto_05",
  "load world_02 auto_05",
  "list world_01 0",
  "drop world_02",
  "groups 0",
  "list world_02 0",
  "load world_02 auto_01",
  "load world_01 auto_22",
  "drop world_02",
  "",
].join("\n");

export const PAGES = [
  ...Array.from({ length: 140 }, (_, n) => `save many snap_${String(n + 1).padStart(3, "0")} 0 1 ${n} ${n} page`),
  "list many 0",
  "list many 128",
  "list many 139",
  "drop many",
  "groups 0",
  "",
].join("\n");

export const AFTER_DAMAGE = [
  "list world_01 0",
  "load world_01 auto_01",
  "load world_01 auto_02",
  "load world_01 auto_03",
  "save world_01 auto_01 2 5 4321 888 Day 24",
  "load world_01 auto_01",
  "list world_01 0",
  "",
].join("\n");
