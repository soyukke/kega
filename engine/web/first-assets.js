// 模型と音を「始める前に読む物」と「最初のコマの後に裏で読む物」に分ける (start の config.first)。ゲームに依存しない。
import { readFile } from "./boot.js";

const ARRIVED = 0.9;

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
    const source = { href, decode, count: models.length, entries: [] };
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
    const href = new URL(`${name}.glb`, dir).href;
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

export async function loadMeshSources(sources, load, { hands = Infinity, settled, tell, request = fetch } = {}) {
  const meters = sourceMeters(sources, tell);
  const turn = turns(hands);
  await Promise.all(sources.map(({ href, decode, count, entries }, k) => turn(async () => {
    const { heard, built } = meters[k];
    const stop = new AbortController();
    const file = readFile(href, heard, (url) => request(url, { signal: stop.signal }));
    const single = turns(Number.isFinite(hands) ? 1 : Infinity);
    let files;
    let alone;
    if (decode) {
      try {
        const unpacked = await decode(await file);
        if (unpacked.size !== count || entries.some(([, name]) => !(unpacked.get(name) instanceof ArrayBuffer))) {
          throw new Error("Incomplete mesh bundle");
        }
        files = unpacked;
      } catch (error) {
        console.warn(`Using individual GLB files for ${href}`, error);
        stop.abort();
      }
    } else {
      alone = file.then((response) => response.arrayBuffer());
    }
    async function build(id, name) {
      if (files) {
        try {
          return await load(id, name, files.get(name));
        } catch (error) {
          console.warn(`Retrying individual GLB for ${name}`, error);
        }
      }
      return single(async () => load(id, name, await alone));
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
