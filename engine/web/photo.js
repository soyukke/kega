// 3D の画面を小さな絵にして取っておく (知らせ note_photo)。番号・決まり・切り抜きは engine/kizu/engine/photos.kizu と同じ。
// 撮った絵は overlay の image (番号 PHOTO_IMAGE_BASE + 枠) で描く。起動の間だけ持ち、同じ枠に撮り直すと上書きする。

export const NOTE_PHOTO = 1017;
export const EVENT_PHOTO = 31;
export const FEATURE_PHOTO = 4096;
export const MAX_PHOTOS = 8;
export const PHOTO_MAX_SIZE = 1024;
export const PHOTO_IMAGE_BASE = 1000000;
export const PHOTO_OK = 0;
export const PHOTO_FAILED = 1;

export function photoValid(slot, width, height) {
  return slot >= 0 && slot < MAX_PHOTOS && width >= 1 && height >= 1 && width <= PHOTO_MAX_SIZE && height <= PHOTO_MAX_SIZE;
}

export function photoSlotOf(id) {
  const slot = id - PHOTO_IMAGE_BASE;
  return slot >= 0 && slot < MAX_PHOTOS ? slot : -1;
}

// 舞台 (幅 stageWidth・高さ stageHeight) の真ん中から、width:height の形で切り抜く範囲 [x, y, w, h]。
export function photoCrop(stageWidth, stageHeight, width, height) {
  const want = Math.max(width, 1) / Math.max(height, 1);
  const sw = Math.max(stageWidth, 1);
  const sh = Math.max(stageHeight, 1);
  if (sw / sh > want) {
    const w = sh * want;
    return [(sw - w) / 2, 0, w, sh];
  }
  const h = sw / want;
  return [0, (sh - h) / 2, sw, h];
}

// 1 フレームの知らせから撮る物を選ぶ (kizu の photo_asks_hear と同じ)。撮れない物は failed に [枠, PHOTO_FAILED] で入れる。
// 同じ枠を 2 度頼むと、後の大きさで 1 度だけ撮る。
export function photoAsks(list, able) {
  const asks = [];
  const failed = [];
  for (const n of list) {
    if (n.kind !== NOTE_PHOTO) continue;
    if (!able || !photoValid(n.a, n.b, n.c)) {
      failed.push([n.a, PHOTO_FAILED]);
      continue;
    }
    const at = asks.findIndex((ask) => ask.slot === n.a);
    const ask = { slot: n.a, width: n.b, height: n.c };
    if (at >= 0) asks[at] = ask;
    else asks.push(ask);
  }
  return { asks, failed };
}

// makeCanvas(width, height) は絵を入れる canvas を作る (テストでは偽物を渡す)。
export function createPhotos({ makeCanvas, enabled = true } = {}) {
  const pictures = new Array(MAX_PHOTOS).fill(null);
  return {
    featureBit: () => (enabled ? FEATURE_PHOTO : 0),
    // 描き終えた 3D の canvas (source) から撮り、[枠, 結果] の列を返す。
    take(source, list) {
      const { asks, failed } = photoAsks(list, enabled && !!source && source.width > 0 && source.height > 0);
      const results = failed.slice();
      for (const ask of asks) {
        let result = PHOTO_FAILED;
        try {
          const canvas = makeCanvas(ask.width, ask.height);
          const g = canvas.getContext("2d");
          g.imageSmoothingEnabled = true;
          g.imageSmoothingQuality = "high";
          const [x, y, w, h] = photoCrop(source.width, source.height, ask.width, ask.height);
          g.drawImage(source, x, y, w, h, 0, 0, ask.width, ask.height);
          pictures[ask.slot] = canvas;
          result = PHOTO_OK;
        } catch (error) {
          console.error("photo", error);
        }
        results.push([ask.slot, result]);
      }
      return results;
    },
    // overlay の image の番号から撮った絵 (無ければ null)。
    picture(id) {
      const slot = photoSlotOf(id);
      return slot >= 0 ? pictures[slot] : null;
    },
  };
}
