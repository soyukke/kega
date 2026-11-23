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
