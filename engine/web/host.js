// Web host。ゲームに依存しない: ゲームの中身 (画面の流れ・時間・カメラ・演出・音・画面の文字とボタン) は kizu の App が
// 決め、ここは毎フレーム「起きた入力と経過時間」を App に渡し、返ってきた出力 (engine/kizu/engine/frame.kizu) を
// three.js と canvas に写し、音を鳴らすだけ。App は wasm の heap に 1 つあり、フレームをまたいで状態を持つ。
//
// host にしかできないこと: 保存 (localStorage)、共有 (ゲームが渡す share)、画像の保存、URL の hash に今の回を入れて
// 開いた人に同じ回を見せること、録画 (?record) と 1 コマだけ描く確かめ (?at)。
//
// ゲームの wasm (kizu の browser target) が出す export: app_new / app_event / app_frame / app_emit / app_open / app_still /
// app_done / app_actions / app_snapshot / app_share / texts / sounds / look / font (あれば app_link / urls)。
// 書体は wasm の font が渡す GameFont の file を、ページの隣の fonts/ から読む (file が空なら既定の書体、読めなければ止める)。

import { BLEND_ADD, DEFAULT_FONT, addPanoramaArg, addWarpArg, appendRawBytes, drawOverlay, fillText, forgetPictures, untint } from "./overlay.js";
import { readMetrics, sendWidths } from "./font-widths.js";
import * as sound from "./audio.js";
import { startDebug } from "./debug.js";
import * as link from "./link.js";
import { httpInput } from "./http-input.js";
import { byteInput } from "./byte-input.js";
import { EVENT_ARCHIVE, createArchive } from "./archive.js";
import { textInput } from "./text-input.js";
import { createSave, pageStorage } from "./save.js";
import { CODES, LANGUAGE, chooseLanguage, languagesOf, parseTexts, tableOf, textReceiver } from "./text.js";
import { createHostNotes, isStageOverlayTarget, isStageSurface } from "./host-notes.js";
import { EVENT_PCM_STATE, createPcmAudio } from "./pcm-audio.js";
import { assetReader } from "./asset-buffers.js";
import { splitFirst, meshDelivery, loadMeshSources, createReader, Cut, meshResourceTracker } from "./first-assets.js";
import { readList, settle, startBoot } from "./boot.js";
import { createUrlOpener } from "./url.js";
import { createRumble } from "./rumble.js";
import { EVENT_PHOTO, NOTE_PHOTO, createPhotos } from "./photo.js";
import { createViews } from "./view.js";
import { createWebPace } from "./frame-pace.js";

const M = 1 / 1000;
const ASPECT = 1778; // 舞台は 16:9 (高さ 1000 とした幅)
// engine/kizu/engine の入力・できること・知らせ。
const EVENT = { key: 1, button: 2, pointerMove: 3, pointerDown: 4, pointerLeave: 5, load: 6, aspect: 8, feature: 10, keyUp: 11, look: 12, pointerUp: 13, wheel: 14, wheelDelta: 27, capture: 15, padDown: 16, padUp: 17, padAxis: 18, padConnect: 19, language: 20, fullscreen: 21, pointerKind: 23, saveResult: 29, now: 34, stagePixels: 36, music: 38, inputFocus: 39, touchDown: 40, touchMove: 41, touchUp: 42, meshState: 44 };
const FEATURE = { share: 1, image: 2, capture: 4, mesh: 8, model: 16, openUrl: 256 };
const MESH_STATE = { coming: 0, ready: 1, missing: 2 };
const LATER_MESH_HANDS = 2;
const LANGUAGE_LIMIT = 60000;
// WHY: iPhone は保存の前に確認の画面を出すので、押すまで画像の URL を残す。
const SAVED_IMAGE_KEPT = 60000;
const NOTE = { save: 1001, share: 1002, image: 1003, capture: 1004, language: 1005, fullscreen: 1006, openUrl: 1010 };
const RECT = 1;
const TEXT = 4;
const IMAGE_LONG = 1200;
const IMAGE_SHORT = 675;
const IMAGE_MAX = 4096;
// 録画の大きさ。?size=<幅>x<高さ> で替えられる (縦の動画など)。舞台の形はその縦横比になる。
const recordSize = /^(\d+)x(\d+)$/.exec(new URLSearchParams(globalThis.location?.search ?? "").get("size") ?? "");
const RECORD_WIDTH = recordSize ? Number(recordSize[1]) : 1280;
const RECORD_HEIGHT = recordSize ? Number(recordSize[2]) : 720;
const shapeOf = (width, height) => Math.round((width / height) * 1000);
const RECORD_ASPECT = shapeOf(RECORD_WIDTH, RECORD_HEIGHT);
const RECORD_MICROS = 33333; // 30 fps
const DEFAULT_MAX_PIXEL_RATIO = 2;
const MIN_SCENE_RATIO = 0.5;

export function resolvePixelRatio(devicePixelRatio, maxPixelRatio = DEFAULT_MAX_PIXEL_RATIO) {
  const cap = Number.isFinite(maxPixelRatio) ? Math.min(Math.max(maxPixelRatio, 1), 4) : DEFAULT_MAX_PIXEL_RATIO;
  return devicePixelRatio > 0 ? Math.min(devicePixelRatio, cap) : 1;
}

export function resolveSceneRatio(asked, ratio) {
  return Number.isFinite(asked) ? Math.min(Math.max(asked, MIN_SCENE_RATIO), ratio) : ratio;
}

export function imageSize(aspect) {
  const [width, height] = aspect < 1000 ? [IMAGE_SHORT, IMAGE_LONG] : [IMAGE_LONG, IMAGE_SHORT];
  return aspect * height >= width * 1000 ? [width, Math.round((width * 1000) / aspect)] : [Math.round((height * aspect) / 1000), height];
}

export function fixedImageSize(image) {
  if (image == null) return null;
  const size = [image.width, image.height];
  if (size.every((side) => Number.isInteger(side) && side >= 1 && side <= IMAGE_MAX)) return size;
  throw new Error(`start の image は { width, height } に 1..${IMAGE_MAX} の整数を渡す: ${JSON.stringify(image)}`);
}

// キーの番号 (engine/kizu/engine/input.kizu の key_*)。記号は打った文字の ASCII (キー配列によらない。矢印と重なる 37..40 は除く)。
const isSymbol = (c) => c >= 33 && c <= 126 && !/[0-9A-Za-z]/.test(String.fromCharCode(c)) && !(c >= 37 && c <= 40);
export function keyCode(event) {
  const named = { Space: 32, Enter: 13, Escape: 27, Backspace: 8, Delete: 127, Tab: 9, ShiftLeft: 16, ShiftRight: 16, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  if (event.code in named) return named[event.code];
  if (event.key === "Delete") return named.Delete;
  if (typeof event.key === "string" && event.key.length === 1 && isSymbol(event.key.charCodeAt(0))) return event.key.charCodeAt(0);
  const letter = /^Key([A-Z])$/.exec(event.code);
  if (letter) return letter[1].charCodeAt(0);
  const digit = /^Digit([0-9])$/.exec(event.code);
  if (digit) return 48 + Number(digit[1]);
  return 0;
}

const isUndoKey = (event, code) => (event.ctrlKey || event.metaKey) && (code === 89 || code === 90);
const leavesPage = (event, code) => code === 8 && !event.target?.isContentEditable && !/^(INPUT|TEXTAREA)$/.test(event.target?.tagName);

function meshFade(meshes, first, limit, hidden, opaque) {
  if (first < 0 || first >= limit || limit > meshes.length || hidden < 0 || opaque <= hidden) return false;
  const bounds = [hidden * M, opaque * M];
  for (let i = first; i < limit; i++) meshes[i].nearFade = bounds;
  return true;
}

export function createTouchSlots(maxSlots = 8) {
  const byId = new Map();
  const used = new Array(maxSlots).fill(false);
  return {
    down(id) {
      const existing = byId.get(id);
      if (existing !== undefined) return existing;
      for (let i = 0; i < maxSlots; i++) {
        if (!used[i]) {
          used[i] = true;
          byId.set(id, i);
          return i;
        }
      }
      return -1;
    },
    slotOf(id) {
      const slot = byId.get(id);
      return slot === undefined ? -1 : slot;
    },
    up(id) {
      const slot = byId.get(id);
      if (slot === undefined) return -1;
      byId.delete(id);
      used[slot] = false;
      return slot;
    },
    clear() {
      const released = [];
      for (let i = 0; i < maxSlots; i++) {
        if (used[i]) {
          used[i] = false;
          released.push(i);
        }
      }
      byId.clear();
      return released;
    },
  };
}

export const pressedButton = (mouseButton, find) => (mouseButton === 0 ? find() : -1);

// 指・マウス・ペンのどれかが変わった時に知らせる。指が主の端末では、触る前 (open) に指と知らせる。
export function createPointerKind(matchMedia, send) {
  let told = -1;
  const tell = (kind) => {
    if (kind === told) return;
    told = kind;
    send(EVENT.pointerKind, kind);
  };
  return {
    open() {
      if (["(hover: none)", "(pointer: coarse)"].every((query) => matchMedia(query).matches)) tell(1);
    },
    hear: ({ pointerType }) => tell(pointerType === "touch" ? 1 : pointerType === "pen" ? 2 : 0),
    forget() {
      told = -1;
    },
  };
}

export function bindInputFocus(targetWindow, targetDocument, send) {
  let active = true;
  const change = (focused) => {
    const next = focused && !targetDocument.hidden;
    if (active === next) return;
    active = next;
    send(EVENT.inputFocus, next ? 1 : 0, 0, 0);
  };
  targetWindow.addEventListener("blur", () => change(false));
  targetWindow.addEventListener("focus", () => change(true));
  targetDocument.addEventListener("visibilitychange", () => change(targetDocument.hasFocus()));
}

export function bindKeyboard({ targetWindow, editor, takesKey = () => false, isCaptured, stage, canvas, layer, watch, unlock, send, onRelease }) {
  const held = new Map();
  const heldWithMeta = new Set();
  function releaseAll() {
    for (const code of held.values()) {
      if (code !== 0) send(EVENT.keyUp, code);
    }
    held.clear();
    heldWithMeta.clear();
    onRelease?.();
  }
  function releaseWithMeta() {
    for (const keyId of heldWithMeta) {
      if (held.has(keyId)) send(EVENT.keyUp, held.get(keyId));
      held.delete(keyId);
    }
    heldWithMeta.clear();
  }
  targetWindow.addEventListener("keydown", watch.guard("keydown", (event) => {
    if (takesKey(event, true) || editor.takesKey(event, true) || (!isCaptured() && isStageOverlayTarget(event.target, stage, canvas, layer))) return;
    const code = keyCode(event);
    if (code === 0) return;
    if (code === 32 || code === 13 || code === 9 || (code >= 37 && code <= 40) || isUndoKey(event, code) || leavesPage(event, code)) event.preventDefault();
    if (event.repeat) return;
    const keyId = event.code || String(code);
    held.set(keyId, code);
    if (event.metaKey && code !== 16) heldWithMeta.add(keyId);
    unlock();
    send(EVENT.key, code, (event.shiftKey ? 1 : 0) + (event.altKey ? 2 : 0) + (event.ctrlKey ? 4 : 0) + (event.metaKey ? 8 : 0));
  }));
  targetWindow.addEventListener("keyup", watch.guard("keyup", (event) => {
    if (event.key === "Meta") releaseWithMeta();
    const fallback = keyCode(event);
    const keyId = event.code || (fallback !== 0 ? String(fallback) : "");
    const hadHeld = keyId !== "" && held.has(keyId);
    const saved = hadHeld ? held.get(keyId) : 0;
    if (hadHeld) held.delete(keyId);
    heldWithMeta.delete(keyId);
    if (takesKey(event, false) || editor.takesKey(event, false) || (!isCaptured() && isStageOverlayTarget(event.target, stage, canvas, layer))) return;
    const code = saved !== 0 ? saved : fallback;
    if (code !== 0) send(EVENT.keyUp, code);
  }));
  targetWindow.addEventListener("blur", watch.guard("blur", releaseAll));
  targetWindow.document?.addEventListener("visibilitychange", watch.guard("visibilitychange", () => {
    if (targetWindow.document.hidden) releaseAll();
  }));
}

// config: { dist: wasm の dir の URL, audio?: 音の dir の URL (音を使わないゲームは無し), name: 保存と画像の名前,
//   share?: ({ text, url, image }) => Promise (共有の画面を開く。image() は画像の Blob を返す),
//   onNote?: (kind, a, b, c, host) => void (ゲームの知らせ (1000 より小さい番号)。?record・?at・?verify では呼ばない。host は { stage, lang, aspect, send }),
//   level?: (value, voice) => void (毎フレーム、ロジックの連続音の強さ (sound.kizu の level) を受けて合成音を変える。
//     voice は audio.js の voice() で、音を出せない間は null),
//   materials?: { 番号: 作り方 } (ゲームが足す材質。look.js の createLook),
//   meshes?: メッシュの dir の URL (ロジックの mesh_name の <名前>.glb を始める前に全部読む。scene.kizu の add_mesh で描く),
//   unusedMeshes?: 読まないメッシュの名前 (models で同じ物を自分で描くので要らない物),
//   first?: { meshes?: [名前], sounds?: [名前] } (最初の画面で要るメッシュ・音。書いた種類は、この名前だけを読んでから始め、残りは
//     最初のコマの後に裏で読む (模型は meshBundles に書いた順、次に番号の順に 2 本ずつ)。音の名前は manifest の名前か曲の名前 (層を全部)。読み終わる前の物は描かない・鳴らさない
//     (模型が描けるようになったら event_mesh_state を送る)。?record・?at・?verify は全部を読んでから始める。書かない種類は今まで通り始める前に全部読む),
//   models?: (scene) => 模型 (ゲームの模型を three.js の scene に置く物。毎フレーム begin → place / mark → finish の順に呼ぶ。灯りは scene.add に渡す物の中に入れておく
//     (後から中へ足すと、灯りを受ける全部の材質が毎コマ、プログラムを選び直す)。
//     place(id, kind, x, y, z, yaw, pitch, roll, color, bits, value)、mark(id, a, b, c, d, e)。数は scene.kizu と同じ単位),
//   assetBuffers?: (Uint8Array | null)[] (起動時に写しを保持し、wasm の engine::web_read_asset(id, offset, var dst) で読む。範囲外や null は 0 を返す),
//   meshBundles?: { url, models, decode }[] (meshes と併用。url は meshes 基準、models は模型名の列、decode(Response) は名前→GLB の ArrayBuffer の Map を返す。
//     同じ束の模型はすべて first.meshes の同じ側に揃え、重複させない。失敗時は個別の <名前>.glb を読む),
//   onProgress?: ({ ratio, phase, loaded, total }) => void (起動の進み具合。ratio は 0..1 で減らず、最初のコマを描いた時に 1),
//   maxPixelRatio?: 描く細かさ (devicePixelRatio) の上限 (1..4 に収める。既定 2。3 にすると 3 倍の画面で等倍に描くが、画素は 2 の 2.25 倍),
//   sceneRatio?: (width, height) => number (3D だけを描く細かさ。width・height は舞台の CSS の大きさ。コマごとに読み、変わった時だけ 3D の canvas と後処理の
//     大きさを替える (端末の速さに合わせて遊びの途中で上げ下げできる)。0.5 から重ねる 2D の細かさ (maxPixelRatio まで) に収め、数でなければ 2D と同じ。
//     重ねる 2D・event_stage_pixels・image・?record・?verify には効かない),
//   image?: { width, height } (共有・保存の画像の画素。画像を作る間だけ舞台をこの大きさにする。書かなければ舞台の形のまま (imageSize)),
//   scene?: false なら 3D を描かない (three.js を読まず、画面に重ねる物 (overlay) だけで描く。materials・meshes・models は渡せない) }
// 3D を描かないゲームの look (look.js の createLook と同じ形で、何もしない。録画と画像の下地は透明な canvas)。
function flatLook() {
  const canvas = document.createElement("canvas");
  const none = () => {};
  let told = false;
  const drawn = (list) => {
    if (told || !list || list.length === 0) return;
    told = true;
    console.error("start の scene: false だが、ロジックが 3D の物を出している (描かない)。3D を使うなら scene: false を外す");
  };
  return {
    renderer: { domElement: canvas },
    scene: null,
    view: { position: { set: none }, lookAt: none, updateProjectionMatrix: none, fov: 0 },
    async loadMeshes() {},
    addMesh() {},
    missMesh() {},
    updateMeshVertices() {
      return false;
    },
    setBoxes: drawn,
    setLights: drawn,
    setMeshes: drawn,
    setBursts: drawn,
    setEnv: none,
    setSky: none,
    setClouds: none,
    setFog: none,
    setSun: none,
    setPuffs: none,
    setWaters: none,
    setOptics: none,
    setShockwaves: none,
    setPasses: none,
    setFilmLens: none,
    setContacts: none,
    setShafts: none,
    setResonance: none,
    follow: none,
    prepare: none,
    show: () => true,
    setReflect: none,
    setSize(width, height) {
      canvas.width = width;
      canvas.height = height;
    },
    render: none,
  };
}

export function decodeSubmitFrame(view, ptr, words, ctx) {
  if (ptr === 0 && words === 0) return 1;
  if (!Number.isInteger(ptr) || !Number.isInteger(words) || words < 0) return 0;
  const addr = ptr >>> 0;
  if ((addr & 3) !== 0) return 0;
  let p = addr >>> 2;
  if (p + words > view.length) return 0;
  const end = p + words;
  const fail = () => {
    ctx.reset();
    return 0;
  };
  while (p < end) {
    const op = view[p++];
    if (op === 1) {
      if (p + 1 > end) return fail();
      ctx.onShapesLost(view[p++]);
    } else if (op === 2) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0) return fail();
      for (let i = 0; i < n; i += 1) {
        if (p + 14 > end) return fail();
        const fl = view[p++];
        const item = {
          x: view[p++], y: view[p++], z: view[p++],
          w: view[p++], h: view[p++], d: view[p++],
          yaw: view[p++], pitch: view[p++], roll: view[p++],
          color: view[p++] >>> 0, material: view[p++], shape: view[p++], alpha: view[p++],
        };
        const extra = ((fl & 1) ? 3 : 0) + ((fl & 2) ? 1 : 0);
        if (p + extra > end) return fail();
        if (fl & 1) item.surface = { rough: view[p++], specular: view[p++], fresnel: view[p++] };
        if (fl & 2) item.add = view[p++] === 1;
        ctx.boxes.push(item);
      }
    } else if (op === 3) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 11 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        ctx.placeModel(view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++] >>> 0, view[p++], view[p++]);
      }
    } else if (op === 4) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 6 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        ctx.markModel(view[p++], view[p++], view[p++], view[p++], view[p++], view[p++]);
      }
    } else if (op === 5) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0) return fail();
      for (let i = 0; i < n; i += 1) {
        if (p + 1 > end) return fail();
        const isSpot = view[p++];
        if (isSpot) {
          if (p + 11 > end) return fail();
          ctx.lights.push({
            x: view[p++], y: view[p++], z: view[p++],
            dx: view[p++], dy: view[p++], dz: view[p++],
            color: view[p++] >>> 0, power: view[p++], range: view[p++], cone: view[p++], shadow: view[p++],
          });
        } else {
          if (p + 6 > end) return fail();
          ctx.lights.push({
            x: view[p++], y: view[p++], z: view[p++],
            color: view[p++] >>> 0, power: view[p++], range: view[p++], cone: 0,
          });
        }
      }
    } else if (op === 6) {
      if (p + 1 > end) return fail();
      ctx.onMeshesLost(view[p++]);
    } else if (op === 7) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 18 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        ctx.meshes.push({
          id: view[p++], x: view[p++], y: view[p++], z: view[p++],
          basis: [view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++]],
          scale: view[p++], color: view[p++] >>> 0, glow: view[p++], specular: view[p++], fresnel: view[p++],
        });
      }
    } else if (op === 8) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 7 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        const mesh = view[p++];
        const it = ctx.meshes[mesh];
        const aura = { color: view[p++] >>> 0, strength: view[p++], width: view[p++], mode: view[p++], blend: view[p++], time: view[p++] };
        if (it) (it.auras ??= []).push(aura);
      }
    } else if (op === 9) {
      if (p + 1 > end) return fail();
      ctx.onAurasLost(view[p++]);
    } else if (op === 10) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 3 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        const mesh = view[p++];
        const target = view[p++];
        const weight = view[p++];
        const it = ctx.meshes[mesh];
        if (it) (it.morphs ??= []).push({ target, weight });
      }
    } else if (op === 11) {
      if (p + 1 > end) return fail();
      ctx.onMorphsLost(view[p++]);
    } else if (op === 12) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0) return fail();
      for (let i = 0; i < n; i += 1) {
        if (p + 15 > end) return fail();
        const fl = view[p++];
        const b = {
          kind: view[p++], x: view[p++], y: view[p++], z: view[p++],
          dx: view[p++], dy: view[p++], dz: view[p++],
          color: view[p++] >>> 0, count: view[p++], age: view[p++], life: view[p++], speed: view[p++], size: view[p++], seed: view[p++],
        };
        const extra = ((fl & 1) ? 5 : 0) + ((fl & 2) ? 4 : 0);
        if (p + extra > end) return fail();
        if (fl & 1) b.motion = { gravity: view[p++], drag: view[p++], floor: view[p++], bounce: view[p++], flags: view[p++] };
        if (fl & 2) b.streak = { k: view[p++], minLen: view[p++], width: view[p++], glow: view[p++] };
        ctx.bursts.push(b);
      }
    } else if (op === 13) {
      if (p + 1 > end) return fail();
      ctx.onBurstsLost(view[p++]);
    } else if (op === 14) {
      if (p + 2 > end) return fail();
      const n = view[p++];
      const stride = view[p++];
      if (n < 0 || stride <= 0 || n * stride > end - p) return fail();
      for (let g = 0; g < n; g += 1) {
        const arr = new Array(stride);
        for (let k = 0; k < stride; k += 1) arr[k] = view[p++];
        ctx.puffs[g] = arr;
      }
    } else if (op === 15) {
      if (p + 2 > end) return fail();
      const n = view[p++];
      const stride = view[p++];
      if (n < 0 || stride <= 0 || n * stride > end - p) return fail();
      for (let g = 0; g < n; g += 1) {
        const arr = new Array(stride);
        for (let k = 0; k < stride; k += 1) arr[k] = view[p++];
        ctx.waters[g] = arr;
      }
      if (p + 1 > end) return fail();
      const rn = view[p++];
      if (rn < 0 || rn * 7 > end - p) return fail();
      for (let i = 0; i < rn; i += 1) {
        ctx.waterRipples[i] = { x: view[p++], z: view[p++], birth: view[p++], strength: view[p++], speed: view[p++], wavelength: view[p++], decay: view[p++] };
      }
      if (p + 1 > end) return fail();
      const on = view[p++];
      if (on < 0 || on * 4 > end - p) return fail();
      for (let i = 0; i < on; i += 1) {
        ctx.waterObstacles[i] = { x: view[p++], z: view[p++], radius: view[p++], slope: view[p++] };
      }
    } else if (op === 16) {
      if (p + 6 > end) return fail();
      ctx.setEnv({ sky: view[p++] >>> 0, ground: view[p++] >>> 0, ambient: view[p++], sunColor: view[p++] >>> 0, sunPower: view[p++], exposure: view[p++] });
    } else if (op === 17) {
      if (p + 9 > end) return fail();
      ctx.setSky({ zenith: [view[p++], view[p++], view[p++]], horizon: [view[p++], view[p++], view[p++]], fogColor: view[p++] >>> 0, fogNear: view[p++], fogFar: view[p++] });
    } else if (op === 18) {
      if (p + 7 > end) return fail();
      ctx.setClouds([view[p++], view[p++], view[p++], view[p++], view[p++], view[p++], view[p++]]);
    } else if (op === 19) {
      if (p + 1 > end) return fail();
      ctx.setFog(view[p++]);
    } else if (op === 20) {
      if (p + 1 > end) return fail();
      ctx.onShadersLost(view[p++]);
    } else if (op === 21) {
      if (p + 3 > end) return fail();
      const kind = view[p++];
      const count = view[p++];
      const stride = view[p++];
      if (count < 0 || stride <= 0 || count * stride > end - p) return fail();
      if ((kind === 7 && stride < 6) || (kind === 8 && stride < 10) || (kind === 1 && stride < 7) || (kind === 5 && stride < 5) || ((kind === 6 || kind === 16) && stride < 4)) return fail();
      for (let slot = 0; slot < count; slot += 1) {
        const base = p;
        p += stride;
        if (kind === 7) {
          const mesh = ctx.meshes[view[base]];
          if (mesh) mesh.clip = [view[base + 1] * 0.001, view[base + 2] * 0.001, view[base + 3] * 0.001, view[base + 4] * 0.001, view[base + 5] * 0.001];
        } else if (kind === 16) {
          if (!meshFade(ctx.meshes, view[base], view[base + 1], view[base + 2], view[base + 3])) return fail();
        } else if (kind === 8) {
          const mesh = ctx.meshes[view[base]];
          if (mesh) {
            const m = new Array(9);
            for (let k = 0; k < 9; k += 1) m[k] = view[base + 1 + k] * 0.001;
            (mesh.melts ??= []).push(m);
          }
        } else if (kind === 0) {
          const opt = new Array(stride);
          for (let k = 0; k < stride; k += 1) opt[k] = view[base + k];
          ctx.setOptics(opt);
        } else if (kind === 1) {
          ctx.contacts[slot] = { x: view[base], y: view[base + 1], z: view[base + 2], rx: view[base + 3], rz: view[base + 4], strength: view[base + 5], softness: view[base + 6] };
        } else if (kind === 2) {
          const arr = new Array(stride);
          for (let k = 0; k < stride; k += 1) arr[k] = view[base + k];
          ctx.shafts[slot] = arr;
        } else if (kind === 3) {
          const arr = new Array(stride);
          for (let k = 0; k < stride; k += 1) arr[k] = view[base + k];
          ctx.motes[slot] = arr;
        } else if (kind === 4) {
          const res = new Array(stride);
          for (let k = 0; k < stride; k += 1) res[k] = view[base + k];
          ctx.setResonance(res);
        } else if (kind === 5) {
          ctx.coats.set(view[base], { clearcoat: view[base + 1], rough: view[base + 2], subsurface: view[base + 3], color: view[base + 4] >>> 0 });
        } else if (kind === 6) {
          ctx.sways.set(view[base], { sway: view[base + 1], pulse: view[base + 2], anchor: view[base + 3] });
        } else if (kind === 9) {
          const arr = new Array(stride);
          for (let k = 0; k < stride; k += 1) arr[k] = k === 9 ? view[base + k] >>> 0 : view[base + k];
          ctx.shockwaves[slot] = arr;
        } else if (kind === 10) {
          const fl = new Array(stride);
          for (let k = 0; k < stride; k += 1) fl[k] = view[base + k];
          ctx.setFilmLens(fl);
        } else if (kind >= 11 && kind <= 13) {
          const row = new Array(stride);
          for (let k = 0; k < stride; k += 1) row[k] = view[base + k];
          ctx.shaderRows[kind - 11][slot] = row;
          if (kind === 12 || kind === 13) {
            const mesh = ctx.meshes[row[0]];
            if (mesh) mesh[kind === 12 ? "surface" : "previous"] = row.slice(1);
          }
        }
      }
    } else if (op === 22) {
      if (p + 7 > end) return fail();
      ctx.setCamera({ eye: [view[p++], view[p++], view[p++]], target: [view[p++], view[p++], view[p++]], fov: view[p++] * M });
    } else if (op === 23) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 10 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        ctx.viewList.push({
          slot: view[p++],
          eye: [view[p++], view[p++], view[p++]],
          target: [view[p++], view[p++], view[p++]],
          fov: view[p++], width: view[p++], height: view[p++],
        });
      }
    } else if (op === 24) {
      if (p + 3 > end) return fail();
      const ovStart = p;
      ctx.setGrid(view[p++]);
      ctx.setTextCell(view[p++]);
      const n = view[p++];
      if (n < 0) return fail();
      for (let i = 0; i < n; i += 1) {
        if (p + 30 > end) return fail();
        const fl = view[p++];
        const kind = view[p++];
        const key = view[p++];
        const x = view[p++];
        const y = view[p++];
        const w = view[p++];
        const h = view[p++];
        const rot = view[p++];
        const color = view[p++] >>> 0;
        const alpha = view[p++];
        const alpha2 = view[p++];
        const line = view[p++];
        const line2 = view[p++];
        const stroke = view[p++] >>> 0;
        const dash = view[p++];
        const align = view[p++];
        const text = view[p++];
        const name = view[p++];
        const a = view[p++];
        const b = view[p++];
        const c = view[p++];
        const button = view[p++];
        const shadow = view[p++] >>> 0;
        const shadowX = view[p++];
        const shadowY = view[p++];
        const flip = view[p++];
        const clipX = view[p++];
        const clipY = view[p++];
        const clipW = view[p++];
        const clipH = view[p++];
        const item = { kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW, clipH };
        if (kind === TEXT && text === -1 && name === -2) item.rawBytes = [];
        const optCount = ((fl & 1) ? 1 : 0) + ((fl & 2) ? 1 : 0) + ((fl & 4) ? 1 : 0);
        if (p + optCount > end) return fail();
        if (fl & 1) item.font = view[p++];
        if (fl & 2) item.blend = view[p++];
        if (fl & 4) item.lineStep = view[p++];
        if (fl & 8) {
          if (p + 1 > end) return fail();
          const argN = view[p++];
          if (argN < 0 || argN * 5 > end - p) return fail();
          for (let aIdx = 0; aIdx < argN; aIdx += 1) {
            ctx.addOverlayArg(item, view[p++], view[p++], view[p++], view[p++], view[p++]);
          }
        }
        ctx.overlay.push(item);
      }
      const ovEnd = p;
      let h1 = 2166136261;
      let h2 = 2246822519;
      let h3 = 3266489917;
      let h4 = 668265263;
      for (let k = ovStart; k < ovEnd; k += 1) {
        const v = view[k];
        h1 = Math.imul(h1 ^ v, 16777619);
        h2 = Math.imul(h2 ^ (v + (k - ovStart)), 2246822519);
        h3 = Math.imul((h3 + v) ^ (h3 >>> 13), 3266489917);
        h4 = Math.imul(h4 ^ (v ^ (v >>> 16)), 668265263);
      }
      ctx.setOverlayHash(h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0, ovEnd - ovStart);
    } else if (op === 25) {
      if (p + 1 > end) return fail();
      const playN = view[p++];
      if (playN < 0 || playN * 3 + 20 > end - p) return fail();
      const loopN = view[p + playN * 3 + 19];
      if (loopN < 0 || playN * 3 + 20 + loopN * 3 > end - p) return fail();
      for (let i = 0; i < playN; i += 1) {
        ctx.onPlaySound(view[p++], view[p++], view[p++]);
      }
      const next = view[p++];
      const now = view[p++];
      const layerVal = view[p++];
      const rate = view[p++];
      const cut = view[p++];
      const level = view[p++];
      const muted = view[p++];
      const mgain = view[p++];
      const fadeMs = view[p++];
      ctx.onMusic(next, now, layerVal, rate, cut, level, muted, mgain, fadeMs);
      for (let k = 0; k < 8; k += 1) ctx.layerVolumesBuf[k] = view[p++] * M;
      ctx.onLayerVolumes(ctx.layerVolumesBuf);
      const watchFlag = view[p++];
      if (watchFlag) ctx.onWatchMusic();
      ctx.onSoundSpeed(view[p++]);
      p += 1;
      for (let slot = 0; slot < loopN; slot += 1) {
        ctx.onLoop(slot, view[p++], view[p++], view[p++]);
      }
    } else if (op === 26) {
      if (p + 5 > end) return fail();
      ctx.setCursor(view[p++]);
      ctx.setCursorPicture({ id: view[p++], x: view[p++], y: view[p++], scale: view[p++] });
    } else if (op === 27) {
      if (p + 1 > end) return fail();
      const n = view[p++];
      if (n < 0 || n * 4 > end - p) return fail();
      for (let i = 0; i < n; i += 1) {
        ctx.onNote(view[p++], view[p++], view[p++], view[p++]);
      }
    } else if (op === 28) {
      if (p + 3 > end) return fail();
      ctx.setSun({ elevation: view[p++], azimuth: view[p++], fade: view[p++] });
    } else {
      return fail();
    }
  }
  ctx.setUsedSubmitFrame(true);
  return 1;
}

export async function start(config) {
  const params = new URLSearchParams(location.search);
  const watch = startDebug(params.has("debug"));
  if (config.font) throw new Error("start の font は無くなった: 書体は kizu の GameFont に書き、wasm の font で渡す (docs/changes.md)");
  if (config.look) throw new Error("start の look は無くなった: 光と空は kizu の Look に書き、wasm の look で渡す (docs/changes.md)");
  const fixedImage = fixedImageSize(config.image);
  const decoder = new TextDecoder();
  const lookValues = [];
  let gameFont = null;
  // set_font の番号 (1..) ごとの書体。moreFonts[番号][言語コード] (0 は言語に依らない物)。file が空なら既定の書体。
  const moreFonts = [];
  // このフレームの出力。
  let boxes = [];
  let lights = [];
  let meshes = [];
  const meshCuts = [];
  const meshMelts = [];
  let shapesLostTold = false;
  let meshesLostTold = false;
  let aurasLostTold = false;
  let morphsLostTold = false;
  // コードで作った形 (kizu の Look の mesh_data。emit_look が give_mesh_data で渡す)。
  const madeMeshes = [];
  let lookRef = null;
  let burstsLostTold = false;
  let bursts = [];
  let puffs = [];
  let waters = [];
  let waterRipples = [];
  let waterObstacles = [];
  let optics = null;
  let clouds = null;
  let shockwaves = [];
  let filmLens = null;
  let shaderWarning = false;
  const shaderRows = [[], [], [], []];
  let contacts = [];
  let shafts = [];
  let motes = [];
  let resonance = null;
  let coats = new Map();
  let sways = new Map();
  let coatRows = [];
  let swayRows = [];
  let env = null;
  let sky = null;
  let fog = null;
  let sun = null;
  let overlay = [];
  let camera = { eye: [0, 0, 0], target: [0, 0, 0], fov: 1 };
  let viewList = [];
  let grid = 0; // 重ねる 2D のドットの格子 (画面の高さのドットの数。0 なら揃えない)
  let textCell = 0; // ドット絵の書体の格子 (画素。字の大きさをその倍数にする。0 なら揃えない)
  let notes = [];
  let cursor = 0;
  let layerOne = 0; // 層 1 の大きさ (set_music_layers。set_music の layer と大きい方)
  let cursorPicture = { id: -1, x: 0, y: 0, scale: 1 }; // ゲームの絵のカーソル (画像の番号・熱い点・倍率)
  let lent = ""; // read_actions に渡す操作列
  let actions = []; // app_actions で受け取る操作
  let share = []; // app_share で受け取る文
  let linkText = ""; // app_link で受け取る操作列
  const names = { sounds: [], songs: [], meshes: [], images: [] };
  let song = -1;
  let musicWatched = false;
  let musicTold = -1;
  let snapshotting = false;
  let cachedMemBuf = null;
  let cachedI32 = null;
  let cachedF32 = null;
  const layerVolumesBuf = [0, 0, 0, 0, 0, 0, 0, 0];
  let usedSubmitFrame = false;
  let ovH1 = 0;
  let ovH2 = 0;
  let ovH3 = 0;
  let ovH4 = 0;
  let ovWordLen = 0;
  let lastOverlaySig = "";
  let overlayGen = 0;
  let viewGen = 0;
  let photoGen = 0;
  let prevHadViews = false;
  let lastCursor = "";
  const texts = textReceiver();

  function memoryI32(host) {
    const buf = host.memory.buffer;
    if (buf !== cachedMemBuf) {
      cachedMemBuf = buf;
      cachedI32 = new Int32Array(buf);
    }
    return cachedI32;
  }

  function memoryF32(host) {
    if (cachedF32?.buffer !== host.memory.buffer) cachedF32 = new Float32Array(host.memory.buffer);
    return cachedF32;
  }

  function addOverlayArg(it, kind, high, low, negative, extra) {
    const value = (negative ? -1 : 1) * (high * 67108864 + low);
    if (it.kind === 8 || it.kind === 9) {
      it.vertices ??= [];
      if (kind === 5) it.vertices.push({ x: value, y: extra });
      if (kind === 6) Object.assign(it.vertices.at(-1), { u: value / 10000, v: extra / 10000 });
      return;
    }
    if (addWarpArg(it, kind, value, extra)) return;
    if (addPanoramaArg(it, kind, value, extra)) return;
    if (kind === 7) {
      appendRawBytes(it, value, extra);
      return;
    }
    it.args ??= [];
    if (kind === 4) {
      const head = it.args[it.args.length - 1];
      if (head?.kind === 3) head.chunks.push(value);
    } else it.args.push({ kind, value, extra, chunks: [] });
  }

  const incoming = byteInput((...args) => send(...args));
  const editor = textInput(incoming.deliver);
  const preview = params.has("at") || params.has("record") || params.has("verify");
  const http = httpInput(incoming.deliver, preview);
  const archive = createArchive({
    name: config.name,
    preview,
    memory: params.has("dev"),
    deliver: (id, code, amount, bytes) => incoming.lend(bytes, () => sendRaw(EVENT_ARCHIVE, id, code, amount)),
  });
  const pcm = createPcmAudio({ preview, getOutput: () => sound.ensureContext() });
  const urlOpener = createUrlOpener({ preview });
  const rumble = createRumble({ preview });
  const pace = createWebPace({ preview });
  // 3D の画面の小さな絵 (note_photo)。3D を描かないゲーム (scene: false) は撮れない。
  const photos = createPhotos({
    enabled: config.scene !== false,
    makeCanvas: (width, height) => Object.assign(document.createElement("canvas"), { width, height }),
  });
  // 同じ場を 2 つ目のカメラで描いた絵 (add_view)。3D を描かないゲームは描かない。
  const views = createViews({
    enabled: config.scene !== false,
    makeCanvas: (width, height) => Object.assign(document.createElement("canvas"), { width, height }),
    forget: untint,
  });
  const hostNotes = createHostNotes({
    onNote: config.onNote,
    preview,
    context: () => ({ stage, lang, aspect, send }),
  });
  function clearFrameState() {
    usedSubmitFrame = false;
    ovH1 = 0;
    ovH2 = 0;
    ovH3 = 0;
    ovH4 = 0;
    ovWordLen = 0;
    boxes.length = 0;
    lights.length = 0;
    meshes.length = 0;
    bursts.length = 0;
    puffs.length = 0;
    waters.length = 0;
    waterRipples.length = 0;
    waterObstacles.length = 0;
    optics = null;
    clouds = null;
    shockwaves.length = 0;
    filmLens = null;
    for (const rows of shaderRows) rows.length = 0;
    contacts.length = 0;
    shafts.length = 0;
    motes.length = 0;
    resonance = null;
    coats.clear();
    sways.clear();
    coatRows.length = 0;
    swayRows.length = 0;
    viewList.length = 0;
    env = null;
    sky = null;
    fog = null;
    sun = null;
    overlay.length = 0;
    notes.length = 0;
    models.begin();
  }

  const submitCtx = {
    boxes,
    lights,
    meshes,
    bursts,
    puffs,
    waters,
    waterRipples,
    waterObstacles,
    shockwaves,
    shaderRows,
    contacts,
    shafts,
    motes,
    coats,
    sways,
    viewList,
    overlay,
    layerVolumesBuf,
    reset: clearFrameState,
    placeModel(id, kind, x, y, z, yaw, pitch, roll, color, bits, value) {
      models.place(id, kind, x, y, z, yaw, pitch, roll, color, bits, value);
    },
    markModel(id, a, b, c, d, e) {
      models.mark(id, a, b, c, d, e);
    },
    addOverlayArg,
    onShapesLost(count) {
      if (!shapesLostTold) console.warn(`add_shape: 上限を超えた ${count} 個を描かない`);
      shapesLostTold = true;
    },
    onMeshesLost(count) {
      if (!meshesLostTold) console.warn(`add_mesh: 上限を超えた ${count} 個を描かない`);
      meshesLostTold = true;
    },
    onAurasLost(count) {
      if (!aurasLostTold) console.warn(`set_mesh_aura: 上限を超えた ${count} 個の殻を描かない`);
      aurasLostTold = true;
    },
    onMorphsLost(count) {
      if (!morphsLostTold) console.warn(`set_mesh_morph: 上限を超えた ${count} 個の変形を掛けない`);
      morphsLostTold = true;
    },
    onBurstsLost(count) {
      if (!burstsLostTold) console.warn(`add_burst: 上限を超えた ${count} 個のまとまりを描かない`);
      burstsLostTold = true;
    },
    onShadersLost(lost) {
      if (!shaderWarning) {
        shaderWarning = true;
        console.warn("shaders: 登録番号、直前のメッシュ、1 フレームの上限を確認してください", lost);
      }
    },
    setEnv(v) { env = v; },
    setSky(v) { sky = v; },
    setClouds(v) { clouds = v; },
    setFog(v) { fog = v; },
    setSun(v) { sun = v; },
    setOptics(v) { optics = v; },
    setResonance(v) { resonance = v; },
    setFilmLens(v) { filmLens = v; },
    setCamera(v) { camera = v; },
    setGrid(v) { grid = v; },
    setTextCell(v) { textCell = v; },
    setCursor(v) { cursor = v; },
    setCursorPicture(v) { cursorPicture = v; },
    setOverlayHash(h1, h2, h3, h4, len) {
      ovH1 = h1;
      ovH2 = h2;
      ovH3 = h3;
      ovH4 = h4;
      ovWordLen = len;
    },
    setUsedSubmitFrame(v) { usedSubmitFrame = v; },
    onPlaySound(id, gain, pitch) {
      if (!snapshotting) sound.play(names.sounds[id], { gain: gain * M, pitch: pitch * M, jitter: 0 });
    },
    onMusic(next, now, layerVal, rate, cut, level, muted, mgain, fadeMs) {
      if (snapshotting) return;
      if (cut === 1) {
        sound.tapeStop();
        song = -1;
      }
      if (next !== song) {
        song = next;
        sound.music(next >= 0 ? names.songs[next] : null, now === 1 ? "now" : "bar", fadeMs / 1000);
      }
      sound.intensity(Math.max(layerVal * M, layerOne));
      sound.speed(rate * M);
      config.level?.(level * M, sound.voice());
      sound.setMuted(muted === 1);
      pcm.setMuted(muted === 1);
      sound.musicGain(mgain * M);
    },
    onLayerVolumes(buf) {
      if (snapshotting) return;
      layerOne = buf[1];
      sound.layerVolumes(buf);
    },
    onWatchMusic() { musicWatched = true; },
    onSoundSpeed(speedVal) {
      if (!snapshotting) sound.soundSpeed(speedVal * M);
    },
    onLoop(slot, lid, lgain, lpitch) {
      if (!snapshotting) sound.loop(slot, lid >= 0 ? names.sounds[lid] : null, lgain * M, lpitch * M);
    },
    onNote(kind, a, b, c) {
      if (!snapshotting) notes.push({ kind, a, b, c });
    },
  };

  const known = {
    post_web_json(host, id, path, pathLength, body, bodyLength) {
      return Number(http.post(id, decoder.decode(host.readBytes(path, pathLength)), host.readBytes(body, bodyLength)));
    },
    set_web_http_live(host, enabled) {
      http.setLive(enabled !== 0);
    },
    read_web_input: incoming.read,
    ask_web_archive: archive.ask,
    read_web_asset: assetReader(config.assetBuffers),
    open_text_input(host, id, initial, length, label, labelLength, submit, submitLength) {
      if (preview) return;
      editor.open(id, decoder.decode(host.readBytes(initial, length)), decoder.decode(host.readBytes(label, labelLength)), decoder.decode(host.readBytes(submit, submitLength)));
    },
    close_text_input: editor.close,
    read_actions(host, pointer, capacity) {
      const bytes = new TextEncoder().encode(lent);
      if (bytes.length > (capacity >>> 0)) throw new Error(`actions are longer than ${capacity >>> 0} bytes`);
      return host.writeBytes(pointer, bytes);
    },
    draw_box(host, x, y, z, w, h, d, yaw, pitch, roll, color, material, shape, alpha) {
      boxes.push({ x, y, z, w, h, d, yaw, pitch, roll, color: color >>> 0, material, shape, alpha });
    },
    draw_box_surface(host, rough, specular, fresnel) {
      const it = boxes[boxes.length - 1];
      if (it) it.surface = { rough, specular, fresnel };
    },
    draw_box_blend(host, blend) {
      const it = boxes[boxes.length - 1];
      if (it) it.add = blend === 1;
    },
    shapes_lost(host, count) {
      if (!shapesLostTold) console.warn(`add_shape: 上限を超えた ${count} 個を描かない`);
      shapesLostTold = true;
    },
    draw_model(host, id, kind, x, y, z, yaw, pitch, roll, color, bits, value) {
      models.place(id, kind, x, y, z, yaw, pitch, roll, color >>> 0, bits, value);
    },
    draw_mark(host, id, a, b, c, d, e) {
      models.mark(id, a, b, c, d, e);
    },
    draw_light(host, x, y, z, color, power, range) {
      lights.push({ x, y, z, color: color >>> 0, power, range, cone: 0 });
    },
    draw_spot(host, x, y, z, dx, dy, dz, color, power, range, cone, shadow) {
      lights.push({ x, y, z, dx, dy, dz, color: color >>> 0, power, range, cone, shadow });
    },
    meshes_lost(host, count) {
      if (!meshesLostTold) console.warn(`add_mesh: 上限を超えた ${count} 個を描かない`);
      meshesLostTold = true;
    },
    draw_mesh(host, id, x, y, z, b0, b1, b2, b3, b4, b5, b6, b7, b8, scale, color, glow, specular, fresnel) {
      meshes.push({ id, x, y, z, basis: [b0, b1, b2, b3, b4, b5, b6, b7, b8], scale, color: color >>> 0, glow, specular, fresnel });
    },
    draw_mesh_aura(host, mesh, color, strength, width, mode, blend, time) {
      const it = meshes[mesh];
      if (it) (it.auras ??= []).push({ color: color >>> 0, strength, width, mode, blend, time });
    },
    auras_lost(host, count) {
      if (!aurasLostTold) console.warn(`set_mesh_aura: 上限を超えた ${count} 個の殻を描かない`);
      aurasLostTold = true;
    },
    draw_mesh_morph(host, mesh, target, weight) {
      const it = meshes[mesh];
      if (it) (it.morphs ??= []).push({ target, weight });
    },
    morphs_lost(host, count) {
      if (!morphsLostTold) console.warn(`set_mesh_morph: 上限を超えた ${count} 個の変形を掛けない`);
      morphsLostTold = true;
    },
    draw_burst(host, kind, x, y, z, dx, dy, dz, color, count, age, life, speed, size, seed) {
      bursts.push({ kind, x, y, z, dx, dy, dz, color: color >>> 0, count, age, life, speed, size, seed });
    },
    draw_burst_motion(host, gravity, drag, floor, bounce, flags) {
      const it = bursts[bursts.length - 1];
      if (it) it.motion = { gravity, drag, floor, bounce, flags };
    },
    draw_burst_streak(host, k, minLen, width, glow) {
      const it = bursts[bursts.length - 1];
      if (it) it.streak = { k, minLen, width, glow };
    },
    bursts_lost(host, count) {
      if (!burstsLostTold) console.warn(`add_burst: 上限を超えた ${count} 個のまとまりを描かない`);
      burstsLostTold = true;
    },
    draw_puff_value(host, group, at, value) {
      (puffs[group] ??= new Array(40).fill(0))[at] = value;
    },
    draw_water_value(host, water, at, value) {
      (waters[water] ??= new Array(24).fill(0))[at] = value;
    },
    draw_water_ripple(host, slot, x, z, birth, strength, speed, wavelength, decay) {
      waterRipples[slot] = { x, z, birth, strength, speed, wavelength, decay };
    },
    draw_water_obstacle(host, slot, x, z, radius, slope) {
      waterObstacles[slot] = { x, z, radius, slope };
    },
    use_env(host, sky, ground, ambient, sunColor, sunPower, exposure) {
      env = { sky: sky >>> 0, ground: ground >>> 0, ambient, sunColor: sunColor >>> 0, sunPower, exposure };
    },
    use_sky(host, zr, zg, zb, hr, hg, hb, fogColor, fogNear, fogFar) {
      sky = { zenith: [zr, zg, zb], horizon: [hr, hg, hb], fogColor: fogColor >>> 0, fogNear, fogFar };
    },
    use_fog(host, density) {
      fog = density;
    },
    use_sun(host, elevation, azimuth, fade) {
      sun = { elevation, azimuth, fade };
    },
    draw_opt(host, kind, slot, at, value) {
      if (kind === 7 || kind === 8) {
        const rows = kind === 7 ? meshCuts : meshMelts;
        if (at === 0) rows[slot] = [value];
        else rows[slot][at] = value;
        if (at === (kind === 7 ? 5 : 9)) {
          const row = rows[slot];
          const mesh = meshes[row[0]];
          if (mesh) {
            if (kind === 7) mesh.clip = row.slice(1).map(v => v * 0.001);
            else (mesh.melts ??= []).push(row.slice(1).map(v => v * 0.001));
          }
        }
      } else if (kind === 0) (optics ??= new Array(16).fill(0))[at] = value;
      else if (kind === 1) {
        const c = (contacts[slot] ??= { x: 0, y: 0, z: 0, rx: 0, rz: 0, strength: 0, softness: 0 });
        if (at === 0) c.x = value;
        else if (at === 1) c.y = value;
        else if (at === 2) c.z = value;
        else if (at === 3) c.rx = value;
        else if (at === 4) c.rz = value;
        else if (at === 5) c.strength = value;
        else if (at === 6) c.softness = value;
      } else if (kind === 2) (shafts[slot] ??= new Array(16).fill(0))[at] = value;
      else if (kind === 3) (motes[slot] ??= new Array(32).fill(0))[at] = value;
      else if (kind === 4) (resonance ??= new Array(12).fill(0))[at] = value;
      else if (kind === 5) {
        const r = (coatRows[slot] ??= [0, 0, 0, 0, 0]);
        r[at] = at === 4 ? value >>> 0 : value;
        if (at === 4) coats.set(r[0], { clearcoat: r[1], rough: r[2], subsurface: r[3], color: r[4] });
      } else if (kind === 6) {
        const r = (swayRows[slot] ??= [0, 0, 0, 0]);
        r[at] = value;
        if (at === 3) sways.set(r[0], { sway: r[1], pulse: r[2], anchor: r[3] });
      } else if (kind === 16) {
        const row = shaderRows[3][slot] ??= [];
        row[at] = value;
        if (at === 3) meshFade(meshes, ...row);
      } else if (kind === 14 && !shaderWarning) {
        shaderWarning = true;
        console.warn("shaders: 登録番号、直前のメッシュ、1 フレームの上限を確認してください", value);
      } else if (kind >= 11 && kind <= 13) {
        const row = shaderRows[kind - 11][slot] ??= [];
        row[at] = value;
        if ((kind === 12 && at === 5) || (kind === 13 && at === 13)) {
          const mesh = meshes[row[0]];
          if (mesh) mesh[kind === 12 ? "surface" : "previous"] = row.slice(1);
        }
      } else if (kind === 10) {
        (filmLens ??= new Array(20).fill(0))[at] = value;
      } else if (kind === 15) {
        (clouds ??= new Array(7).fill(0))[at] = value;
      } else if (kind === 9) {
        (shockwaves[slot] ??= new Array(12).fill(0))[at] = at === 9 ? value >>> 0 : value;
      }
    },
    give_more_font(host, id, language, file, fileLength, family, familyLength) {
      const code = language === 0 ? 0 : CODES[language];
      if (code === undefined || code === "") return;
      moreFonts[id] ??= {};
      moreFonts[id][code] = { file: decoder.decode(host.readBytes(file, fileLength)), family: decoder.decode(host.readBytes(family, familyLength)) };
    },
    draw_font(host, font) {
      const it = overlay[overlay.length - 1];
      if (it) it.font = font;
    },
    draw_blend(host, blend) {
      const it = overlay[overlay.length - 1];
      if (it) it.blend = blend;
    },
    draw_line_step(host, step) {
      const it = overlay[overlay.length - 1];
      if (it) it.lineStep = step;
    },
    give_font(host, file, fileLength, family, familyLength) {
      const name = decoder.decode(host.readBytes(file, fileLength));
      if (name) gameFont = { file: name, family: decoder.decode(host.readBytes(family, familyLength)) };
    },
    give_look(host, at, high, low) {
      const bits = new DataView(new ArrayBuffer(8));
      bits.setUint32(0, high >>> 0);
      bits.setUint32(4, low >>> 0);
      lookValues[at] = bits.getFloat64(0);
    },
    give_image(host, id, pointer, length) {
      names.images[id] = decoder.decode(host.readBytes(pointer, length));
    },
    give_url(host, id, pointer, length) {
      urlOpener.register(id, decoder.decode(host.readBytes(pointer, length)));
    },
    give_mesh_data(host, id, vertices, vertexCount, indices, indexCount, metallic, roughness, twoSided, color, detailScale, detailBump, detailRough, detailKind, wear) {
      madeMeshes.push({ id, vertices: new Float32Array(host.readBytes(vertices, vertexCount * 32).slice().buffer), indices: new Uint32Array(host.readBytes(indices, indexCount * 4).slice().buffer), metallic: metallic / 1000, roughness: roughness / 1000, twoSided: twoSided === 1, color: color >>> 0, detail: [detailScale / 1000, detailBump / 1000000, detailRough / 1000000, detailKind], wear });
    },
    update_mesh_vertices(host, id, pointer, vertexCount) {
      if (!lookRef || vertexCount <= 0) return 0;
      const at = pointer >>> 0;
      const floats = at % 4 === 0
        ? memoryF32(host).subarray(at / 4, at / 4 + vertexCount * 6)
        : new Float32Array(host.readBytes(at, vertexCount * 24).buffer);
      return lookRef.updateMeshVertices(id, floats, vertexCount) ? 1 : 0;
    },
    give_mesh(host, id, pointer, length) {
      names.meshes[id] = decoder.decode(host.readBytes(pointer, length));
    },
    set_camera(host, ex, ey, ez, tx, ty, tz, fov) {
      camera = { eye: [ex, ey, ez], target: [tx, ty, tz], fov: fov * M };
    },
    draw_view(host, slot, ex, ey, ez, tx, ty, tz, fov, width, height) {
      viewList.push({ slot, eye: [ex, ey, ez], target: [tx, ty, tz], fov, width, height });
    },
    set_grid(host, dots) {
      grid = dots;
    },
    draw_arg(host, kind, high, low, negative, extra) {
      // 埋める値 (kizu の arg_number・arg_text・arg_digits・arg_chunk)。直前に積んだ字に付ける。値は 2^26 ずつに分けて来る (2^53 未満)。
      const value = (negative ? -1 : 1) * (high * 67108864 + low);
      const it = overlay[overlay.length - 1];
      if (!it) return;
      if (it.kind === 8 || it.kind === 9) {
        it.vertices ??= [];
        if (kind === 5) it.vertices.push({ x: value, y: extra });
        if (kind === 6) Object.assign(it.vertices.at(-1), { u: value / 10000, v: extra / 10000 });
        return;
      }
      if (addWarpArg(it, kind, value, extra)) return;
      if (addPanoramaArg(it, kind, value, extra)) return;
      if (kind === 7) {
        appendRawBytes(it, value, extra);
        return;
      }
      it.args ??= [];
      if (kind === 4) {
        const head = it.args[it.args.length - 1];
        if (head?.kind === 3) head.chunks.push(value);
      } else it.args.push({ kind, value, extra, chunks: [] });
    },
    use_text_cell(host, pixels) {
      textCell = pixels;
    },
    draw_overlay(host, kind, key, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c, button, shadow, shadowX, shadowY, flip, clipX, clipY, clipW = -1, clipH) {
      const item = { kind, key, x, y, w, h, rot, color: color >>> 0, alpha, alpha2, line, line2, stroke: stroke >>> 0, dash, align, text, name, a, b, c, button , shadow: shadow >>> 0, shadowX, shadowY, flip, clipX, clipY, clipW, clipH };
      if (kind === TEXT && text === -1 && name === -2) item.rawBytes = [];
      overlay.push(item);
    },
    play_sound(host, id, gain, pitch) {
      if (snapshotting) return;
      sound.play(names.sounds[id], { gain: gain * M, pitch: pitch * M, jitter: 0 });
    },
    set_loop(host, slot, id, gain, pitch) {
      submitCtx.onLoop(slot, id, gain, pitch);
    },
    set_sound_speed(host, speed) {
      if (snapshotting) return;
      sound.soundSpeed(speed * M);
    },
    watch_music_position() {
      musicWatched = true;
    },
    set_music_layers(host, ...values) {
      if (snapshotting) return;
      layerOne = values[1] * M;
      sound.layerVolumes(values.map((v) => v * M));
    },
    set_music(host, next, now, layer, rate, cut, level, muted, gain = 1000, fadeMs = -1) {
      if (snapshotting) return;
      if (cut === 1) {
        sound.tapeStop();
        song = -1;
      }
      if (next !== song) {
        song = next;
        sound.music(next >= 0 ? names.songs[next] : null, now === 1 ? "now" : "bar", fadeMs / 1000);
      }
      sound.intensity(Math.max(layer * M, layerOne));
      sound.speed(rate * M);
      config.level?.(level * M, sound.voice());
      sound.setMuted(muted === 1);
      pcm.setMuted(muted === 1);
      sound.musicGain(gain * M);
    },
    set_cursor_picture(host, id, x, y, scale) {
      cursorPicture = { id, x, y, scale };
    },
    set_cursor(host, value) {
      cursor = value;
    },
    give_sound(host, kind, id, pointer, length) {
      (kind === 0 ? names.sounds : names.songs)[id] = decoder.decode(host.readBytes(pointer, length));
    },
    give_note(host, kind, a, b, c) {
      if (snapshotting) return;
      notes.push({ kind, a, b, c });
    },
    give_action(host, tick, object, dir) {
      actions.push([tick, object, dir]);
    },
    give_link(host, pointer, length) {
      linkText = decoder.decode(host.readBytes(pointer, length));
    },
    give_share(host, text, name, a, b, c, newline) {
      share.push({ text, name, a, b, c, newline: newline === 1 });
    },
    pcm_begin(host, slot, sampleRate, totalFrames) {
      return pcm.begin(slot, sampleRate, totalFrames);
    },
    pcm_chunk(host, slot, pointer, length) {
      return pcm.chunk(slot, host.readBytes(pointer, length));
    },
    pcm_end(host, slot) {
      return pcm.end(slot);
    },
    pcm_clear(host, slot) {
      pcm.clear(slot);
    },
    pcm_upload(host, slot, sampleRate, ptr, totalFrames) {
      if (slot === -1) return 1;
      const count = totalFrames * 2;
      const addr = ptr >>> 0;
      const buf = host.memory.buffer;
      if (totalFrames <= 0 || addr + count * 4 > buf.byteLength) return 0;
      const floats = (addr & 3) === 0
        ? new Float32Array(buf, addr, count)
        : new Float32Array(host.readBytes(addr, count * 4).buffer);
      return pcm.upload(slot, sampleRate, floats);
    },
    pcm_stream(host, slot, sampleRate, ptr, totalFrames) {
      const count = totalFrames * 2;
      const addr = ptr >>> 0;
      const buf = host.memory.buffer;
      if (totalFrames <= 0 || addr + count * 4 > buf.byteLength) return 0;
      const floats = (addr & 3) === 0
        ? new Float32Array(buf, addr, count)
        : new Float32Array(host.readBytes(addr, count * 4).buffer);
      return pcm.stream(slot, sampleRate, floats);
    },
    submit_frame(host, ptr, words) {
      if (ptr === 0 && words === 0) return 1;
      return decodeSubmitFrame(memoryI32(host), ptr, words, submitCtx);
    },
    ...texts.host,
  };

  // 異常終了の記録: Mac・Windows の crash.log と startup.log に当たる内容をコンソールに出す (パニックの文は wasm が console.error に出す)。
  let frames = 0;
  let crashed = false;
  let errorLine = "";
  const startupStep = (name) => console.info(`startup: ${Math.round(performance.now())} ms ${name}`);
  function reportCrash(thrown) {
    if (crashed || !(thrown instanceof WebAssembly.RuntimeError)) return;
    crashed = true;
    if (errorLine) console.error(errorLine);
    errorLine = "";
    console.error(`crash: frame ${frames}: ${thrown.message}`);
  }
  window.addEventListener("error", (event) => reportCrash(event.error));
  window.addEventListener("unhandledrejection", (event) => reportCrash(event.reason));
  startupStep("start");
  // three.js は 3D を描くゲームだけが読む (2D だけのゲームが約 1MB を待たずに始まる)。
  const scene = config.scene !== false;
  if (!scene && (config.materials || config.meshes || config.models)) throw new Error("start の scene: false では materials・meshes・models は渡せない");
  const stage = document.querySelector("#stage");
  const boot = startBoot({ dist: config.dist, scene, meshes: Boolean(config.meshes), notify: config.onProgress });
  // ?timer を付けると requestAnimationFrame の代わりにタイマーで回す (裏のタブでも進む。確認用)。
  const nextFrame = params.has("timer") ? (callback) => setTimeout(() => callback(performance.now()), 16) : (callback) => requestAnimationFrame(callback);
  let firstDrawn;
  const drawn = new Promise((done) => (firstDrawn = done));
  drawn.then(boot.progress.finish);
  const shown = drawn.then(() => new Promise((done) => nextFrame(() => setTimeout(done))));

  // wasm を読み、export が呼ぶ host の関数をつなぐ (使わない関数は何もしない関数にする)。
  const { instantiateKizu } = await boot.app;
  const wasmModule = await boot.wasm;
  const host = {};
  for (const { module, name } of WebAssembly.Module.imports(wasmModule)) {
    if (module === "host") host[name] = known[name] ?? (() => {});
  }
  const instantiateProgram = async () => {
    const created = await instantiateKizu(wasmModule, {
      write(stream, out) {
        if (stream !== 2) {
          console.log(decoder.decode(out));
          return true;
        }
        // WHY: a panic arrives in several writes, and one console line per write would split its message.
        errorLine += decoder.decode(out);
        const lines = errorLine.split("\n");
        errorLine = lines.pop();
        for (const line of lines) console.error(line);
        return true;
      },
      host,
    });
    created.start();
    return created;
  };
  let program = await instantiateProgram();
  startupStep("wasm");
  let exports = program.exports;
  if (!exports.look) throw new Error("wasm に look が無い: browser の binding で engine::emit_look を呼ぶ export look を足す (docs/changes.md)");
  if (!exports.font) throw new Error("wasm に font が無い: browser の binding で engine::emit_font を呼ぶ export font を足す (docs/changes.md)");
  exports.texts();
  exports.sounds();
  exports.urls?.();
  exports.images?.();
  exports.font();
  // 言語ごとの書体 (browser の binding の language_fonts が emit_language_fonts で渡す)。無い言語はゲームの書体。
  exports.language_fonts?.();
  // 言語: 焼いた表 (日本語・英語) と texts/<言語>.txt (build が engine/texts.txt に一覧を書く) のある言語から選ぶ。
  const listed = await boot.languages;
  const available = languagesOf(texts.entries, listed);
  const textFiles = {};
  const loadTexts = async (code) => {
    if (!listed.includes(code) || textFiles[code]) return;
    const response = await fetch(new URL(`./texts/${code}.txt`, document.baseURI));
    if (!response.ok) throw new Error(`素材が無い (読めない): texts/${code}.txt`);
    textFiles[code] = parseTexts(await response.text());
  };
  let lang = chooseLanguage(available);
  document.documentElement.lang = lang;
  const fontOf = (code) => {
    const chosen = texts.fonts[code] ?? gameFont;
    return chosen ? { family: `'${chosen.family}'`, weight: DEFAULT_FONT.weight, face: chosen } : DEFAULT_FONT;
  };
  const faces = new Map();
  const fontFiles = new Map();
  // WHY: 失敗を覚えたままだと、通信が戻っても同じ言語へ替えられない。
  function once(kept, file, read) {
    if (!kept.has(file)) {
      kept.set(file, read());
      kept.get(file).catch(() => kept.delete(file));
    }
    return kept.get(file);
  }
  // 書体のファイルは 1 度だけ読み、FontFace と字の幅の表 (font-widths.js) の両方に使う。
  const fontBytes = (file) => once(fontFiles, file, async () => {
    const response = await fetch(new URL(`./fonts/${file}`, document.baseURI));
    if (!response.ok) throw new Error(`素材が無い (読めない): fonts/${file}`);
    return new Uint8Array(await response.arrayBuffer());
  });
  // 1 つの書体の file を太さの全部に当てる (太さを合成させない)。読めなければ止める (既定の書体へ黙って落とさない)。
  // web font は使う字の分だけ読まれるので、その言語の表の字を全部先に読む (録画の途中で書体が変わらないように)。
  const loadChosen = async (chosen, byId) => {
    if (!chosen.face) return { font: chosen, metrics: null };
    const bytes = await fontBytes(chosen.face.file);
    await once(faces, chosen.face.file, async () => document.fonts.add(await new FontFace(chosen.face.family, bytes, { weight: "1 1000" }).load()));
    const chars = new Set("0123456789/ ");
    for (const text of byId) for (const ch of text ?? "") chars.add(ch);
    await document.fonts.load(`${chosen.weight} 32px ${chosen.family}`, [...chars].join(""));
    return { font: chosen, metrics: readMetrics(bytes) };
  };
  const moreOf = (id, code) => {
    const chosen = moreFonts[id][code] ?? moreFonts[id][0];
    return chosen?.file ? { family: `'${chosen.family}'`, weight: DEFAULT_FONT.weight, face: chosen } : DEFAULT_FONT;
  };
  // その言語の書体の全部 (fonts[番号]) と字の幅の表 (metrics[番号]。同梱しない書体は null)。番号は 0..3。
  const fontIds = [0, ...moreFonts.flatMap((entry, id) => (entry && id > 0 && id < 4 ? [id] : []))];
  const chosenFonts = (code) => fontIds.map((id) => (id === 0 ? fontOf(code) : moreOf(id, code)));
  const loadFont = async (code, byId) => {
    const loaded = await Promise.all(chosenFonts(code).map((chosen) => loadChosen(chosen, byId)));
    const fonts = [];
    const metrics = [];
    fontIds.forEach((id, k) => {
      fonts[id] = loaded[k].font;
      metrics[id] = loaded[k].metrics;
    });
    return { fonts, metrics };
  };
  // 画面に重ねる絵 (kizu の Assets の images と同じ一覧を browser の binding の images が渡す)。始める前に全部読み、読めなければ止める。
  // 言語ごとの絵 (images/<lang>/<名前>) があればそれを使い、.png の隣に同じ名前の .webp があればそちらを読む。どれがあるかは build が engine/images.txt に書く。
  const imageFiles = names.images.some(Boolean) ? readList(new URL("./images.txt", import.meta.url).href) : [];
  // 言語ごとの画像が無い物は同じ画像を使う。今の言語の分を始める前に読み、ほかの言語の分は替える時に読む。
  const loaded = new Map();
  const loadImage = (file) => once(loaded, file, async () => {
    const image = new Image();
    image.src = new URL(`./images/${file}`, document.baseURI).href;
    await image.decode().catch(() => {
      throw new Error(`素材が無い (読めない): images/${file}`);
    });
    return image;
  });
  const imageOf = async (language, name) => {
    const there = await imageFiles;
    const file = there.includes(`${language}/${name}`) ? `${language}/${name}` : name;
    const light = file.replace(/\.png$/, ".webp");
    return loadImage(there.includes(light) ? light : file);
  };
  const imagesOf = (language) => Promise.all(names.images.map((name) => (name ? imageOf(language, name) : null)));
  const words = settle(Promise.all([loadTexts("en"), loadTexts(lang)]));
  const files = new Set(chosenFonts(lang).flatMap(({ face }) => face?.file ?? []));
  boot.progress.watch("assets", [words, ...[...files].map(fontBytes), ...names.images.filter(Boolean).map((name) => imageOf(lang, name))]);
  const tableRead = settle(words.then(() => tableOf(texts.entries, lang, textFiles)));
  const fontsRead = settle(tableRead.then(({ byId }) => loadFont(lang, byId)));
  exports.meshes?.();
  exports.look();
  const look = scene ? (await boot.look).createLook(stage, config.materials, lookValues) : flatLook();
  lookRef = look;
  boot.progress.step("stage", 1, 1);
  let table = await tableRead;
  let fontSet = await fontsRead;
  let font = fontSet.fonts[0];
  let images = await imagesOf(lang);
  look.setReflect(images);
  // カーソル: ゲームの絵 (set_cursor_image) なら、近い画素で倍にした絵を data URL にして CSS の cursor に (絵と倍率ごとに 1 度作る)。
  const cursorUrls = new Map();
  function cursorStyle() {
    const picture = cursorPicture;
    const source = picture.id >= 0 ? images[picture.id] : null;
    if (!source) return cursor === 1 ? "pointer" : "default";
    const key = `${picture.id}:${picture.scale}:${lang}`;
    if (!cursorUrls.has(key)) {
      const canvas = document.createElement("canvas");
      canvas.width = source.naturalWidth * picture.scale;
      canvas.height = source.naturalHeight * picture.scale;
      const g = canvas.getContext("2d");
      g.imageSmoothingEnabled = false;
      g.drawImage(source, 0, 0, canvas.width, canvas.height);
      cursorUrls.set(key, canvas.toDataURL());
    }
    return `url(${cursorUrls.get(key)}) ${picture.x * picture.scale} ${picture.y * picture.scale}, ${cursor === 1 ? "pointer" : "default"}`;
  }
  const overlayStyle = () => ({ font, fonts: fontSet.fonts, grid: grid > 0 ? layer.height / grid : 0, textCell, images, imageNames: names.images, lang: LANGUAGE[lang], photo: (id) => views.picture(id) ?? photos.picture(id), metrics: fontSet.metrics, iconRatio: (id) => iconRatio(id) });
  let app = exports.app_new(0);
  let devBridge = null;
  const sendRaw = (kind, a = 0, b = 0, c = 0) => exports.app_event(app, kind, a, b, c);
  const send = (kind, a = 0, b = 0, c = 0) => (devBridge ? devBridge.onUserInput(kind, a, b, c) : sendRaw(kind, a, b, c));
  // 舞台の縦横比 (高さ 1000 とした幅)。舞台の大きさが変わるたびに送る (ゲームの CSS が 16:9 に固定していれば、いつも ASPECT)。
  let aspect = ASPECT;
  const featureBits = () => (config.share ? FEATURE.share : 0) | FEATURE.image | FEATURE.capture | (config.meshes || (madeMeshes.length > 0 && config.scene !== false) ? FEATURE.mesh : 0) | (config.models ? FEATURE.model : 0) | (urlOpener.hasAny() ? FEATURE.openUrl : 0) | archive.featureBit() | hostNotes.featureBit() | pcm.featureBit() | rumble.featureBit() | photos.featureBit() | views.featureBit() | pace.featureBit();
  sendRaw(EVENT.aspect, aspect);
  sendRaw(EVENT.feature, featureBits());

  // 保存: { 場所: 値 } を 1 つの key に入れる。始めに全部 App に返す。場所は 0..8191、値は |値| < 2^31 (どの host も同じ。kizu の save_ok)。
  const save = createSave(pageStorage(), `${config.name}.save`);
  const bootSave = {};
  save.load((slot, value) => {
    bootSave[slot] = value;
    sendRaw(EVENT.load, slot, value);
  });
  // 今の言語。ゲームが note_language で替えると、次のフレームから文言の表と言語ごとの画像をその言語で引き、また送る。
  sendRaw(EVENT.language, LANGUAGE[lang]);
  // 字の幅の表 (ゲームの text_width・measure_text)。言語を替えるたびに送り直す。
  const iconRatio = (id) => {
    const picture = images[id];
    return picture?.naturalHeight > 0 ? Math.floor((picture.naturalWidth * 2000 + picture.naturalHeight) / (picture.naturalHeight * 2)) : 0;
  };
  const sendFontWidths = () => sendWidths(sendRaw, LANGUAGE[lang], table.byId, fontSet.metrics, names.images, iconRatio);
  sendFontWidths();
  // 全画面: ブラウザの全画面にする (ブラウザが操作の中でしか許さない時は、何も起きない)。変わったら送る。
  sendRaw(EVENT.fullscreen, document.fullscreenElement ? 1 : 0);
  document.addEventListener("fullscreenchange", () => sendRaw(EVENT.fullscreen, document.fullscreenElement ? 1 : 0));
  async function readLanguage(next) {
    await Promise.all([loadTexts(next), loadTexts("en")]);
    const nextTable = tableOf(texts.entries, next, textFiles);
    return { table: nextTable, fontSet: await loadFont(next, nextTable.byId), images: await imagesOf(next) };
  }
  function wearLanguage(next, read) {
    lang = next;
    document.documentElement.lang = lang;
    ({ table, fontSet, images } = read);
    font = fontSet.fonts[0];
    look.setReflect(images);
  }
  // 言語を替える (表・書体・画像を読み終えてから替え、event_language を送る)。表の無い言語なら OS の言語に戻す。読めなければ今の言語のまま送る。
  let switching = Promise.resolve();
  function useLanguage(value) {
    const wanted = CODES[value] ?? "";
    const next = available.has(wanted) ? wanted : chooseLanguage(available);
    switching = switching.then(async () => {
      const read = next !== lang && await Promise.race([readLanguage(next), new Promise((_, fail) => setTimeout(fail, LANGUAGE_LIMIT, new Error(`${LANGUAGE_LIMIT / 1000} 秒で読み終わらない`)))]).catch((error) => {
        console.error(`言語を ${next} に替えられないので ${lang} のままにする`, error);
      });
      if (read) {
        wearLanguage(next, read);
        overlayGen += 1;
        sendFontWidths();
      }
      send(EVENT.language, LANGUAGE[lang]);
    });
  }

  let recording = false;
  const recordName = params.has("at") ? null : params.get("record");
  let recordedFrames = 0;
  const recordedSounds = recordName ? sound.capture(() => recordedFrames / 30) : [];
  // 音は始めるのを待たずに読む。first.sounds があれば、その音を読み終えたら audioFirst、残りは loadLater で読む。
  const reader = createReader();
  // WHY: 始めに読む音を待つ間は後の模型も読み始めないので、切れた音は待たずに、裏で読む物と一緒に読み直す。
  const cutSounds = new Set();
  const readFirstSound = (href, use) => reader.read(href, use, { keep: 0 }).catch((error) => {
    if (error instanceof Cut) cutSounds.add(href);
    throw error;
  });
  const audioOpened = config.audio ? sound.open(config.audio, reader.read) : Promise.resolve([]);
  const audioSplit = audioOpened.then((all) => splitFirst(all, config.first?.sounds, sound.soundFiles));
  // WHY: reportError はページの error として出す (書き間違いの名前で tools/verify.py の first_load が落ちる)。
  const audioFirst = audioSplit.then(({ now }) => sound.fetchSounds(now.filter(Boolean), preview ? null : shown, readFirstSound)).catch((error) => reportError(error));

  // --- 描く -------------------------------------------------------------

  const { view } = look;
  // メッシュは始める前に読む (first.meshes があればその分だけ。残りは loadLater)。
  const meshSplit = splitFirst(names.meshes.map((name) => (config.unusedMeshes?.includes(name) ? null : name)), config.meshes ? config.first?.meshes : undefined);
  if (config.meshBundles && !config.meshes) throw new Error("meshBundles needs meshes");
  const delivery = config.meshes ? meshDelivery(config.meshes, meshSplit, config.meshBundles) : { now: [], later: [] };
  const resources = meshResourceTracker();
  const loadModel = track => (id, name, bytes) => look.loadMesh(config.meshes, id, name, bytes, track);
  if (delivery.now.length === 0) boot.progress.step("meshes", 1, 1);
  await loadMeshSources(delivery.now, loadModel(resources.now), { reader, tell: config.onProgress && ((...read) => boot.progress.step("meshes", ...read)) });
  // glb を読む番号は glb が先 (Mac・Windows と同じ。裏で読む番号は、届くまで何も描かない)。
  const fromFiles = new Set([...delivery.now, ...delivery.later].flatMap(({ entries }) => entries.map(([id]) => id)));
  for (const made of madeMeshes) if (!fromFiles.has(made.id)) look.addMesh(made);
  const meshStates = new Map(delivery.later.flatMap(({ entries }) => entries.map(([id]) => [id, MESH_STATE.coming])));
  for (const { wear } of madeMeshes) if (!meshStates.has(wear)) look.missMesh(wear);
  function tellMesh(id) {
    if (!preview) sendRaw(EVENT.meshState, id, meshStates.get(id));
  }
  function tellMeshes() {
    for (const [id, state] of meshStates) if (state !== MESH_STATE.ready) tellMesh(id);
  }
  function settleMesh(id, state) {
    look.missMesh(id);
    meshStates.set(id, state);
    tellMesh(id);
  }
  tellMeshes();
  // 裏で読む物を読む (1 回だけ)。読めなかった物の「名前: 理由」の列で終わる。録画・still・確かめは、これを待ってから始める。
  let later = null;
  function loadLater() {
    later ??= (async () => {
      const failed = [];
      const request = (href, options) => fetch(resources.later(href), options);
      const meshesDone = loadMeshSources(delivery.later, loadModel(resources.later), { reader, request, hands: preview ? Infinity : LATER_MESH_HANDS, settled(id, name, error) {
        if (error) failed.push(`${name}: ${error.message}`);
        settleMesh(id, error ? MESH_STATE.missing : MESH_STATE.ready);
      } });
      const { now: early, later: sounds } = await audioSplit.catch(() => ({ now: [], later: [] }));
      await audioFirst;
      const cut = early.filter((name) => name && cutSounds.has(sound.soundUrl(name)));
      failed.push(...(await sound.fetchSounds([...cut, ...sounds.filter(Boolean)], null, reader.read)));
      await meshesDone;
      if (failed.length > 0) console.error("later assets failed to load", failed);
      return failed;
    })();
    return later;
  }
  // 裏で読む物の URL (tools/verify.py の first_load が、最初に読む量から除き、全部読み終わるかを見る)。
  async function loadBackground() {
    await Promise.all([audioFirst, drawn]);
    window.kegaLater = await laterUrls();
    window.kegaLoadedAt = performance.now();
    window.kegaLoaded = true;
    await shown;
    if (config.audio) sound.ensureContext();
    const failures = await loadLater();
    window.kegaLater = resources.deferred(window.kegaLater);
    window.kegaLaterLoaded = failures;
    return failures;
  }

  async function laterUrls() {
    const { later: sounds } = await audioSplit.catch(() => ({ later: [] }));
    return [
      ...delivery.later.map(({ href }) => href),
      ...sounds.filter(Boolean).map((name) => sound.soundUrl(name)),
    ];
  }
  // 模型を使わないゲームでは何もしない。
  const models = config.models?.(look.scene) ?? { begin() {}, place() {}, mark() {}, finish() {} };
  const layer = document.createElement("canvas");
  layer.className = "overlay";
  stage.append(layer);
  // 重ね描きの canvas。録画と確かめでは CPU で描く (既定の GPU の canvas を使い回すと、同じ描画コマンドでも 2 回目の流しで
  // 動きの多いコマの数十画素が 1 段階ずれ、録画が決定的にならなかった。CPU では一致した)。設定は最初に取った時に決まる。
  let layerContext = null;
  const overlayContext = () => (layerContext ??= layer.getContext("2d", { willReadFrequently: recording }));
  // WHY: GPU が落ちると 2D の canvas も空になる。WebKit は 2D の側で知らせないので、3D の画面が戻った時と、頁に戻った時にも描き直す。
  const repaintOverlay = () => {
    forgetPictures();
    overlayGen += 1;
  };
  for (const name of ["contextrestored", "webglcontextrestored"]) stage.addEventListener(name, repaintOverlay, true);
  document.addEventListener("visibilitychange", repaintOverlay);
  // 加算 (set_blend の blend_add) の光だけを描く canvas。使うフレームが来てから作り、重ねる 2D の上に plus-lighter で
  // 足して見せる (3D の画面にも光が足される)。録画・画像 (compose) も同じ順で足す。
  let light = null;
  let lightContext = null;
  let lightShown = false;
  function lightFor(items) {
    if (!light) {
      if (!items.some((it) => it.blend === BLEND_ADD)) return null;
      light = document.createElement("canvas");
      light.className = "overlay";
      light.style.mixBlendMode = "plus-lighter";
      light.style.pointerEvents = "none";
      stage.append(light);
    }
    if (light.width !== layer.width || light.height !== layer.height) {
      light.width = layer.width;
      light.height = layer.height;
    }
    lightContext ??= light.getContext("2d", { willReadFrequently: recording });
    lightContext.clearRect(0, 0, light.width, light.height);
    return lightContext;
  }
  function paintOverlay() {
    if (usedSubmitFrame) {
      const sig = `${ovH1}:${ovH2}:${ovH3}:${ovH4}:${ovWordLen}:${layer.width}x${layer.height}:${lang}:${viewGen}:${photoGen}:${overlayGen}`;
      if (sig === lastOverlaySig) return;
      lastOverlaySig = sig;
    } else {
      lastOverlaySig = "";
    }
    const g = overlayContext();
    g.clearRect(0, 0, layer.width, layer.height);
    lightShown = drawOverlay(g, layer.width, layer.height, overlay, table.byId, { ...overlayStyle(), light: lightFor(overlay) });
  }

  let ratioUsed = 0;
  const pixelRatio = () => resolvePixelRatio(devicePixelRatio, config.maxPixelRatio);
  const sceneRatio = (width, height, ratio) => resolveSceneRatio(config.sceneRatio?.(width, height), ratio);
  let fitted = null;
  function fitScene(width, height, ratio, fine) {
    fitted = [width, height, ratio, fine];
    look.setSize(width, height, fine);
  }
  function fit(width, height, ratio, fine = ratio) {
    fitScene(width, height, ratio, fine);
    layer.width = Math.max(1, Math.round(width * ratio));
    layer.height = Math.max(1, Math.round(height * ratio));
    overlayGen += 1;
  }
  function resize() {
    if (recording) return;
    const { width, height } = stage.getBoundingClientRect();
    if (!(width > 0 && height > 0)) return;
    ratioUsed = pixelRatio();
    fit(width, height, ratioUsed, sceneRatio(width, height, ratioUsed));
    tellAspect(shapeOf(width, height));
    tellPixels(layer.width, layer.height);
    devBridge?.onResize?.();
  }
  // 窓を devicePixelRatio の違う画面へ動かしても舞台の CSS の大きさは変わらず ResizeObserver は呼ばれないので、比をコマごとに見る。
  function followRatio() {
    if (pixelRatio() !== ratioUsed) return resize();
    if (!config.sceneRatio || !fitted) return;
    const [width, height, ratio, was] = fitted;
    const fine = sceneRatio(width, height, ratio);
    if (fine !== was) fitScene(width, height, ratio, fine);
  }
  // 舞台の縦横比と、舞台を描く画素 (重ねる 2D の canvas の大きさ)。変わった時だけ送る。
  function tellAspect(shape) {
    if (shape === aspect) return;
    aspect = shape;
    sendRaw(EVENT.aspect, aspect);
  }
  let pixelsTold = [0, 0];
  function tellPixels(width, height) {
    if (width === pixelsTold[0] && height === pixelsTold[1]) return;
    pixelsTold = [width, height];
    sendRaw(EVENT.stagePixels, width, height);
  }
  new ResizeObserver(resize).observe(stage);

  // 3D のカメラを向ける (camera は set_camera と同じ形)。
  function aim(at) {
    look.setPuffs(puffs, at, motes, resonance);
    aimCamera(at);
  }
  function aimCamera(at) {
    view.position.set(at.eye[0] * M, at.eye[1] * M, at.eye[2] * M);
    view.lookAt(at.target[0] * M, at.target[1] * M, at.target[2] * M);
    view.fov = at.fov * (180 / Math.PI);
    view.updateProjectionMatrix();
    look.follow(at.target[0] * M, at.target[2] * M, at.target[1] * M);
  }

  function place(current) {
    clearFrameState();
    exports.app_emit(current);
    models.finish();
    for (const [target, coat] of coats) {
      if (target >= 65536) {
        const it = meshes[target - 65536];
        if (it) it.coat = coat;
      } else {
        const it = boxes[target < 0 ? -1 - target : target];
        if (it) it.coat = coat;
      }
    }
    for (const [target, sway] of sways) {
      if (target >= 65536) {
        const it = meshes[target - 65536];
        if (it) it.sway = sway;
      } else {
        const it = boxes[target < 0 ? -1 - target : target];
        if (it) it.sway = sway;
      }
    }
    look.setResonance(resonance);
    look.setOptics(optics);
    look.setFilmLens(filmLens);
    look.setPasses(shaderRows[0]);
    look.setShockwaves(shockwaves);
    look.setContacts(contacts);
    look.setShafts(shafts);
    look.setBoxes(boxes);
    look.setLights(lights);
    look.setMeshes(meshes);
    look.setBursts(bursts);
    look.setSun(sun);
    look.setEnv(env);
    look.setSky(sky);
    look.setClouds(clouds);
    look.setFog(fog);
    look.setWaters(waters, waterRipples, waterObstacles);
  }

  function paint(verifying, live = false) {
    if (viewList.length > 0 || prevHadViews) {
      viewGen += 1;
      prevHadViews = viewList.length > 0;
    }
    views.take(viewList, { aim, render: () => look.render(), source: look.renderer.domElement });
    aim(camera);
    window.kegaSettled = look.show(live && !notes.some(({ kind }) => kind === NOTE_PHOTO));
    paintOverlay();
    if (verifying) return notes;
    const nextCursor = cursorStyle();
    if (nextCursor !== lastCursor) {
      lastCursor = nextCursor;
      stage.style.cursor = nextCursor;
    }
    for (const [slot, result] of photos.take(look.renderer.domElement, notes)) {
      if (result === 0) photoGen += 1;
      sendRaw(EVENT_PHOTO, slot, result);
    }
    return notes;
  }

  // いまのフレームを受け取って three.js と canvas に写す。知らせを返す。
  function emit(current = app, verifying = false) {
    place(current);
    return paint(verifying);
  }

  function step(micros) {
    frames += 1;
    if (frames === 1) startupStep("first frame");
    try {
      exports.app_frame(app, micros);
    } catch (thrown) {
      reportCrash(thrown);
      throw thrown;
    }
  }

  function advance(micros) {
    step(micros);
    return emit();
  }

  // 今の画面 (3D と重ねた 2D) を width x height の canvas に。
  function compose(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    g.drawImage(look.renderer.domElement, 0, 0, width, height);
    g.drawImage(layer, 0, 0, width, height);
    if (lightShown) {
      g.globalCompositeOperation = "lighter";
      g.drawImage(light, 0, 0, width, height);
    }
    return canvas;
  }

  // 画像にする絵 (ボタンを出さない) を描いて Blob にし、元に戻す。
  async function image() {
    const shown = { size: fitted, aspect, pixels: pixelsTold, notes };
    let canvas;
    // WHY: 描き直しは知らせの列を空にするので、hear が読んでいる途中の列を渡さない (同じコマの残りの知らせが消える)。
    notes = [];
    snapshotting = true;
    try {
      if (fixedImage) {
        fit(...fixedImage, 1);
        tellAspect(shapeOf(...fixedImage));
        tellPixels(...fixedImage);
      }
      exports.app_snapshot(app, 1);
      emit();
      canvas = compose(...(fixedImage ?? imageSize(aspect)));
    } finally {
      try {
        if (fixedImage && shown.size) {
          fit(...shown.size);
          tellAspect(shown.aspect);
          tellPixels(...shown.pixels);
        }
        exports.app_snapshot(app, 0);
        emit();
      } finally {
        snapshotting = false;
        notes = shown.notes;
      }
    }
    return new Promise((done) => canvas.toBlob(done, "image/png"));
  }

  // --- 知らせ -----------------------------------------------------------

  function shareText() {
    share = [];
    exports.app_share(app);
    return share.map((line) => fillText(table.byId, line, LANGUAGE[lang]) + (line.newline ? "\n" : "")).join("");
  }

  // 1 フレームの保存はまとめて 1 度に書く (途中で閉じても、そのフレームの分が半分だけ残ることは無い)。
  function hear(list) {
    const savedResult = save.apply(list, NOTE.save);
    if (savedResult) sendRaw(EVENT.saveResult, savedResult.result, savedResult.slot, savedResult.count);
    for (const n of list) {
      if (n.kind === NOTE.save) {
        continue;
      } else if (n.kind === NOTE.fullscreen) {
        if (n.a === 1 && !document.fullscreenElement) document.documentElement.requestFullscreen?.()?.catch?.(() => {});
        else if (n.a !== 1 && document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {});
      } else if (n.kind === NOTE.language) {
        useLanguage(n.a);
      } else if (n.kind === NOTE.capture) {
        if (n.a === 1 && !captured) stage.requestPointerLock?.()?.catch?.(() => {});
        else if (n.a !== 1 && captured) document.exitPointerLock?.();
      } else if (n.kind === NOTE.share && config.share) {
        config.share({ text: shareText(), url: shareUrl(), image });
      } else if (n.kind === NOTE.openUrl) {
        urlOpener.open(n.a);
      } else if (n.kind === NOTE.image) {
        image().then((blob) => {
          const anchor = document.createElement("a");
          anchor.href = URL.createObjectURL(blob);
          anchor.download = `${config.name}.png`;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(anchor.href), SAVED_IMAGE_KEPT);
        });
      }
    }
    pcm.applyNotes(list);
    pace.hear(list);
    hostNotes.deliver(list);
  }

  // --- URL の hash (今の回) ---------------------------------------------

  // 今の回のリンクの記号 (回が無ければ null)。ゲームが app_link を出していれば、その操作列で読みやすい形
  // <面>:<操作列> にする (操作が文字で書けるゲームの、前からのリンクの形)。
  function linkCode() {
    if (exports.app_link) {
      const theme = exports.app_link(app);
      return theme < 0 ? null : `${theme + 1}:${linkText}`;
    }
    actions = [];
    const theme = exports.app_actions(app);
    return theme < 0 ? null : link.encode(theme, actions);
  }

  function shareUrl() {
    return `${location.origin}${location.pathname}#${linkCode() ?? ""}`;
  }

  // config.hash === false のゲームは、URL の # に今の回を書かず、開いた時の # も読まない (共有に操作列を使わないゲーム)。
  const useHash = config.hash !== false;
  const hash = link.hashKeeper(history, location);
  function keepHash(now) {
    if (useHash) hash.keep(linkCode(), now);
  }

  // hash を読む。記号 (#3mKq8ZtR...) か、読みやすい形 #<面>:<操作列>。読みやすい形の操作列は、そのままゲームに渡す
  // (例: 「128,0,0;212,2,-1」や「RRGDD」。読み方はゲームが決める)。録画や確認で手で書く時に使う。
  // 読めて操作があれば { theme: 面 (0 始まり), text: 操作列 }。記号の操作は「tick,番号,向き;…」にして渡す。
  function readHash() {
    const hash = decodeURIComponent(location.hash);
    const match = /^#(\d+):([-0-9A-Za-z,;]+)$/.exec(hash);
    if (match) return { theme: Math.max(0, Number(match[1]) - 1), text: match[2] };
    if (hash.length <= 1) return null;
    const found = link.decode(hash.slice(1));
    if (!found || found.actions.length === 0) return null;
    return { theme: Math.max(0, found.theme), text: found.actions.map((a) => a.join(",")).join(";") };
  }

  function open(found, record) {
    lent = found.text;
    exports.app_open(app, found.theme, record ? 1 : 0);
    lent = "";
  }

  window.addEventListener("hashchange", () => {
    if (recording || !useHash) return;
    const found = readHash();
    if (found && decodeURIComponent(location.hash) !== `#${hash.written}`) open(found, false);
  });

  // --- 入力 -------------------------------------------------------------

  // 画面の座標 (舞台の高さを 1000 とした単位)。
  function at(event) {
    const rect = stage.getBoundingClientRect();
    return [Math.round(((event.clientX - rect.left) / rect.height) * 1000), Math.round(((event.clientY - rect.top) / rect.height) * 1000)];
  }

  // 押した所のボタン (後に描いた物が上)。無ければ -1。
  function buttonAt(x, y) {
    for (let k = overlay.length - 1; k >= 0; k -= 1) {
      const it = overlay[k];
      if (it.button < 0) continue;
      if (it.clipW >= 0 && (it.clipW === 0 || it.clipH === 0 || x < it.clipX || y < it.clipY || x >= it.clipX + it.clipW || y >= it.clipY + it.clipH)) continue;
      if (it.kind === RECT && Math.abs(x - it.x) <= it.w / 2 && Math.abs(y - it.y) <= it.h / 2) return it.button;
      if (it.kind === TEXT && it.w > 0 && it.h > 0 && Math.abs(y - it.y) <= it.h / 2) {
        const left = it.align === 0 ? it.x : it.align === 2 ? it.x - it.w : it.x - it.w / 2;
        if (x >= left && x <= left + it.w) return it.button;
      }
    }
    return -1;
  }

  // ポインタを捕まえている間 (ロジックが知らせ capture で頼む) は、位置の代わりに動いた量 (look) を送り、
  // 押した所は舞台の真ん中として渡す。捕まえた・外れたは event の capture で知らせる。
  let captured = false;
  const middle = () => [Math.round(aspect / 2), 500];
  document.addEventListener("pointerlockchange", () => {
    captured = document.pointerLockElement === stage;
    send(EVENT.capture, captured ? 1 : 0);
  });
  const pointerKind = createPointerKind((query) => window.matchMedia(query), send);
  pointerKind.open();
  const touchSlots = createTouchSlots(8);
  const onSurface = (event) => captured || isStageSurface(event.target, stage, look.renderer.domElement, layer);
  stage.addEventListener("pointermove", watch.guard("pointermove", (event) => {
    if (!onSurface(event)) return;
    pointerKind.hear(event);
    if (!captured) {
      const [x, y] = at(event);
      send(EVENT.pointerMove, x, y, event.buttons !== 0 ? 1 : 0);
      if (event.pointerType === "touch") {
        const slot = touchSlots.slotOf(event.pointerId);
        if (slot >= 0) send(EVENT.touchMove, x, y, slot);
      }
      return;
    }
    const scale = 1000 / stage.getBoundingClientRect().height;
    send(EVENT.look, Math.round(event.movementX * scale), Math.round(event.movementY * scale));
  }));
  stage.addEventListener("pointerleave", () => send(EVENT.pointerLeave));
  const dragging = new Map();
  stage.addEventListener("pointerdown", watch.guard("pointerdown", (event) => {
    if (!onSurface(event)) return;
    if (event.button === 1) event.preventDefault();
    dragging.set(event.pointerId, event.button);
    if (event.isTrusted && !captured) stage.setPointerCapture(event.pointerId);
    sound.unlock();
    pointerKind.hear(event);
    if (captured) return send(EVENT.pointerDown, ...middle(), event.button);
    const [x, y] = at(event);
    send(EVENT.pointerMove, x, y, 1);
    const button = pressedButton(event.button, () => buttonAt(x, y));
    if (button >= 0) send(EVENT.button, button);
    else {
      send(EVENT.pointerDown, x, y, event.button);
      if (event.pointerType === "touch") {
        const slot = touchSlots.down(event.pointerId);
        if (slot >= 0) send(EVENT.touchDown, x, y, slot);
      }
    }
  }));
  function endDrag(event) {
    sound.unlock();
    const button = dragging.get(event.pointerId);
    const slot = touchSlots.up(event.pointerId);
    if (button === undefined && slot < 0) return;
    dragging.delete(event.pointerId);
    pointerKind.hear(event);
    const [x, y] = captured ? middle() : at(event);
    if (button !== undefined) send(EVENT.pointerUp, x, y, event.type === "pointerup" ? event.button : button);
    if (slot >= 0) send(EVENT.touchUp, x, y, slot);
  }
  stage.addEventListener("touchstart", sound.unlock, { passive: true });
  stage.addEventListener("touchend", sound.unlock, { passive: true });
  window.addEventListener("pointerup", watch.guard("pointerup", endDrag), true);
  stage.addEventListener("pointercancel", watch.guard("pointercancel", endDrag));
  stage.addEventListener("lostpointercapture", watch.guard("lostpointercapture", endDrag));
  function preventMiddleDefault(event) {
    if (event.button === 1 && onSurface(event)) event.preventDefault();
  }
  stage.addEventListener("mousedown", preventMiddleDefault);
  stage.addEventListener("auxclick", preventMiddleDefault);
  stage.addEventListener("contextmenu", (event) => {
    if (!onSurface(event)) return;
    event.preventDefault();
  });
  stage.addEventListener("wheel", (event) => {
    if (!onSurface(event)) return;
    event.preventDefault();
    const mode = event.deltaMode;
    const delta = event.deltaY * (mode === 2 ? stage.getBoundingClientRect().height : 1);
    const direction = Math.sign(delta);
    const amount = direction * Math.min(2147483647, Math.round(Math.abs(delta) * 1000));
    const unit = mode === 1 ? 1 : 2;
    send(EVENT.wheelDelta, direction, amount, unit);
    send(EVENT.wheel, direction, amount, unit);
  }, { passive: false });

  if (!preview) bindInputFocus(window, document, send);
  bindKeyboard({
    targetWindow: window,
    editor,
    takesKey: (event, isDown) => Boolean(devBridge?.takesKey(event, isDown)),
    isCaptured: () => captured,
    stage,
    canvas: look.renderer.domElement,
    layer,
    watch,
    unlock: sound.unlock,
    send,
    onRelease: () => {
      for (const button of dragging.values()) {
        send(EVENT.pointerUp, 0, 0, button);
      }
      dragging.clear();
      for (const slot of touchSlots.clear()) {
        send(EVENT.touchUp, 0, 0, slot);
      }
    },
  });

  // ゲームパッド (engine/kizu/engine/pads.kizu と同じ規則): 番号は Gamepad API の standard mapping、軸は -1000..1000
  // (下と右が +。中心の 200 は 0、50 ずつに丸める)。毎フレーム読み、変わった所だけを event にする。
  const PAD = { slots: 4, buttons: 17, axes: 4, deadZone: 200, step: 50 };
  const SWITCH2_PRO_BUTTONS = [0, 1, 2, 3, 12, 4, 13, 5, 14, 6, 15, 7, 11, 8, 10, 9, 16];
  const isSwitch2ProRaw = (pad) => Boolean(pad && pad.mapping !== "standard" && /057e.*2069|2069.*057e/i.test(pad.id ?? ""));
  function readPadButtons(pad) {
    if (!pad || !pad.connected) return 0;
    const raw = pad.buttons ?? [];
    const table = isSwitch2ProRaw(pad) ? SWITCH2_PRO_BUTTONS : null;
    let buttons = 0;
    for (let k = 0; k < PAD.buttons; k++) {
      if (raw[table ? table[k] : k]?.pressed) buttons |= 1 << k;
    }
    return buttons;
  }
  function readPadAxes(pad) {
    const a = pad?.axes ?? [];
    if (isSwitch2ProRaw(pad)) {
      return [...padStick(a[0] ?? 0, -(a[1] ?? 0)), ...padStick(a[2] ?? 0, -(a[3] ?? 0))];
    }
    return [...padStick(a[0] ?? 0, a[1] ?? 0), ...padStick(a[2] ?? 0, a[3] ?? 0)];
  }
  const pads = Array.from({ length: PAD.slots }, () => ({ connected: false, kind: 0, buttons: 0, axes: [0, 0, 0, 0] }));
  const padKind = (id) => (/xbox|xinput|045e/i.test(id) ? 1 : /dualshock|dualsense|playstation|054c/i.test(id) ? 2 : /switch|joy-con|nintendo|057e/i.test(id) ? 3 : 0);
  const padStep = (v) => {
    const c = Math.max(-1000, Math.min(1000, Math.round(v * 1000)));
    return Math.sign(c) * Math.floor((Math.abs(c) + PAD.step / 2) / PAD.step) * PAD.step;
  };
  const padStick = (x, y) => (x * x + y * y < (PAD.deadZone / 1000) ** 2 ? [0, 0] : [padStep(x), padStep(y)]);
  function pollPads(padMask = null) {
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let slot = 0; slot < PAD.slots; slot++) {
      const pad = list[slot];
      const was = pads[slot];
      if (!pad || !pad.connected) {
        if (!was.connected) continue;
        for (let k = 0; k < PAD.buttons; k++) if (was.buttons & (1 << k)) send(EVENT.padUp, k, slot);
        for (let k = 0; k < PAD.axes; k++) if (was.axes[k] !== 0) send(EVENT.padAxis, k, 0, slot);
        send(EVENT.padConnect, slot, 0, was.kind);
        pads[slot] = { connected: false, kind: was.kind, buttons: 0, axes: [0, 0, 0, 0] };
        continue;
      }
      if (!was.connected) {
        was.connected = true;
        was.kind = padKind(pad.id);
        rumble.used(slot);
        send(EVENT.padConnect, slot, 1, was.kind);
      }
      const masked = padMask?.maskedButtons?.[slot] ?? 0;
      const buttons = readPadButtons(pad) & ~masked;
      for (let k = 0; k < PAD.buttons; k++) {
        const bit = 1 << k;
        if (buttons & bit && !(was.buttons & bit)) {
          sound.unlock();
          rumble.used(slot);
          send(EVENT.padDown, k, slot);
        } else if (was.buttons & bit && !(buttons & bit)) send(EVENT.padUp, k, slot);
      }
      was.buttons = buttons;
      const axes = readPadAxes(pad);
      for (let k = 0; k < PAD.axes; k++) {
        if (axes[k] === was.axes[k]) continue;
        was.axes[k] = axes[k];
        if (axes[k] !== 0) rumble.used(slot);
        send(EVENT.padAxis, k, axes[k], slot);
      }
    }
  }

  // --- 毎フレーム -------------------------------------------------------

  let last = performance.now();
  // 今の日時 (UNIX 秒と UTC からのずれの分) を、秒が変わるたびに送る。録画・still・確かめでは送らない (結果を変えない)。
  let nowTold = -1;
  function tellNow() {
    const ms = Date.now();
    const seconds = Math.floor(ms / 1000);
    if (seconds === nowTold) return;
    nowTold = seconds;
    send(EVENT.now, seconds, -new Date(ms).getTimezoneOffset());
  }

  function tellMusic() {
    if (!musicWatched) return;
    const heard = sound.musicPosition();
    if (!heard && musicTold < 0) return;
    musicTold = !heard ? -1 : names.songs[song] === heard.name ? song : names.songs.indexOf(heard.name);
    send(EVENT.music, musicTold, heard?.ms ?? 0);
  }

  function gather() {
    http.drain();
    archive.drain();
    if (recording) return;
    followRatio();
    tellNow();
    pollPads();
    for (const s of pcm.pollStates()) send(EVENT_PCM_STATE, s.slot, s.positionMs, s.playing);
    tellMusic();
  }

  function finish(heard, now) {
    hear(heard);
    rumble.frame(heard);
    keepHash(now);
  }

  // 1 コマの中で投げても、次のコマは回す (エラーは console に出す)。
  function frame(now) {
    nextFrame(frame);
    watch.frame(performance.now());
    if (!pace.ready(now)) return;
    try {
      const micros = Math.round(Math.min(Math.max(now - last, 0), 100) * 1000);
      last = now;
      gather();
      step(micros);
      place(app);
      finish(paint(false, true), now);
      firstDrawn();
    } catch (error) {
      console.error("frame", error);
      watch.error("frame", error);
    }
  }

  async function openingFrame() {
    try {
      gather();
      step(0);
      place(app);
      aim(camera);
      await look.prepare((ready, all) => boot.progress.step("draw", ready, all + 1));
      last = performance.now();
      finish(paint(false), last);
      firstDrawn();
    } catch (error) {
      console.error("frame", error);
      watch.error("frame", error);
    }
    nextFrame(frame);
  }

  // --- 録画と確かめ -----------------------------------------------------

  // ?record=<名前>#<面>:<操作列> で開くと、通しの再生から結果のリプレイ 1 周までを 1 コマずつ描いて
  // tools/record.py に送り、mp4 にする。App は渡した経過時間だけで進むので、何度でも同じ動画になる。
  async function record(name) {
    await loadLater();
    recording = true;
    look.setSize(RECORD_WIDTH, RECORD_HEIGHT, 1);
    layer.width = RECORD_WIDTH;
    layer.height = RECORD_HEIGHT;
    overlayGen += 1;
    aspect = RECORD_ASPECT;
    send(EVENT.aspect, aspect);
    tellPixels(RECORD_WIDTH, RECORD_HEIGHT);
    const found = readHash();
    if (!found) throw new Error("record needs #<theme>:<actions>");
    open(found, true);
    firstDrawn();
    const frameBytes = RECORD_WIDTH * RECORD_HEIGHT * 4;
    const batchMax = Math.max(1, Math.min(8, Math.floor((16 * 1024 * 1024) / frameBytes)));
    const canvas = document.createElement("canvas");
    canvas.width = RECORD_WIDTH;
    canvas.height = RECORD_HEIGHT;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    const buffers = [new Uint8Array(frameBytes * batchMax), new Uint8Array(frameBytes * batchMax)];
    let cur = 0;
    let buffered = 0;
    let batchStart = 0;
    let inflight = Promise.resolve();
    const flush = () => {
      if (buffered === 0) return;
      const body = buffers[cur].subarray(0, buffered * frameBytes);
      const start = batchStart;
      const count = buffered;
      cur = 1 - cur;
      buffered = 0;
      inflight = inflight.then(async () => {
        const res = await fetch(`/frames?name=${name}&n=${start}&w=${RECORD_WIDTH}&h=${RECORD_HEIGHT}&count=${count}`, {
          method: "POST",
          body,
        });
        if (!res.ok) throw new Error(`frame upload failed: ${res.status}`);
      });
    };
    while (exports.app_done(app) === 0) {
      advance(RECORD_MICROS);
      let pixels;
      if (config.scene === false && !lightShown) {
        pixels = overlayContext().getImageData(0, 0, RECORD_WIDTH, RECORD_HEIGHT).data;
      } else {
        if (config.scene === false) g.clearRect(0, 0, RECORD_WIDTH, RECORD_HEIGHT);
        g.globalCompositeOperation = "source-over";
        if (config.scene !== false) g.drawImage(look.renderer.domElement, 0, 0, RECORD_WIDTH, RECORD_HEIGHT);
        g.drawImage(layer, 0, 0, RECORD_WIDTH, RECORD_HEIGHT);
        if (lightShown) {
          g.globalCompositeOperation = "lighter";
          g.drawImage(light, 0, 0, RECORD_WIDTH, RECORD_HEIGHT);
        }
        pixels = g.getImageData(0, 0, RECORD_WIDTH, RECORD_HEIGHT).data;
      }
      if (buffered === 0) batchStart = recordedFrames;
      buffers[cur].set(pixels, buffered * frameBytes);
      buffered += 1;
      recordedFrames += 1;
      if (buffered >= batchMax) {
        await inflight;
        flush();
      }
    }
    await inflight;
    flush();
    await inflight;
    await fetch(`/audio?name=${name}`, { method: "POST", body: JSON.stringify({ seconds: recordedFrames / 30, events: recordedSounds }) });
    await fetch(`/done?name=${name}`, { method: "POST" });
    document.title = `recorded ${name}`;
  }

  // ?at=<tick>&camera=<カメラ>#<面>:<操作列> で開くと、その tick の 1 コマだけを描いて止まる
  // (見た目の確認用。タブが裏にあっても描ける)。
  function still(tick, cameraMode) {
    const found = readHash() ?? { theme: 0, text: "" };
    lent = found.text;
    exports.app_still(app, found.theme, tick, cameraMode);
    lent = "";
    const loop = () => {
      advance(0);
      document.title = `still ${tick}`;
      firstDrawn();
      requestAnimationFrame(loop);
    };
    loop();
  }

  // ?verify#<面>:<操作列> で開くと、録画と同じ流れ (同じ大きさ・同じ経過時間) を画像を送らずに 2 回描き、コマごとの画素の
  // ハッシュを比べる。結果は document.title と window.verified ({ frames, differ: [コマの番号] }) に出す。録画が決定的かの確かめ用。
  async function verify() {
    await loadLater();
    recording = true;
    look.setSize(RECORD_WIDTH, RECORD_HEIGHT, 1);
    layer.width = RECORD_WIDTH;
    layer.height = RECORD_HEIGHT;
    const found = readHash();
    if (!found) throw new Error("verify needs #<theme>:<actions>");
    firstDrawn();
    const passes = [];
    const count = Math.max(Number(params.get("verify")) || 2, 2);
    for (let pass = 0; pass < count; pass += 1) {
      overlayGen += 1;
      const app$ = exports.app_new(0);
      exports.app_event(app$, EVENT.aspect, RECORD_ASPECT, 0, 0);
      exports.app_event(app$, EVENT.stagePixels, RECORD_WIDTH, RECORD_HEIGHT, 0);
      lent = found.text;
      exports.app_open(app$, found.theme, 1);
      lent = "";
      const hashes = [];
      while (exports.app_done(app$) === 0) {
        exports.app_frame(app$, RECORD_MICROS);
        emit(app$, true);
        const hashOf = (canvas) => {
          const copy = document.createElement("canvas");
          copy.width = RECORD_WIDTH;
          copy.height = RECORD_HEIGHT;
          const g$ = copy.getContext("2d");
          g$.drawImage(canvas, 0, 0, RECORD_WIDTH, RECORD_HEIGHT);
          const pixels = g$.getImageData(0, 0, RECORD_WIDTH, RECORD_HEIGHT).data;
          let hash = 2166136261;
          for (let i = 0; i < pixels.length; i += 1) hash = Math.imul(hash ^ pixels[i], 16777619);
          return hash >>> 0;
        };
        hashes.push(`${hashOf(look.renderer.domElement)}/${hashOf(layer)}${lightShown ? `+${hashOf(light)}` : ""}/${JSON.stringify(overlay).length}:${[...JSON.stringify(overlay)].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0}`);
      }
      passes.push(hashes);
    }
    // 最後の 2 回を比べる (1 回目は GPU の準備などが残るので、比べるのは同じ状態から描いた 2 回)。
    const a = passes[passes.length - 2];
    const b = passes[passes.length - 1];
    const differ = a.flatMap((hash, k) => (hash === b[k] ? [] : [k]));
    const parts = differ.map((k) => {
      const [x, y] = [a[k].split("/"), b[k].split("/")];
      return [k, x[0] !== y[0] ? "3d" : "", x[1] !== y[1] ? "2d" : "", x[2] !== y[2] ? "cmd" : ""].join(" ");
    });
    window.verified = { frames: passes.map((p) => p.length), differ, parts };
    document.title = `verified ${a.length}/${b.length} frames, ${differ.length} differ`;
  }

  if (params.has("at")) {
    resize();
    loadLater().then(() => still(Number(params.get("at")), Number(params.get("camera") ?? 1)));
  } else if (recordName) {
    record(recordName);
  } else if (params.has("verify")) {
    verify();
  } else if (params.has("dev")) {
    resize();
    const { startDev } = await import("./dev.js");
    devBridge = await startDev({
      name: config.name,
      params,
      nextFrame,
      getAspect: () => aspect,
      getPixels: () => [layer.width, layer.height],
      getLang: () => lang,
      getBootSave: () => ({ ...bootSave }),
      getFingerprint: () => (typeof exports.app_fingerprint === "function" ? exports.app_fingerprint(app) : null),
      resetAndBoot: async ({ aspect: sceneAspect, pixels: scenePixels, lang: sceneLang, save: sceneSave, open: sceneOpen } = {}) => {
        for (let s = 0; s < 8; s += 1) sound.loop(s, null, 0, 1);
        sound.music(null, "now", 0);
        song = -1;
        musicWatched = false;
        musicTold = -1;
        frames = 0;
        pixelsTold = [0, 0];
        pointerKind.forget();
        overlayGen += 1;
        lastCursor = "";
        cachedMemBuf = null;
        cachedI32 = null;
        archive.reset();
        if (sceneLang && available.has(sceneLang) && sceneLang !== lang) wearLanguage(sceneLang, await readLanguage(sceneLang));
        program = await instantiateProgram();
        exports = program.exports;
        app = exports.app_new(0);
        const bootAspect = Number.isInteger(sceneAspect) && sceneAspect > 0 ? sceneAspect : aspect;
        aspect = bootAspect;
        sendRaw(EVENT.aspect, bootAspect);
        sendRaw(EVENT.feature, featureBits());
        if (sceneSave && typeof sceneSave === "object") {
          for (const [slot, val] of Object.entries(sceneSave)) {
            const k = Number(slot);
            if (Number.isInteger(k) && Number.isInteger(val)) sendRaw(EVENT.load, k, val);
          }
        }
        sendRaw(EVENT.language, LANGUAGE[lang]);
        sendFontWidths();
        sendRaw(EVENT.fullscreen, document.fullscreenElement ? 1 : 0);
        tellMeshes();
        const pw = Array.isArray(scenePixels) && scenePixels[0] > 0 ? scenePixels[0] : layer.width;
        const ph = Array.isArray(scenePixels) && scenePixels[1] > 0 ? scenePixels[1] : layer.height;
        if (pw > 0 && ph > 0) tellPixels(pw, ph);
        if (sceneOpen && typeof exports.app_open === "function") open(sceneOpen, false);
      },
      sendRaw,
      stepApp: (micros) => {
        frames += 1;
        if (frames === 1) startupStep("first frame");
        archive.drain();
        try {
          exports.app_frame(app, micros);
        } catch (thrown) {
          reportCrash(thrown);
          throw thrown;
        }
      },
      emitFrame: ({ silent = false } = {}) => {
        if (!silent) return emit();
        snapshotting = true;
        try {
          return emit();
        } finally {
          snapshotting = false;
        }
      },
      finishLiveFrame: finish,
      pollHostPads: (mask) => pollPads(mask),
      readPadButtons: (pad) => readPadButtons(pad),
      drainLiveInputs: () => {
        http.drain();
        followRatio();
        for (const s of pcm.pollStates()) sendRaw(EVENT_PCM_STATE, s.slot, s.positionMs, s.playing);
        tellMusic();
      },
      markDrawn: () => firstDrawn(),
      watch,
    });
    window.kegaStarted = true;
    return { background: loadBackground(), firstFrame: drawn };
  } else {
    resize();
    const found = useHash ? readHash() : null;
    if (found) open(found, false);
    openingFrame();
    // 入力の handler を付け終えた印。touch の検査 (tools/touch_run.py・touch_webkit.cjs) はこれを待ってから触る。
    window.kegaStarted = true;
    // 始めに読む物 (first の音も) を読み終え、最初のコマを描いた印。ここから裏で読む物を読む。tools/verify.py の first_load は
    // kegaLater の URL を除いて読んだ量を数え、kegaLaterLoaded (読めなかった物の列) まで待つ。
    return { background: loadBackground(), firstFrame: drawn };
  }
}
