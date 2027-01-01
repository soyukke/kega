import { test } from "node:test";
import assert from "node:assert/strict";
import { bootProgress } from "../web/boot.js";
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
  const request = href => {
    requested.push(href);
    return new Response(new Uint8Array(href.length - base.length));
  };
  await loadMeshSources(now, load, { request });
  assert.deepEqual(seen, [[0,"low",7]]);
  assert.deepEqual(requested.splice(0), [base+"low.glb"]);
  const settled = [];
  await loadMeshSources(later, load, { settled: (...news) => settled.push(news), request });
  assert.deepEqual(requested, [base+"set.bin", base+"extra.glb"]);
  assert.deepEqual(seen.sort(), [[0,"low",7],[2,"middle",19],[3,"high",23],[4,"middle",19],[5,"extra",9]]);
  assert.deepEqual(settled.sort(), [[2,"middle",undefined],[3,"high",undefined],[4,"middle",undefined],[5,"extra",undefined]]);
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
    const settled = [];
    await assert.rejects(loadMeshSources(now,record,{request: () => new Response()}),/bad file/);
    await loadMeshSources(later,record,{
      settled: (id,name,error) => settled.push([id,name,error?.message]),
      request: href => new Response(null, {status: mode === "missing" && href === base+"set.bin" ? 404 : 200}),
    });
    assert.deepEqual(settled.sort(),[[2,"middle",undefined],[3,"high","bad file"],[4,"middle",undefined],[5,"extra",undefined]]);
    assert.deepEqual([0,2,3,4,5].map(i => counts.get(i)),mode === "parse" ? [1,1,2,2,1] : [1,1,1,1,1]);
  }
});

const idle = () => new Promise(done => setTimeout(done, 2));

function slowly(headersOf) {
  const sizes = { "one.bin": 1000, "two.bin": 4000, "loose.glb": 500 };
  const pack = (url, models) => ({ url, models, decode: async response => {
    await response.arrayBuffer();
    return new Map(models.map(name => [name, new ArrayBuffer(8)]));
  } });
  const packs = [pack("one.bin", ["a","b"]), pack("two.bin", ["c","d","e"])];
  const { now } = meshDelivery(base, splitFirst(["a","b","c","d","e","loose"]), packs);
  const files = Object.fromEntries(Object.entries(sizes).map(([name, size]) => {
    let line;
    const body = new ReadableStream({ start: controller => { line = controller; } });
    const answer = Promise.withResolvers();
    return [name, {
      answer, arrive: (status = 200) => answer.resolve(new Response(body, { status, headers: headersOf(name, size) })),
      send: bytes => line.enqueue(new Uint8Array(bytes)), end: () => line.close(), cut: () => line.error(new TypeError("cut")),
    }];
  }));
  const seen = [];
  const progress = bootProgress(news => seen.push(news), ["host","meshes"]);
  progress.step("host", 1, 1);
  seen.length = 0;
  const waiting = [];
  const load = (id, name, bytes) => new Promise(ready => waiting.push({ name, bytes, ready }));
  const request = href => files[href.slice(base.length)].answer.promise;
  const done = loadMeshSources(now, load, { tell: (loaded, total) => progress.step("meshes", loaded, total), request });
  async function build(count = waiting.length) {
    for (const { ready } of waiting.splice(0, count)) {
      ready();
      await idle();
    }
  }
  function steps() {
    const ratios = seen.map(({ ratio }) => ratio);
    assert.ok(ratios.every((ratio, k) => k === 0 || ratio > ratios[k - 1]), `${ratios}`);
    assert.ok(seen.every(({ ratio, loaded, total }) => (ratio === 1) === (loaded === total)));
    return seen.splice(0).map(({ loaded, total }) => [loaded, total]);
  }
  return { files, waiting, build, steps, done };
}

const sized = (name, size) => ({ "content-length": `${size}` });

test("every part of a bundle or a loose file that arrives moves the meshes forward", async () => {
  const { files, waiting, build, steps, done } = slowly(sized);
  for (const file of Object.values(files)) file.arrive();
  await idle();
  for (const [name, bytes, loaded] of [["one.bin",500,450],["two.bin",1000,1350],["two.bin",1000,2250],["loose.glb",500,2700],["one.bin",500,3150],["two.bin",2000,4950]]) {
    files[name].send(bytes);
    await idle();
    assert.deepEqual(steps(), [[loaded, 5500]], `${name} + ${bytes}`);
  }
  for (const file of Object.values(files)) file.end();
  await idle();
  assert.deepEqual(waiting.map(({ name }) => name).sort(), ["a","b","c","d","e","loose"]);
  assert.deepEqual(steps(), [], "everything has arrived, nothing is built");
  await build(5);
  assert.equal(steps().length, 5);
  await build();
  await done;
  assert.deepEqual(steps(), [[5500, 5500]]);
});

test("files of unknown sizes are counted by the models that are built", async () => {
  for (const unknown of [() => ({}), () => ({ "content-length": "100, 100" }), (name, size) => ({ "content-encoding": "gzip", "content-length": `${size / 2}` })]) {
    const { files, build, steps, done } = slowly(unknown);
    for (const file of Object.values(files)) {
      file.arrive();
      file.send(100);
      file.end();
    }
    await idle();
    assert.deepEqual(steps(), []);
    await build();
    await done;
    assert.deepEqual(steps(), [1,2,3,4,5,6].map(count => [count, 6]));
  }
});

test("a size that is known late or never does not pull the meshes back", async () => {
  const { files, build, steps, done } = slowly((name, size) => (name === "loose.glb" ? {} : sized(name, size)));
  files["one.bin"].arrive();
  files["one.bin"].send(1000);
  files["one.bin"].end();
  await idle();
  await build();
  assert.deepEqual(steps().at(-1), [1000, 3000]);
  files["two.bin"].arrive();
  files["loose.glb"].arrive();
  files["loose.glb"].end();
  await idle();
  assert.deepEqual(steps(), []);
  files["two.bin"].send(3900);
  await idle();
  assert.deepEqual(steps(), [[4510, 6000]]);
  files["two.bin"].send(100);
  files["two.bin"].end();
  await idle();
  await build();
  await done;
  assert.deepEqual(steps().at(-1), [6000, 6000]);
});

test("a file longer than its stated size does not finish the meshes early", async () => {
  const { files, build, steps, done } = slowly(() => ({ "content-length": "400" }));
  for (const file of Object.values(files)) {
    file.arrive();
    file.send(900);
    file.end();
  }
  await idle();
  assert.deepEqual(steps().at(-1), [1080, 1200]);
  await build();
  await done;
  assert.deepEqual(steps().at(-1), [1200, 1200]);
});

test("a bundle that breaks on the way goes on with its loose files", async t => {
  t.mock.method(console,"warn",() => {});
  for (const broken of [file => file.arrive(404), file => (file.arrive(), file.send(2000)), file => file.answer.reject(new TypeError("offline"))]) {
    const { files, waiting, build, steps, done } = slowly(sized);
    for (const name of ["one.bin","loose.glb"]) {
      files[name].arrive();
      files[name].send(name === "one.bin" ? 1000 : 500);
      files[name].end();
    }
    broken(files["two.bin"]);
    await idle();
    if (waiting.length < 6) files["two.bin"].cut();
    await idle();
    const before = steps().at(-1);
    assert.ok(before[0] < before[1]);
    assert.deepEqual(waiting.filter(({ bytes }) => !bytes).map(({ name }) => name), ["c","d","e"]);
    await build();
    await done;
    const after = steps();
    assert.equal(after.at(-1)[0], after.at(-1)[1]);
    assert.ok(after.length > 3);
  }
});

test("later sources are fetched in the written order, two at a time, and a broken one does not stop the rest", async t => {
  t.mock.method(console,"warn",() => {});
  const asked = [];
  const wires = new Map();
  let most = 0;
  const ask = name => new Promise((done, fail) => {
    asked.push(name);
    wires.set(name, { done, fail });
    most = Math.max(most, wires.size);
  });
  async function end(name, how = "done", value = undefined) {
    wires.get(name)[how](value);
    wires.delete(name);
    await idle();
    return asked.splice(0);
  }
  const pack = (url, models) => ({ url, models, decode: () => {
    if (url === "one.bin") throw new Error("cannot unpack");
    return new Map(models.map(name => [name, new ArrayBuffer(8)]));
  } });
  const signals = {};
  const { later } = meshDelivery(base, splitFirst(["a","b","c","d","e","f"], []), [pack("two.bin", ["d"]), pack("one.bin", ["a","c"]), pack("six.bin", ["f"])]);
  const settled = [];
  const done = loadMeshSources(later, (id, name, bytes) => (bytes ? undefined : ask(`${name}.glb alone`)), {
    hands: 2,
    request(href, { signal }) {
      signals[href.slice(base.length)] = signal;
      return ask(href.slice(base.length));
    },
    settled: (id, name, error) => settled.push(error ? `no ${name}` : name),
  });
  await idle();
  assert.deepEqual(asked.splice(0), ["two.bin","one.bin"]);
  assert.deepEqual(await end("one.bin", "done", new Response()), ["a.glb alone"]);
  assert.deepEqual(Object.values(signals).map(({ aborted }) => aborted), [false,true], "the rest of a bundle that cannot be unpacked is not read");
  assert.deepEqual(await end("a.glb alone"), ["c.glb alone"]);
  assert.deepEqual(await end("c.glb alone", "fail", new Error("bad file")), ["six.bin"]);
  assert.deepEqual(await end("two.bin", "done", new Response()), ["b.glb"]);
  assert.deepEqual(await end("b.glb", "done", new Response()), ["e.glb"]);
  assert.deepEqual(await end("six.bin", "done", new Response()), []);
  assert.deepEqual(await end("e.glb", "done", new Response(null, { status: 404 })), []);
  await done;
  assert.deepEqual(settled, ["a","no c","d","b","f","no e"]);
  assert.equal(most, 2);
});

test("nothing is counted without a listener", async () => {
  let copies = 0;
  const { now } = meshDelivery(base, phases, [source]);
  await loadMeshSources(now, () => {}, { request: () => Object.assign(new Response(""), { clone: () => (copies += 1) }) });
  assert.equal(copies, 0);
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
