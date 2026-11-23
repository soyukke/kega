// 加算 (set_blend の blend_add) の絵を、同じ絵の加算なし (base) と比べる。lit と base は (x, y) → [r, g, b] (640x360 の最後の絵)。
// 加算の部品は下に見える色 (先に描いた 2D と 3D の画面) に「色 × alpha」を足し、後に描いた普通の部品はその光も覆う。

export function checkBlend(base, lit, label) {
  const fail = (what) => { throw new Error(`${label}: ${what}`); };
  const near = (got, want, tol, what) => { if (Math.abs(got - want) > tol) fail(`${what}: ${got} (want ${want})`); };
  const at = (u, v) => [Math.round(u * 0.36), Math.round(v * 0.36)];
  const diff = (u, v) => { const [x, y] = at(u, v); const a = base(x, y), b = lit(x, y); return [b[0] - a[0], b[1] - a[1], b[2] - a[2], a, b]; };
  let d = diff(400, 300);
  near(d[3][0], 0x20, 3, "under the normal rect"); near(d[0], 128, 4, "red added over 2D"); near(d[1], 0, 2, "green kept over 2D"); near(d[2], 0, 2, "blue kept over 2D");
  d = diff(490, 300);
  near(d[0], 0, 1, "outside the added rect"); near(d[1], 0, 1, "outside the added rect");
  d = diff(900, 300);
  near(d[4][1], 255, 2, "green added over 3D"); near(d[0], 0, 2, "red kept over 3D"); near(d[2], 0, 2, "blue kept over 3D");
  d = diff(1370, 300);
  near(d[0], Math.min(64, 255 - d[3][0]), 3, "red added over 3D"); near(d[1], 0, 2, "green kept beside"); near(d[2], 0, 2, "blue kept beside");
  d = diff(1300, 300);
  near(d[0], 32, 4, "light under a later half-alpha rect"); near(d[1], 0, 2, "later rect green"); near(d[2], 0, 2, "later rect blue");
  let full = false, stray = 0;
  for (let v = 650; v <= 850; v += 2) for (let u = 330; u <= 470; u += 2) {
    const e = diff(u, v);
    if (e[4][1] >= Math.min(255, e[3][1] + 200) - 3) full = true;
    stray = Math.max(stray, Math.abs(e[0]), Math.abs(e[2]));
  }
  if (!full || stray > 3) fail(`added text: full green ${full}, red/blue ${stray}`);
  d = diff(980, 750);
  near(d[2], Math.min(128, 255 - d[3][2]), 6, "added ring"); near(d[0], 0, 2, "ring red"); near(d[1], 0, 2, "ring green");
  d = diff(1300, 750);
  near(d[4][1], 255, 2, "normal rect after set_blend(normal)"); near(d[4][0], 0, 2, "normal rect red"); near(d[4][2], 0, 2, "normal rect blue");
  return `${label}: added light matches over 2D, over 3D, under a later rect, text and ring`;
}
