// 模型と音を「始める前に読む物」と「最初のコマの後に裏で読む物」に分ける (start の config.first)。ゲームに依存しない。

const ARRIVED = 0.9;
const WAITS = [1000, 2000, 4000, 8000];
const KEEP = 60000;
const QUIET = 20000;
const isBusy = (status) => status >= 500 || [408, 425, 429].includes(status);

export class Cut extends Error {}

// WHY: 待てば直る失敗 (切断・沈黙・混雑) だけを読み直す。無い物と、use が読めない中身は、待っても変わらないのですぐ投げる。
export function createReader(page = globalThis) {
  const resting = new Set();
  let heardAt = -Infinity;
  const wake = () => {
    for (const go of resting) go(true);
  };
  page.addEventListener?.("online", wake);
  page.document?.addEventListener("visibilitychange", () => {
    if (!page.document.hidden) wake();
  });

  const rest = (ms) => new Promise((done) => {
    const go = (woken) => {
      clearTimeout(timer);
      resting.delete(go);
      done(woken);
    };
    const timer = setTimeout(go, ms, false);
    resting.add(go);
  });

  async function attempt(href, use, heard, request) {
    const stop = new AbortController();
    let cut = null;
    const lose = (reason) => {
      cut ??= new Cut(`通信が切れて読めない: ${href}`, { cause: reason });
      return cut;
    };
    const arrival = (coming) => new Promise((done, fail) => {
      const since = performance.now();
      let timer;
      function listen() {
        const left = Math.max(since, heardAt) + QUIET - performance.now();
        if (left > 0) timer = setTimeout(listen, left);
        else fail(lose(new Error(`${QUIET / 1000} 秒の間、何も届かない`)));
      }
      listen();
      coming.then((came) => {
        heardAt = performance.now();
        done(came);
      }, (error) => fail(lose(error))).finally(() => clearTimeout(timer));
    });
    try {
      const response = await arrival(Promise.resolve(request(href, { signal: stop.signal })));
      if (isBusy(response.status)) throw lose(new Error(`HTTP ${response.status}`));
      if (!response.ok) throw new Error(`素材が無い (読めない): ${href}`);
      return await use(heed(response, arrival, heard));
    } catch (error) {
      stop.abort();
      throw cut ?? error;
    }
  }

  // WHY: href だけを断る回線では、待っても変わらない。refused は 2 度目も読めない時にそれを確かめ、true なら待たずに投げる。
  async function read(href, use, { heard, keep = KEEP, request = fetch, refused } = {}) {
    let since = 0;
    const left = () => since + keep - performance.now();
    for (let tries = 0; ; tries += 1) {
      try {
        return await attempt(href, use, heard, request);
      } catch (error) {
        if (tries === 0) since = performance.now();
        if (!(error instanceof Cut) || left() <= 0 || (tries > 0 && await refused?.())) throw error;
        console.warn(`読み直す: ${href}`, error.cause);
        if (await rest(Math.min(WAITS[Math.min(tries, WAITS.length - 1)], Math.max(left(), 0)))) tries = -1;
      }
    }
  }
  return { read };
}

// WHY: 本文の途中の切断は use の中で起き、投げ直されると中身の壊れと見分けられないので、届く所で見張る。
function heed(response, arrival, heard) {
  if (!response.body) return response;
  const length = response.headers.has("content-encoding") ? 0 : Number(response.headers.get("content-length")) || 0;
  const source = response.body.getReader();
  let loaded = 0;
  heard?.(loaded, length);
  const body = new ReadableStream({
    async pull(line) {
      const { done, value } = await arrival(source.read());
      if (done) return line.close();
      loaded += value.byteLength;
      heard?.(loaded, length);
      line.enqueue(value);
    },
    cancel: (reason) => source.cancel(reason),
  }, { highWaterMark: 0 });
  return Object.defineProperty(new Response(body, response), "url", { value: response.url });
}

// names: 名前の列 (null は読まない物。位置が番号)。first: 始める前に読む名前の列 (無ければ全部を始める前に読む)。
// expand: first の 1 つの名前 → 当たる名前の列 (音の曲の名前を層のファイルに広げるなど)。
// 返す: { now, later } (どちらも names と同じ長さで、そちらで読まない所は null)。first の名前がどれにも当たらなければ投げる。
export function splitFirst(names, first, expand = (name) => [name]) {
  if (!first) return { now: names.slice(), later: names.map(() => null) };
  const known = new Set(names.filter((name) => name));
  const wanted = new Set();
  const unknown = [];
  for (const name of first) {
    const hit = expand(name).filter((each) => known.has(each));
    if (hit.length === 0) unknown.push(name);
    for (const each of hit) wanted.add(each);
  }
  if (unknown.length > 0) throw new Error(`start の first に、読む物に無い名前がある: ${unknown.join(", ")}`);
  return {
    now: names.map((name) => (name && wanted.has(name) ? name : null)),
    later: names.map((name) => (name && !wanted.has(name) ? name : null)),
  };
}

export function meshDelivery(dir, split, bundles = []) {
  const phases = [split.now, split.later];
  const loose = (name) => new URL(`${name}.glb`, dir).href;
  const where = new Map();
  const assigned = new Set();
  const urls = new Set();
  const buckets = [[], []];
  for (const [phase, row] of phases.entries()) {
    row.forEach((name, id) => {
      if (!name) return;
      if (!where.has(name)) where.set(name, { phase, entries: [] });
      where.get(name).entries.push([id, name]);
    });
  }
  for (const { url, models, decode } of bundles) {
    if (!url || !Array.isArray(models) || !models.length || typeof decode !== "function") {
      throw new Error("Invalid mesh bundle");
    }
    const href = new URL(url, dir).href;
    const phase = where.get(models[0])?.phase;
    if (urls.has(href)) throw new Error(`Repeated mesh source: ${href}`);
    urls.add(href);
    const source = { href, decode, loose, count: models.length, entries: [] };
    for (const name of models) {
      if (!where.has(name)) throw new Error(`Unknown mesh: ${name}`);
      if (where.get(name).phase !== phase) throw new Error(`meshBundles の束 "${href}" に first.meshes の模型と後から読む模型が混ざっている。同じ束の模型はすべて first.meshes に入れるか、すべて外す`);
      if (assigned.has(name)) throw new Error(`Repeated mesh: ${name}`);
      assigned.add(name);
      source.entries.push(...where.get(name).entries);
    }
    buckets[phase].push(source);
  }
  for (const [name, { phase, entries }] of where) {
    if (assigned.has(name)) continue;
    const href = loose(name);
    if (urls.has(href)) throw new Error(`Repeated mesh source: ${href}`);
    urls.add(href);
    buckets[phase].push({ href, entries });
  }
  return { now: buckets[0], later: buckets[1] };
}

function sourceMeters(sources, tell) {
  if (!tell) return sources.map(() => ({ built() {} }));
  const rows = sources.map(({ entries }) => ({ models: entries.length, built: 0, size: 0, came: 0 }));
  const sized = (key) => rows.reduce((sum, row) => sum + (row.size ? row[key] : 0), 0);
  function report() {
    const each = sized("size") / sized("models") || 1;
    let total = 0;
    let left = 0;
    for (const { models, built, size, came } of rows) {
      const whole = size || each * models;
      const arrived = size && Math.min(came / size, 1) * ARRIVED;
      total += whole;
      left += ((whole * (models - built)) / models) * (1 - arrived);
    }
    tell(Math.round(total - left), Math.round(total));
  }
  return rows.map((row) => ({
    heard(came, size) {
      Object.assign(row, { came, size });
      report();
    },
    built() {
      row.built += 1;
      report();
    },
  }));
}

function turns(hands) {
  const waiting = [];
  let busy = 0;
  return async (work) => {
    if (busy < hands) busy += 1;
    else await new Promise((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      if (waiting.length > 0) waiting.shift()();
      else busy -= 1;
    }
  };
}

const bytesOf = (response) => response.arrayBuffer();

export async function loadMeshSources(sources, load, { hands = Infinity, settled, tell, request = fetch, reader = createReader() } = {}) {
  const meters = sourceMeters(sources, tell);
  const turn = turns(hands);
  await Promise.all(sources.map(({ href, decode, loose, count, entries }, k) => turn(async () => {
    const { heard, built } = meters[k];
    let keep;
    async function unpack(response) {
      const files = await decode(response);
      if (files.size !== count || entries.some(([, name]) => !(files.get(name) instanceof ArrayBuffer))) {
        throw new Error("Incomplete mesh bundle");
      }
      return files;
    }
    const alone = new Map();
    function readAlone(name, time) {
      if (!alone.has(name)) alone.set(name, decode ? reader.read(loose(name), bytesOf, { keep: time, request }) : reader.read(href, bytesOf, { heard, request }));
      return alone.get(name);
    }
    // WHY: 束の URL だけを断る回線は、切断と見分けが付かない。中の GLB が 1 つ届くなら、束を待つのをやめる。
    const refused = () => readAlone(entries[0][1], 0).then(() => true, () => !alone.delete(entries[0][1]));
    const files = decode && await reader.read(href, unpack, { heard, request, refused }).catch((error) => {
      console.warn(`Using individual GLB files for ${href}`, error);
      if (error instanceof Cut && alone.size === 0) keep = 0;
    });
    const single = turns(Number.isFinite(hands) && keep !== 0 ? 1 : Infinity);
    async function build(id, name) {
      if (files) {
        try {
          return await load(id, name, files.get(name));
        } catch (error) {
          console.warn(`Retrying individual GLB for ${name}`, error);
        }
      }
      return single(async () => load(id, name, await readAlone(name, keep)));
    }
    await Promise.all(entries.map(async ([id, name]) => {
      let lost;
      try {
        await build(id, name);
        built();
      } catch (error) {
        if (!settled) throw error;
        lost = error;
      }
      settled?.(id, name, lost);
    }));
  })));
}

export function meshResourceTracker() {
  const early = new Set();
  const late = new Set();
  function watch(target) {
    return url => {
      if (/^https?:/i.test(url)) target.add(url);
      return url;
    };
  }
  return { now: watch(early), later: watch(late),
    deferred: declared => [...new Set([...declared, ...[...late].filter(href => !early.has(href))])] };
}
