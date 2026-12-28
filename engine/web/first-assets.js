// 模型と音を「始める前に読む物」と「最初のコマの後に裏で読む物」に分ける (start の config.first)。ゲームに依存しない。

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
      if (where.get(name).phase !== phase) throw new Error(`Mixed mesh loading phases: ${href}`);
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

export async function loadMeshSources(sources, load, failed, request = fetch) {
  await Promise.all(sources.map(async ({ href, decode, count, entries }) => {
    let files;
    if (decode) {
      try {
        const response = await request(href);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const unpacked = await decode(response);
        if (unpacked.size !== count || entries.some(([, name]) => !(unpacked.get(name) instanceof ArrayBuffer))) {
          throw new Error("Incomplete mesh bundle");
        }
        files = unpacked;
      } catch (error) {
        console.warn(`Using individual GLB files for ${href}`, error);
      }
    }
    await Promise.all(entries.map(async ([id, name]) => {
      if (files) {
        try {
          await load(id, name, files.get(name));
          return;
        } catch (error) {
          console.warn(`Retrying individual GLB for ${name}`, error);
        }
      }
      try {
        await load(id, name);
      } catch (error) {
        if (!failed) throw error;
        failed.push(`${name}: ${error.message}`);
      }
    }));
  }));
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
