export function checkPixels(pixel) {
  function expect(ok, label) { if (!ok) throw new Error(label); }
  for (let i = 0; i < 4000; i++) {
    const [r, g, b, a] = pixel(10 + (i % 100) * 10, 10 + Math.floor(i / 100) * 5);
    expect(g > 245 && r < 10 && b < 10 && a > 245, "rectangle " + i);
  }
  for (const [y, sign] of [[300, 1], [400, -1]]) {
    expect(pixel(150, y + sign * 15)[3] > 245 && pixel(150, y - sign * 15)[3] === 0, "image clip " + y);
    let upper = 0, lower = 0;
    for (let dy = -38; dy < 38; dy++) {
      for (let dx = -35; dx < 35; dx++) {
        const alpha = pixel(300 + dx, y + dy)[3];
        const ref = pixel(500 + dx, y + dy)[3];
        if (dy >= 0) lower += ref;
        else upper += ref;
        expect(Math.abs(alpha - (((dy >= 0) === (sign > 0)) ? ref : 0)) <= 4, "text clip " + [y, dx, dy, alpha, ref]);
      }
    }
    expect(upper > 2000 && lower > 2000, "visible text above and below " + y);
  }
  for (let k = 0; k < 12; k++) {
    const col = k % 4, row = Math.floor(k / 4);
    const x = 100 + 100 * col, y = 600 + 100 * row;
    const [r,g,b,a] = pixel(x + 6, y);
    expect(Math.abs(a - 128) <= 3 && Math.abs(r - (40 + 45 * col)) <= 6 && Math.abs(g - (30 + 70 * row)) <= 6 && Math.abs(b - 80) <= 6, "shard " + [k,r,g,b,a]);
    expect(pixel(x + 40, y + 35)[3] === 0, "outside shard " + k);
  }
}
if (typeof process !== "undefined" && process.argv[2]) {
  const { readFileSync } = await import("node:fs");
  const data = readFileSync(process.argv[2]);
  checkPixels((x,y) => {
    const at = (y * 1280 + x) * 4, a = data[at+3];
    const channel = (n) => a ? Math.min(255, Math.round(data[at+n] * 255 / a)) : 0;
    return [channel(2), channel(1), channel(0), a];
  });
  console.log("4000 rectangles, clipped text and images, 12 textured polygons passed");
}
