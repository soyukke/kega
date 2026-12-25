// 同じ場を 2 つ目のカメラで描いた絵 (kizu の add_view)。番号・決まり・画角の直し方は engine/kizu/engine/views.kizu と同じ。
// 描いた絵は overlay の image (番号 VIEW_IMAGE_BASE + 枠) で、そのフレームのうちに描く。頼まれなかった枠は描かない。

import { photoCrop } from "./photo.js";

export const FEATURE_VIEW = 16384;
export const MAX_VIEWS = 4;
export const VIEW_IMAGE_BASE = 2000000;

export function viewSlotOf(id) {
  const slot = id - VIEW_IMAGE_BASE;
  return slot >= 0 && slot < MAX_VIEWS ? slot : -1;
}

// 舞台の形で描いて真ん中から width:height に切り抜いた時に、切り抜いた絵の縦の画角が fov (1/1000 rad) になる画角 (1/1000 rad)。
export function viewLens(stageWidth, stageHeight, width, height, fov) {
  let half = fov / 2000;
  if (!(half > 0)) half = 0.5;
  const crop = photoCrop(stageWidth, stageHeight, width, height);
  const grow = Math.max(stageHeight, 1) / Math.max(crop[3], 0.000001);
  return Math.floor(Math.atan(Math.tan(half) * grow) * 2000 + 0.5);
}

// makeCanvas(width, height) は絵を入れる canvas を作る。forget(canvas) は描き直した canvas の色を掛けた写しを捨てる (overlay.js の untint)。
export function createViews({ makeCanvas, forget = () => {}, enabled = true } = {}) {
  const pictures = new Array(MAX_VIEWS).fill(null);
  const canvases = new Array(MAX_VIEWS).fill(null);
  return {
    featureBit: () => (enabled ? FEATURE_VIEW : 0),
    // list は { slot, eye, target, fov, width, height } (数は kizu と同じ 1/1000)。aim(camera) が 3D のカメラを向け、
    // render() が source (3D の canvas) に描く。描いた後、呼んだ側が元のカメラに戻して描き直す。
    take(list, { aim, render, source }) {
      pictures.fill(null);
      if (!enabled || !source || !(source.width > 0 && source.height > 0)) return;
      for (const ask of list) {
        if (!(ask.width > 0 && ask.height > 0)) continue;
        const lens = viewLens(source.width, source.height, ask.width, ask.height, ask.fov);
        aim({ eye: ask.eye, target: ask.target, fov: lens / 1000 });
        render();
        if (!(source.width > 0 && source.height > 0)) continue;
        let canvas = canvases[ask.slot];
        if (!canvas || canvas.width !== ask.width || canvas.height !== ask.height) {
          canvas = makeCanvas(ask.width, ask.height);
          canvases[ask.slot] = canvas;
        }
        const g = canvas.getContext("2d");
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = "high";
        const [x, y, w, h] = photoCrop(source.width, source.height, ask.width, ask.height);
        if (!(w > 0 && h > 0)) continue;
        g.drawImage(source, x, y, w, h, 0, 0, ask.width, ask.height);
        forget(canvas);
        pictures[ask.slot] = canvas;
      }
    },
    // overlay の image の番号から、このフレームに描いた絵 (無ければ null)。
    picture(id) {
      const slot = viewSlotOf(id);
      return slot >= 0 ? pictures[slot] : null;
    },
  };
}
