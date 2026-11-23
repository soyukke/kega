// 2 つ目のカメラ (add_view) の絵を確かめる。shot(name) は (x, y) → [r, g, b] (640x360。名前は main.kizu の name_of)。
// base: 2 つ目のカメラなし。unused: 足すが描かない (base と同じ絵)。shown・moved: 右上に傾けて角を切った枠で描き、前の緑の四角を覆い、
// 後の黄色の四角に覆われる (moved は同じ枠でカメラを赤い箱に向けた次のコマ)。same・wide: 主のカメラと同じ所から見た正方形と横長の絵を、
// 舞台の同じ所に重ねると主の絵とほぼ同じになる (画角の決まり)。

export function checkViews(shot, label, exact = true) {
  const W = 640, H = 360;
  const fail = (what) => { throw new Error(`${label}: ${what}`); };
  const base = shot("base");
  const unused = shot("unused");
  const differ = (a, b, x0, y0, x1, y1) => {
    let sum = 0, far = 0, count = 0, most = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = a(x, y), q = b(x, y);
      const d = Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));
      sum += d; count += 1; most = Math.max(most, d);
      if (d > 24) far += 1;
    }
    return { mean: sum / count, far: far / count, most };
  };
  const whole = differ(base, unused, 0, 0, W, H);
  if (whole.most > (exact ? 0 : 2)) fail(`unused view changed the main picture (most ${whole.most})`);
  const is = (p, want, what) => { if (!want(p)) fail(`${what}: ${p}`); };
  const blue = (p) => p[2] > 150 && p[0] < 120;
  const red = (p) => p[0] > 150 && p[2] < 100;
  const green = (p) => p[1] > 230 && p[0] < 30 && p[2] < 30;
  const yellow = (p) => p[0] > 230 && p[1] > 230 && p[2] < 30;
  for (const [name, inside] of [["shown", blue], ["moved", red]]) {
    const it = shot(name);
    is(it(504, 101), inside, `${name}: view center`);
    is(it(480, 70), (p) => !green(p), `${name}: view covers the earlier rect`);
    is(it(424, 37), green, `${name}: cut corner shows the earlier rect`);
    is(it(576, 151), yellow, `${name}: later rect covers the view`);
    const left = differ(base, it, 0, 0, 380, H);
    if (left.most > (exact ? 0 : 2)) fail(`${name}: main picture changed beside the view (most ${left.most})`);
  }
  const same = differ(base, shot("same"), 140, 0, 500, H);
  if (same.mean > 3 || same.far > 0.02) fail(`same camera square: mean ${same.mean.toFixed(2)}, far ${same.far.toFixed(4)}`);
  const wide = differ(base, shot("wide"), 0, 100, W, 260);
  if (wide.mean > 3 || wide.far > 0.02) fail(`same camera strip: mean ${wide.mean.toFixed(2)}, far ${wide.far.toFixed(4)}`);
  return `${label}: unused view keeps the picture, view drawn in order (tilted, cut corner), same camera matches (square ${same.mean.toFixed(2)}, strip ${wide.mean.toFixed(2)})`;
}
