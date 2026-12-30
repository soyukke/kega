export function checkPixels(pixel) {
  function expect(ok, label) { if (!ok) throw new Error(label); }
  for (let i = 0; i < 4000; i++) {
    const [r, g, b, a] = pixel(10 + (i % 100) * 10, 10 + Math.floor(i / 100) * 5);
    expect(g > 245 && r < 10 && b < 10 && a > 245, "rectangle " + i);
  }
  expect(pixel(1120, 160)[1] > 245, "rectangle beyond page 3");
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
  function expectColor(x, y, er, eg, eb, ea, label, tol = 6) {
    const [r, g, b, a] = pixel(x, y);
    expect(Math.abs(r - er) <= tol && Math.abs(g - eg) <= tol && Math.abs(b - eb) <= tol && Math.abs(a - ea) <= tol, `${label} got [${r},${g},${b},${a}]`);
  }
  expectColor(680, 340, 0x22, 0xcc, 0x55, 255, "convex polygon inside");
  expect(pixel(680, 265)[3] === 0 && pixel(750, 340)[3] === 0, "convex polygon outside");

  expectColor(825, 340, 0x33, 0x66, 0xdd, 255, "concave polygon spine");
  expectColor(885, 298, 0x33, 0x66, 0xdd, 255, "concave polygon top arm");
  expectColor(885, 382, 0x33, 0x66, 0xdd, 255, "concave polygon bottom arm");
  expect(pixel(885, 340)[3] === 0, "concave polygon notch must stay empty");
  expectColor(860, 280, 0xff, 0xcc, 0x00, 255, "concave polygon top stroke");
  expectColor(850, 340, 0xff, 0xcc, 0x00, 255, "concave polygon inner stroke");

  expectColor(1060, 340, 0xcc, 0x44, 0xaa, 255, "64-vertex polygon center");
  for (const [dx, dy] of [[-32, -32], [32, -32], [32, 32], [-32, 32]]) {
    expectColor(1060 + dx, 340 + dy, 0xcc, 0x44, 0xaa, 255, `64-vertex inside ${dx},${dy}`);
  }
  for (const [dx, dy] of [[-48, -48], [48, -48], [48, 48], [-48, 48]]) {
    expect(pixel(1060 + dx, 340 + dy)[3] === 0, `64-vertex outside ${dx},${dy}`);
  }

  expectColor(680, 560, 0x00, 0x88, 0xff, 102, "translucent fill", 6);
  expectColor(680, 510, 0xff, 0x33, 0x22, 255, "translucent opaque top stroke");
  expectColor(680, 610, 0xff, 0x33, 0x22, 255, "translucent opaque bottom stroke");
  expect(pixel(680, 495)[3] === 0, "translucent outside");

  expect(pixel(860, 560)[3] === 0, "stroke-only interior must stay empty");
  expectColor(860, 510, 0x00, 0xdd, 0xcc, 255, "stroke-only top edge");
  expectColor(810, 560, 0x00, 0xdd, 0xcc, 255, "stroke-only closing edge");

  expect(pixel(1060, 560)[3] === 0, "dashed stroke-only interior must stay empty");
  let dashOn = 0, dashOff = 0;
  for (let x = 1000; x <= 1120; x++) {
    const [r, g, b, a] = pixel(x, 515);
    if (a > 200 && r > 240 && Math.abs(g - 0x88) <= 10 && b < 10) dashOn++;
    else if (a === 0) dashOff++;
  }
  expect(dashOn >= 30 && dashOff >= 20, `dashed stroke pattern on=${dashOn} off=${dashOff}`);

  expectColor(760, 815, 0xee, 0x44, 0x22, 255, "rotated clipped polygon lower half");
  expect(pixel(760, 745)[3] === 0, "rotated clipped polygon upper half clipped");
  expect(pixel(810, 790)[3] === 0, "rotated clipped polygon unrotated wing empty");

  function inked(x0, x1, y0, y1) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (pixel(x, y)[3] > 128) {
          left = Math.min(left, x); right = Math.max(right, x + 1);
          top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
        }
      }
    }
    return { left, right, top, bottom, w: right - left, h: bottom - top, x: (left + right) / 2, y: (top + bottom) / 2 };
  }
  const plain = inked(940, 1060, 840, 960);
  const scaled = inked(1080, 1280, 840, 960);
  expect(plain.w > 20 && plain.h > 20, `text scale reference ${JSON.stringify(plain)}`);
  expect(Math.abs(scaled.w - plain.w * 1.5) <= 3 && Math.abs(scaled.h - plain.h * 0.5) <= 3, `text scale size ${JSON.stringify([plain, scaled])}`);
  expect(Math.abs((scaled.x - 1180) - (plain.x - 1000) * 1.5) <= 2 && Math.abs((scaled.y - 900) - (plain.y - 900) * 0.5) <= 2, `text scale anchor ${JSON.stringify([plain, scaled])}`);
  const hidden = inked(1060, 1140, 930, 995);
  expect(hidden.w === -Infinity, "text scale 0 must draw nothing");
}
if (typeof process !== "undefined" && process.argv[2]) {
  const { readFileSync } = await import("node:fs");
  const data = readFileSync(process.argv[2]);
  checkPixels((x,y) => {
    const at = (y * 1280 + x) * 4, a = data[at+3];
    const channel = (n) => a ? Math.min(255, Math.round(data[at+n] * 255 / a)) : 0;
    return [channel(2), channel(1), channel(0), a];
  });
  console.log("12300 rectangles, clipped text and images, 12 textured polygons, 7 solid/stroked polygons, scaled text passed");
}
