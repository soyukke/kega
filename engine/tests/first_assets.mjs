import { test } from "node:test";
import assert from "node:assert/strict";
import { splitFirst, meshDelivery, loadMeshSources, meshResourceTracker } from "../web/first-assets.js";

test("一覧が無ければ全部を始める前に読む", () => {
  assert.deepEqual(splitFirst(["a", null, "b"], undefined), { now: ["a", null, "b"], later: [null, null, null] });
});

test("一覧の物だけを先に読み、残りを裏で読む (番号の位置はそのまま)", () => {
  assert.deepEqual(splitFirst([null, "a", "b", "c"], ["c"]), { now: [null, null, null, "c"], later: [null, "a", "b", null] });
});

test("空の一覧なら全部を裏で読む", () => {
  assert.deepEqual(splitFirst(["a", "b"], []), { now: [null, null], later: ["a", "b"] });
});

test("曲の名前は層のファイルに広げる", () => {
  const files = ["hit", "bgm_title", "bgm_title_top", "bgm_play"];
  const expand = (name) => (files.includes(name) ? [name] : files.filter((file) => file === `bgm_${name}` || file.startsWith(`bgm_${name}_`)));
  assert.deepEqual(splitFirst(files, ["title"], expand), { now: [null, "bgm_title", "bgm_title_top", null], later: ["hit", null, null, "bgm_play"] });
});

test("読む物に無い名前は投げる (書き間違いを始めに見つける)", () => {
  assert.throws(() => splitFirst(["a"], ["a", "nope"]), /nope/);
});

const base = "https://example.test/shapes/";
const phases = splitFirst(["low", null, "middle", "high", "middle", "extra"], ["low"]);
const source = { url: "set.bin", models: ["high", "middle"], decode: async () => new Map([
  ["middle", new ArrayBuffer(19)], ["high", new ArrayBuffer(23)],
]) };

test("packed and loose sources retain IDs, repeated names and phase boundaries", async () => {
  const { now, later } = meshDelivery(base, phases, [source]);
  assert.deepEqual(later.map(group => group.href), [base+"set.bin", base+"extra.glb"]);
  const seen = [];
  const requested = [];
  const load = (id, name, bytes) => seen.push([id, name, bytes?.byteLength ?? null]);
  const get = href => {
    requested.push(href);
    return new Response();
  };
  await loadMeshSources(now, load, undefined, get);
  assert.deepEqual(seen, [[0,"low",null]]);
  assert.deepEqual(requested, []);
  await loadMeshSources(later, load, [], get);
  assert.deepEqual(requested, [base+"set.bin"]);
  assert.deepEqual(seen.sort(), [[0,"low",null],[2,"middle",19],[3,"high",23],[4,"middle",19],[5,"extra",null]]);
});

test("invalid groups fail before any requests", () => {
  for (const models of [[], ["high","low"], ["middle","none"], ["high","high"]]) {
    assert.throws(() => meshDelivery(base, phases, [{...source, models}]));
  }
  assert.throws(() => meshDelivery(base, phases, [source, source]), /Repeated mesh source/);
  assert.throws(() => meshDelivery(base, phases, [{...source,url:"low.glb"}]), /Repeated mesh source/);
  assert.throws(() => meshDelivery(base, phases, [source, {...source,url:"two.bin"}]), /Repeated mesh/);
  assert.throws(() => meshDelivery(base, phases, [{...source,decode:false}]), /Invalid/);
});

test("a broken batch can fall back to the original files, with failures reported in their own phase", async t => {
  t.mock.method(console,"warn",() => {});
  const counts = new Map();
  const record = (id,name,bytes) => {
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (name === "low" || name === "high") throw new Error("bad file");
    if (name === "middle" && id === 4 && bytes) throw new Error("bad copy");
  };
  for (const mode of ["missing","incomplete","parse"]) {
    counts.clear();
    const group = mode === "incomplete" ? {...source, decode: () => new Map()} : source;
    const {now,later} = meshDelivery(base, phases,[group]);
    const failed = [];
    await assert.rejects(loadMeshSources(now,record),/bad file/);
    await loadMeshSources(later,record,failed,() => new Response(null, {status: mode === "missing" ? 404 : 200}));
    assert.deepEqual(failed,["high: bad file"]);
    assert.deepEqual([0,2,3,4,5].map(i => counts.get(i)),mode === "parse" ? [1,1,2,2,1] : [1,1,1,1,1]);
  }
});

test("report deferred dependencies and retried files only when they were not used at startup", () => {
  const tracker = meshResourceTracker();
  assert.equal(tracker.now(base+"common.png"), base+"common.png");
  for (const name of ["common.png","late.webp","late.webp","retry.glb","loose.glb"]) {
    tracker.later(base+name);
  }
  tracker.later("blob:https://example.test/1234");
  tracker.later("data:image/png;base64,AA==");
  assert.deepEqual(tracker.deferred([base+"pack.bin",base+"loose.glb"]),[
    base+"pack.bin",base+"loose.glb",base+"late.webp",base+"retry.glb",
  ]);
});
