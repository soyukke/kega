import { test } from "node:test";
import assert from "node:assert/strict";
import { bootProgress } from "../web/boot.js";
import { splitFirst, meshDelivery, loadMeshSources, createReader, meshResourceTracker } from "../web/first-assets.js";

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
    if (name === "middle" && id === 4 && bytes.byteLength) throw new Error("bad copy");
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
  const spoiled = new Set();
  const pack = (url, models) => ({ url, models, decode: async response => {
    await response.arrayBuffer();
    if (spoiled.has(url)) throw new Error("cannot unpack");
    return new Map(models.map(name => [name, new ArrayBuffer(8)]));
  } });
  const packs = [pack("one.bin", ["a","b"]), pack("two.bin", ["c","d","e"])];
  const { now } = meshDelivery(base, splitFirst(["a","b","c","d","e","loose"]), packs);
  const files = Object.fromEntries(Object.entries({ ...sizes, "c.glb": 9, "d.glb": 9, "e.glb": 9 }).map(([name, size]) => {
    let line;
    const body = new ReadableStream({ start: controller => { line = controller; } });
    const answer = Promise.withResolvers();
    return [name, {
      answer, arrive: (status = 200) => answer.resolve(new Response(body, { status, headers: headersOf(name, size) })),
      send: bytes => line.enqueue(new Uint8Array(bytes)), end: () => line.close(), spoil: () => spoiled.add(name),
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

test("a bundle that is not there or cannot be unpacked goes on with its loose files", async t => {
  t.mock.method(console,"warn",() => {});
  for (const status of [404, 200]) {
    const { files, waiting, build, steps, done } = slowly(sized);
    for (const name of ["one.bin","loose.glb"]) {
      files[name].arrive();
      files[name].send(name === "one.bin" ? 1000 : 500);
      files[name].end();
    }
    files["two.bin"].spoil();
    files["two.bin"].arrive(status);
    files["two.bin"].send(2000);
    await idle();
    files["two.bin"].end();
    await idle();
    for (const name of ["c.glb","d.glb","e.glb"]) {
      assert.deepEqual(waiting.map(({ name }) => `${name}.glb`).includes(name), false);
      files[name].arrive();
      files[name].end();
    }
    await idle();
    const before = steps().at(-1);
    assert.ok(before[0] < before[1]);
    assert.deepEqual(waiting.map(({ name }) => name).sort(), ["a","b","c","d","e","loose"]);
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
  const signals = {};
  const request = (href, { signal }) => new Promise(done => {
    const name = href.slice(base.length);
    asked.push(name);
    wires.set(name, done);
    signals[name] = signal;
    most = Math.max(most, wires.size);
  });
  async function end(name, response = new Response()) {
    wires.get(name)(response);
    wires.delete(name);
    await idle();
    return asked.splice(0);
  }
  const pack = (url, models) => ({ url, models, decode: () => {
    if (url === "one.bin") throw new Error("cannot unpack");
    return new Map(models.map(name => [name, new ArrayBuffer(8)]));
  } });
  const { later } = meshDelivery(base, splitFirst(["a","b","c","d","e","f"], []), [pack("two.bin", ["d"]), pack("one.bin", ["a","c"]), pack("six.bin", ["f"])]);
  const settled = [];
  const done = loadMeshSources(later, (id, name) => {
    if (name === "c") throw new Error("bad file");
  }, { hands: 2, request, settled: (id, name, error) => settled.push(error ? `no ${name}` : name) });
  await idle();
  assert.deepEqual(asked.splice(0), ["two.bin","one.bin"]);
  assert.deepEqual(await end("one.bin"), ["a.glb"]);
  assert.deepEqual(Object.values(signals).map(({ aborted }) => aborted), [false,true,false], "the rest of a bundle that cannot be unpacked is not read");
  assert.deepEqual(await end("a.glb"), ["c.glb"]);
  assert.deepEqual(await end("c.glb"), ["six.bin"]);
  assert.deepEqual(await end("two.bin"), ["b.glb"]);
  assert.deepEqual(await end("b.glb"), ["e.glb"]);
  assert.deepEqual(await end("six.bin"), []);
  assert.deepEqual(await end("e.glb", new Response(null, { status: 404 })), []);
  await done;
  assert.deepEqual(settled, ["a","no c","d","b","f","no e"]);
  assert.equal(most, 2);
});

const offline = () => Promise.reject(new TypeError("offline"));
const silent = () => new Promise(() => {});
const whole = size => () => new Response(new Uint8Array(size), { headers: { "content-length": `${size}` } });
const nothing = status => () => new Response(null, { status });
const slow = (size, chunk, every, stops = Infinity, error = null) => () => {
  let sent = 0;
  return new Response(new ReadableStream({ async pull(line) {
    if (sent >= stops && error) return line.error(error);
    if (sent >= stops) return silent();
    await new Promise(done => setTimeout(done, every));
    line.enqueue(new Uint8Array(Math.min(chunk, size - sent)));
    sent += chunk;
    if (sent >= size) line.close();
  } }, { highWaterMark: 0 }), { headers: { "content-length": `${size}` } });
};

function world(t, answers, { bundles = [], names = Object.keys(answers).map(name => name.replace(".glb", "")), first = [], tell, page } = {}) {
  let now = 0;
  const warned = t.mock.method(console,"warn",() => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance,"now",() => now);
  const asked = [];
  const signals = [];
  const request = (href, { signal }) => {
    const name = href.slice(base.length);
    asked.push([name, now / 1000]);
    signals.push(signal);
    return answers[name].length > 1 ? answers[name].shift()() : answers[name][0]();
  };
  const sizes = {};
  const settled = [];
  const { now: early, later } = meshDelivery(base, splitFirst(names, first), bundles);
  const load = (id, name, bytes) => { sizes[name] = bytes.byteLength; };
  const reader = createReader(page);
  const both = first.length > 0 ? loadMeshSources(early, load, { request, reader, tell }) : null;
  const done = both ?? loadMeshSources(later, load, { hands: 2, request, reader, settled: (id, name, error) => settled.push([error ? `no ${name}` : name, now / 1000]) });
  async function pass(seconds) {
    for (let left = seconds * 20; ; left -= 1) {
      for (let k = 0; k < 4; k += 1) await new Promise(done => setImmediate(done));
      if (left <= 0) return;
      now += 50;
      t.mock.timers.tick(50);
    }
  }
  return { asked, signals, sizes, settled, done, pass, warned };
}

test("a cut connection is read again after 1, 2, 4 and 8 seconds, and nothing is told until it is read", async t => {
  const { asked, sizes, settled, done, pass } = world(t, { "a.glb": [offline, offline, offline, offline, offline, offline, whole(9)] });
  await pass(30);
  assert.deepEqual(asked, [0,1,3,7,15,23].map(at => ["a.glb", at]));
  assert.deepEqual(settled, []);
  await pass(1);
  await done;
  assert.deepEqual(settled, [["a", 31]]);
  assert.deepEqual(sizes, { a: 9 });
});

test("a file or a bundle that is cut half way is read again from its start", async t => {
  const pack = { url: "set.bin", models: ["b","c"], decode: async response => {
    const bytes = await response.arrayBuffer().catch(error => { throw new Error("my own words", { cause: error }); });
    return new Map([["b", bytes], ["c", bytes.slice(0, 2)]]);
  } };
  const cut = slow(9, 3, 100, 6, new TypeError("cut"));
  const { asked, sizes, settled, pass, done } = world(t, { "a.glb": [cut, whole(9)], "set.bin": [cut, cut, whole(9)], "b.glb": [offline] }, { names: ["a","b","c"], bundles: [pack] });
  await pass(5);
  await done;
  assert.deepEqual(asked.map(([name]) => name).sort(), ["a.glb","a.glb","b.glb","set.bin","set.bin","set.bin"]);
  assert.deepEqual(sizes, { a: 9, b: 9, c: 2 });
  assert.deepEqual(settled.map(([name]) => name).sort(), ["a","b","c"]);
});

test("20 seconds without a byte is a cut, unless another file is still arriving", async t => {
  const { asked, signals, settled, pass } = world(t, { "a.glb": [silent, slow(30, 10, 100, 10), whole(1)], "b.glb": [slow(90, 10, 1000), whole(1)], "c.glb": [whole(1)] });
  await pass(28);
  assert.deepEqual(asked, [["a.glb",0],["b.glb",0],["c.glb",9]]);
  await pass(2);
  assert.deepEqual(asked.slice(3), [["a.glb",30]], "20 seconds after the last byte of another file, and one more");
  assert.deepEqual(signals.map(({ aborted }) => aborted), [true,false,false,false]);
  await pass(23);
  assert.deepEqual(asked.slice(4), [["a.glb",52.1]], "a file that stops half way is silent too");
  assert.deepEqual(settled.map(([name]) => name), ["b","c","a"]);
});

test("a file that is not there is missing at once, and a busy server is asked again", async t => {
  const answers = { "a.glb": [nothing(404)], "b.glb": [nothing(403)], "c.glb": [nothing(503), nothing(429), whole(3)] };
  const { asked, settled, pass, done } = world(t, answers);
  await pass(4);
  await done;
  assert.deepEqual(settled, [["no a",0],["no b",0],["c",3]].map(([name, at]) => [name, at]));
  assert.deepEqual(asked, [["a.glb",0],["b.glb",0],["c.glb",0],["c.glb",1],["c.glb",3]]);
});

test("the reading gives up a minute after the first cut, and a bundle tries its loose files once more", async t => {
  const pack = { url: "set.bin", models: ["b","c"], decode: () => { throw new Error("never"); } };
  const { asked, settled, pass, done } = world(t, { "a.glb": [offline], "set.bin": [offline], "b.glb": [offline], "c.glb": [whole(4)] }, { names: ["a","b","c"], bundles: [pack] });
  await pass(59);
  assert.deepEqual(settled, []);
  await pass(2);
  await done;
  assert.deepEqual(settled.sort(), [["c",60],["no a",60],["no b",60]]);
  const times = name => asked.filter(([each]) => each === name).map(([, at]) => at);
  assert.deepEqual(times("a.glb"), [0,1,3,7,15,23,31,39,47,55,60]);
  assert.deepEqual([times("set.bin"), times("b.glb"), times("c.glb")], [times("a.glb"), times("a.glb").slice(1), [60]]);
});

test("a bundle that is refused while its files arrive is left at the second try", async t => {
  const pack = { url: "set.bin", models: ["b","c"], decode: () => { throw new Error("never"); } };
  const { asked, settled, pass, done } = world(t, { "set.bin": [offline], "b.glb": [whole(3)], "c.glb": [offline, whole(4)] }, { names: ["b","c"], bundles: [pack] });
  await pass(3);
  await done;
  assert.deepEqual(asked, [["set.bin",0],["set.bin",1],["b.glb",1],["c.glb",1],["c.glb",2]]);
  assert.deepEqual(settled, [["b",1],["c",2]]);
});

test("the network or the page coming back reads again at once and starts the minute over", async t => {
  const page = Object.assign(new EventTarget(), { document: Object.assign(new EventTarget(), { hidden: true }) });
  const { asked, settled, pass } = world(t, { "a.glb": [offline] }, { page });
  await pass(50);
  page.document.dispatchEvent(new Event("visibilitychange"));
  await pass(0.5);
  assert.equal(asked.at(-1)[1], 47, "a page that is hidden does not ask");
  page.document.hidden = false;
  page.document.dispatchEvent(new Event("visibilitychange"));
  await pass(0.5);
  assert.deepEqual(asked.splice(0).at(-1), ["a.glb",50.5]);
  await pass(1);
  page.dispatchEvent(new Event("online"));
  await pass(58);
  assert.deepEqual(settled, []);
  assert.deepEqual(asked.slice(0, 4).map(([, at]) => at), [51.5,52,53,55]);
  await pass(3);
  assert.deepEqual(settled, [["no a",112]]);
});

test("a model that is read before the start is read again too, and the progress does not go back", async t => {
  const steps = [];
  const progress = bootProgress(({ ratio }) => steps.push(ratio), ["meshes"]);
  const { asked, sizes, pass, done } = world(t, { "a.glb": [slow(10, 5, 100, 5, new TypeError("cut")), slow(10, 5, 100)] }, { first: ["a"], tell: (...read) => progress.step("meshes", ...read) });
  await pass(2);
  await done;
  assert.deepEqual([asked.length, sizes], [2, { a: 10 }]);
  assert.deepEqual(steps, [0,0.5,0.9,1]);
  t.mock.reset();
  t.mock.timers.reset();
  const lost = world(t, { "a.glb": [offline] }, { first: ["a"] });
  const failed = assert.rejects(lost.done, /通信が切れて読めない: https:\/\/example\.test\/shapes\/a\.glb/);
  await lost.pass(61);
  await failed;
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
