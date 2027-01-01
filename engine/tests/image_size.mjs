import test from "node:test";
import assert from "node:assert/strict";
import { fixedImageSize, imageSize } from "../web/host.js";

const shapeOf = (width, height) => Math.round((width / height) * 1000);

test("a tall screen fills a tall frame", () => {
  assert.deepEqual(imageSize(shapeOf(390, 844)), [554, 1200]);
  assert.deepEqual(imageSize(shapeOf(1080, 1920)), [675, 1199]);
  assert.deepEqual(imageSize(shapeOf(768, 1024)), [675, 900]);
  assert.deepEqual(imageSize(shapeOf(100, 1000)), [120, 1200]);
});

test("a wide or square screen keeps the 1200 x 675 frame", () => {
  const before = (aspect) => (aspect >= 1778 ? [1200, Math.round((1200 * 1000) / aspect)] : [Math.round((675 * aspect) / 1000), 675]);
  for (let aspect = 1000; aspect <= 4000; aspect += 1) assert.deepEqual(imageSize(aspect), before(aspect), `aspect ${aspect}`);
  assert.deepEqual(imageSize(shapeOf(1280, 720)), [1200, 675]);
});

test("the image never leaves its frame and keeps the shape of the screen", () => {
  for (let aspect = 100; aspect <= 4000; aspect += 1) {
    const [width, height] = imageSize(aspect);
    const [wide, tall] = aspect < 1000 ? [675, 1200] : [1200, 675];
    assert.ok(width <= wide && height <= tall && (width === wide || height === tall), `aspect ${aspect}: ${width}x${height}`);
    assert.ok(Math.abs(width - (height * aspect) / 1000) <= 0.5 + aspect / 2000, `aspect ${aspect}: ${width}x${height}`);
  }
});

test("the size a game asks for is two whole numbers from 1 to 4096, or nothing", () => {
  for (const none of [undefined, null]) assert.equal(fixedImageSize(none), null);
  for (const [width, height] of [[1200, 675], [675, 1200], [1, 4096]]) assert.deepEqual(fixedImageSize({ width, height }), [width, height]);
  const wrong = [1200, [1200, 675], {}, { width: 1200 }, { width: "1200", height: 675 }, { width: 0, height: 675 }, { width: 1200.5, height: 675 }, { width: 1200, height: 4097 }, { width: Number.NaN, height: 675 }];
  for (const image of wrong) assert.throws(() => fixedImageSize(image), /start の image は/, JSON.stringify(image));
});
