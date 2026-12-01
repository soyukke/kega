// App が headless (native)・browser (wasm)・Luau (Roblox 用) で同じに動くかを比べる。ブラウザも Roblox も使わない。
//
//   node tests/app.mjs <headless binary> <web/dist> <Luau のモジュールと driver.luau がある dir。kega.json の targets に roblox が無ければ "-">   (./kega test tilt が渡す)
//
// 台本 (経過時間と入力の列。形は headless の app を参照) を流し、フレームごとの段階・入力の数・指紋と、最後の回の入力と
// 盤面の指紋を比べる。最後のフレームの画面の文字は、Web (engine/web/overlay.js) と Roblox (engine/roblox/src/Text.luau) の
// 埋め方で日本語と英語にして比べる。遊びの筋 (持っていた玉の最多は上限を超えず、上手に遊ぶと増える、録画した回は
// headless で流した回と同じ、結果で最高を保存する、共有の記号で入力の列が戻る) も確かめる。

import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { loadWasm } from "../../../engine/tests/wasm.mjs";
import { fillText } from "../../../engine/web/overlay.js";
import * as link from "../../../engine/web/link.js";

const [headless, dist, luauDir] = process.argv.slice(2);
if (!headless || !dist || !luauDir) {
  console.error("usage: node tests/app.mjs <headless binary> <web/dist> <luau dir>");
  process.exit(2);
}

// engine の入力 (engine/kizu/engine/input.kizu) と、このゲームのボタンと段階 (src/game/app.kizu)。
const KEY = 1;
const BUTTON = 2;
const MOVE = 3;
const LOAD = 6;
const OPEN = 900;
const STILL = 901;
const BUTTON_RESTART = 1;
const BUTTON_REPLAY = 2;
const PHASE_RESULT = 3;
const NOTE_SAVE = 1001;
const FRAME = 16667;
const SLOW = 33333;
const KEYS = { up: 38, down: 40, left: 37, right: 39, space: 32 };
// 持っている玉の上限 (src/game/world.kizu の charge_max)。
const MAX = 20000;

const group = (frames, micros, ...events) => [frames, micros, ...events].join(",");
const key = (name) => group(1, FRAME, KEY, KEYS[name], 0, 0);
const move = (x, y, frames = 30) => group(frames, FRAME, MOVE, x, y, 0);

// 自動の遊び手 (headless の bot) が ×10 を狙って遊んだ回の入力の列 (玉が上限まで増えて盤が広がりきる)。
const botLog = execFileSync(headless, ["bot", "10"], { encoding: "utf8" }).split("\n")[0].trim();

const cases = [
  { name: "tilt with the pointer", inputs: "", script: [group(20, FRAME), move(1300, 300), move(500, 800), move(889, 200, 60), move(400, 400, 60), move(889, 560, 60)] },
  { name: "tilt with the keys, level, restart", inputs: "", script: [group(40, FRAME), key("up"), key("up"), key("left"), group(60, FRAME), key("space"), key("right"), group(60, FRAME), group(1, FRAME, KEY, 82, 0, 0), group(10, FRAME)] },
  { name: "open a link, record", inputs: botLog, script: [group(1, SLOW, OPEN, 0, 1, 0), group(2600, SLOW)], record: true },
  { name: "watch a link, result, replay, again", inputs: botLog, script: [group(1, SLOW, OPEN, 0, 0, 0), group(2500, SLOW), group(1, FRAME, BUTTON, BUTTON_REPLAY, 0, 0), group(120, FRAME), group(1, FRAME, BUTTON, BUTTON_RESTART, 0, 0), group(30, FRAME)] },
  { name: "still frames", inputs: botLog, script: [group(2, FRAME, STILL, 0, 600, 0), group(2, FRAME, STILL, 0, -1, 0)] },
];

// --- native と Luau -------------------------------------------------------

const nativeAsync = async (c) => (await execFileAsync(headless, ["app", c.script.join(";"), c.inputs], { encoding: "utf8", maxBuffer: 1 << 26 })).stdout.trim().split("\n");

// 最後に「--- overlay」の後へ、最後のフレームの画面の文字を Roblox の埋め方で日本語・英語の順に出す。
async function luauAsync(c) {
  const lines = (await execFileAsync("luau", ["-O2", "driver.luau", "-a", "app", c.script.join(";"), c.inputs || "-"], { cwd: luauDir, encoding: "utf8", maxBuffer: 1 << 26 })).stdout.split("\n");
  const cut = lines.indexOf("--- overlay");
  return { lines: lines.slice(0, cut), texts: lines.slice(cut + 1, -1) };
}

// --- wasm -----------------------------------------------------------------

let lent = new Uint8Array();
let overlay = null;
let notes = [];
let actions = [];
const entries = [];
const decoder = new TextDecoder();
const read = (host, pointer, length) => decoder.decode(host.readBytes(pointer, length));
const wasm = await loadWasm(dist, {
  give_text: (host, kp, kl, jp, jl, ep, el) => entries.push({ key: read(host, kp, kl), ja: read(host, jp, jl), en: read(host, ep, el) }),
  read_actions: (host, pointer) => host.writeBytes(pointer, lent),
  give_note: (host, kind, a, b, c) => notes.push([kind, a, b, c]),
  give_action: (host, tick, object, dir) => actions.push([tick, object, dir]),
  draw_overlay: (host, kind, k, x, y, w, h, rot, color, alpha, alpha2, line, line2, stroke, dash, align, text, name, a, b, c) => {
    if (overlay && kind === 4) overlay.push({ text, name, a, b, c });
  },
});
wasm.texts();
const byId = { ja: entries.map((e) => e.ja), en: entries.map((e) => e.en) };

function viaWasm(c) {
  const app = wasm.app_new(0);
  lent = new TextEncoder().encode(c.inputs);
  const out = [];
  for (const part of c.script) {
    const [frames, micros, ...events] = part.split(",").map(Number);
    for (let k = 0; k + 3 < events.length; k += 4) {
      const [kind, a, b, d] = events.slice(k, k + 4);
      if (kind === OPEN) wasm.app_open(app, a, b);
      else if (kind === STILL) wasm.app_still(app, a, b, 0);
      else wasm.app_event(app, kind, a, b, d);
    }
    for (let f = 0; f < frames; f += 1) {
      wasm.app_frame(app, micros);
      out.push(String(wasm.app_phase(app)), String(wasm.app_tick(app)), String(wasm.app_fingerprint(app)));
    }
  }
  actions = [];
  wasm.app_actions(app);
  out.push(String(actions.length), ...actions.flatMap(([tick, code]) => [String(tick), String(code)]), String(wasm.app_world(app)));
  overlay = [];
  wasm.app_emit(app);
  const texts = ["ja", "en"].flatMap((lang) => overlay.map((item) => fillText(byId[lang], item)));
  overlay = null;
  return { lines: out, texts, done: wasm.app_done(app) === 1, actions: [...actions] };
}

// --- 比べる ---------------------------------------------------------------

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(message);
};

const nativeTexts = execFileSync(headless, ["texts"], { encoding: "utf8" }).trim().split("\n");
const wasmTexts = entries.flatMap((e, id) => [String(id), e.key, e.ja, e.en]);
if (nativeTexts.join("\n") !== wasmTexts.join("\n")) fail("text tables differ between native and wasm");

// headless で入力の列を終わりまで流した結果: [決着, 撃った玉の数, 残りのチャージ, 持っていた玉の最多, 穴の数, 穴ごとの玉の数…, 指紋]。
const result = (log) => execFileSync(headless, [log], { encoding: "utf8" }).trim().split("\n");

let frames = 0;
const caseResults = await Promise.all(
  cases.map(async (c) => {
    const [n, l] = await Promise.all([nativeAsync(c), luauDir === "-" ? Promise.resolve(null) : luauAsync(c)]);
    return { c, n, l };
  }),
);
for (const { c, n, l } of caseResults) {
  const w = viaWasm(c);
  for (const [target, other] of [["wasm", w.lines], ...(l ? [["luau", l.lines]] : [])]) {
    const at = n.findIndex((line, k) => line !== other[k]);
    if (at >= 0 || other.length !== n.length) {
      const k = at >= 0 ? at : Math.min(n.length, other.length);
      fail(`${c.name}: ${target} differs at line ${k} (frame ${Math.floor(k / 3)}): native=${n[k]} ${target}=${other[k]}`);
    }
  }
  if (l && w.texts.join("\n") !== l.texts.join("\n")) {
    const k = w.texts.findIndex((text, i) => text !== l.texts[i]);
    fail(`${c.name}: screen text differs: web=${w.texts[k]} roblox=${l.texts[k]}`);
  }
  if (w.texts.some((text) => /undefined|\{|\}/.test(text))) fail(`${c.name}: unfilled screen text`);
  const count = c.script.reduce((sum, part) => sum + Number(part.split(",")[0]), 0) * 3;
  // 遊びの筋: 録画した回は、同じ入力の列を headless で流した回と同じ盤面で終わり、録画を終える。
  if (c.record) {
    if (n[count - 3] !== String(PHASE_RESULT)) fail(`${c.name}: does not reach the result (phase ${n[count - 3]})`);
    if (result(c.inputs).at(-1) !== n.at(-1)) fail(`${c.name}: board differs from headless`);
    if (!w.done) fail(`${c.name}: recording is not done`);
  }
  frames += count / 3;
  console.log(`app: ${c.name} (${Number(n[count])} inputs)`);
}

// 持っていた玉の最多は上限 (20000) を超えない。上手に遊ぶと玉が増えて盤が広がる。
{
  const [state, fired, charge, peak, holes, ...rest] = result(botLog);
  const sunk = rest.slice(0, Number(holes)).map(Number);
  if (state !== "finished") fail(`bot: ${state}`);
  if (Number(peak) > MAX) fail(`bot: peak ${peak} is over ${MAX}`);
  if (Number(peak) < 100) fail(`bot: the balls did not grow (peak ${peak})`);
  if (Number(holes) <= 10) fail(`bot: no holes were added (${holes})`);
  console.log(`app: the bot held up to ${peak} balls (fired ${fired}, ${holes} holes, sunk ${sunk.join(" ")})`);
}

// 保存の知らせ: 終わって最高を超えた時だけ (場所 0、値は持っていた玉の最多)。傾けないで遊ぶ。
{
  const saves = (best) => {
    const app = wasm.app_new(0);
    notes = [];
    if (best >= 0) wasm.app_event(app, LOAD, 0, best, 0);
    for (let f = 0; f < 6000 && wasm.app_phase(app) !== PHASE_RESULT; f += 1) {
      wasm.app_frame(app, SLOW);
      wasm.app_emit(app);
    }
    return notes.filter((n) => n[0] === NOTE_SAVE).map((n) => n.join(",")).join(";");
  };
  const [, , , peak] = result("");
  if (saves(-1) !== `${NOTE_SAVE},0,${peak},0`) fail(`saves on the first result: ${saves(-1)} (expect ${peak} balls)`);
  if (saves(Number(peak)) !== "") fail(`saves without a better record: ${saves(Number(peak))}`);
}

// 共有の記号: 矢印キーで傾けた入力の列が、記号にして読み戻しても同じ。
{
  const app = wasm.app_new(0);
  for (const [name, wait] of [["up", 30], ["left", 45], ["left", 20], ["space", 40]]) {
    wasm.app_event(app, KEY, KEYS[name], 0, 0);
    for (let f = 0; f < wait; f += 1) wasm.app_frame(app, FRAME);
  }
  actions = [];
  const level = wasm.app_actions(app);
  const decoded = link.decode(link.encode(level, actions));
  if (actions.length !== 4 || JSON.stringify(decoded?.actions) !== JSON.stringify(actions)) fail(`link: ${JSON.stringify(actions)} → ${JSON.stringify(decoded)}`);
}

console.log(`app: ${cases.length} scripts, ${frames} frames`);
process.exit(failures === 0 ? 0 : 1);
