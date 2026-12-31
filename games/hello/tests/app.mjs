// App が headless (native)・browser (wasm)・Luau (Roblox 用) で同じに動くかを比べる。ブラウザも Roblox も使わない。
//
//   node tests/app.mjs <headless binary> <web/dist> <Luau のモジュールと driver.luau がある dir。kega.json の targets に roblox が無ければ "-">   (./kega test hello が渡す)
//
// 台本 (経過時間と入力の列。形は headless の app を参照) を流し、フレームごとの段階・入力の数・指紋と、最後の回の入力と
// 盤面の指紋を比べる。最後のフレームの画面の文字は、Web (engine/web/overlay.js) と Roblox (engine/roblox/src/Text.luau) の
// 埋め方で日本語と英語にして比べる。遊びの筋 (怪我が無いと病院に断られる、入院すると最少の歩数を保存する、リンクの形) も確かめる。
// 新しいゲームでは、cases と「遊びの筋」をそのゲームに合わせて書き換える。

import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadWasm } from "../../../engine/tests/wasm.mjs";
import { checkHashRate } from "../../../engine/tests/hash.mjs";
import { checkWebSave, savedSlots } from "../../../engine/tests/save.mjs";
import { fillText } from "../../../engine/web/overlay.js";

const [headless, dist, luauDir] = process.argv.slice(2);
if (!headless || !dist || !luauDir) {
  console.error("usage: node tests/app.mjs <headless binary> <web/dist> <luau dir>");
  process.exit(2);
}

// engine の入力 (engine/kizu/engine/input.kizu) と、このゲームのボタン (src/game/app.kizu)。
const KEY = 1;
const BUTTON = 2;
const LOAD = 6;
const STAGE_PIXELS = 36;
const OPEN = 900;
const STILL = 901;
const BUTTON_RESTART = 1;
const BUTTON_REPLAY = 2;
const NOTE_SAVE = 1001;
const FRAME = 16667;
const KEYS = { U: 38, D: 40, L: 37, R: 39 };
// 病院までの最短の道 (15 歩)。怪我が無いと断られるので、最短の解は始めに 1 回壁 (盤面の外) にぶつかる。
const PATH = "RRDDRRUURRRDDDD";
const SOLUTION = `L${PATH}`;
const STEPS = PATH.length;

const group = (frames, micros, ...events) => [frames, micros, ...events].join(",");
const typed = (inputs) => [...inputs].map((ch) => group(1, FRAME, KEY, KEYS[ch], 0, 0));
// タイトルの「はじめる」(最初にフォーカスがある) を Enter で押して遊び始める。
const ENTER = 13;
const ESCAPE = 27;
const START = group(1, FRAME, KEY, ENTER, 0, 0);

const cases = [
  { name: "no bruise, turned away at the hospital", inputs: "", script: [START, ...typed(PATH), group(5, FRAME)], expect: { inputs: PATH, cleared: false }, say: "どこも悪くないですね" },
  { name: "ouch", inputs: "", script: [START, ...typed("L"), group(5, FRAME)], expect: { inputs: "L", cleared: false }, say: "いてっ" },
  { name: "bump, then get admitted", inputs: "", script: [START, ...typed(SOLUTION), group(30, FRAME)], expect: { inputs: SOLUTION, cleared: true }, say: "" },
  // 舞台を描く画素が途中で変わっても (受けないゲームなので) 上と同じ流れになる。
  { name: "stage pixels change, same play", inputs: "", script: [group(1, FRAME, STAGE_PIXELS, 2560, 1440, 0, KEY, ENTER, 0, 0), ...typed(SOLUTION.slice(0, 5)), group(1, FRAME, STAGE_PIXELS, 1920, 1080, 0, KEY, KEYS[SOLUTION[5]], 0, 0), ...typed(SOLUTION.slice(6)), group(30, FRAME)], expect: { inputs: SOLUTION, cleared: true }, same: "bump, then get admitted" },
  { name: "bump into walls, restart", inputs: "", script: [START, ...typed("DRUL"), group(1, FRAME, KEY, 82, 0, 0), group(2, FRAME), group(1, FRAME, BUTTON, BUTTON_RESTART, 0, 0), group(2, FRAME)], expect: { inputs: "", cleared: false } },
  { name: "replay", inputs: "", script: [group(1, FRAME, LOAD, 0, 20, 0), START, ...typed(SOLUTION), group(1, FRAME, BUTTON, BUTTON_REPLAY, 0, 0), group(150, 33333)], expect: { inputs: SOLUTION, cleared: true } },
  { name: "open a link, record", inputs: SOLUTION, script: [group(1, 33333, OPEN, 0, 1, 0), group(210, 33333)], expect: { inputs: SOLUTION, cleared: true, done: true } },
  { name: "menus: settings, music, pause", inputs: "", script: [group(1, FRAME, KEY, KEYS.D, 0, 0), START, group(1, FRAME, KEY, KEYS.D, 0, 0), group(1, FRAME, KEY, KEYS.D, 0, 0), group(1, FRAME, KEY, KEYS.L, 0, 0), group(1, FRAME, KEY, ESCAPE, 0, 0), group(1, FRAME, KEY, KEYS.U, 0, 0), START, ...typed("R"), group(1, FRAME, KEY, ESCAPE, 0, 0), group(3, FRAME)], expect: { inputs: "R", cleared: false } },
  { name: "still frames", inputs: SOLUTION, script: [group(2, FRAME, STILL, 0, 4, 0), group(2, FRAME, STILL, 0, -1, 0)] },
];

// --- native と Luau -------------------------------------------------------

const nativeAsync = async (c) => (await execFileAsync(headless, ["app", c.script.join(";"), c.inputs], { encoding: "utf8" })).stdout.trim().split("\n");

// 最後に「--- overlay」の後へ、最後のフレームの画面の文字を Roblox の埋め方で日本語・英語の順に出す。
async function luauAsync(c) {
  const lines = (await execFileAsync("luau", ["-O2", "driver.luau", "-a", "app", c.script.join(";"), c.inputs || "-"], { cwd: luauDir, encoding: "utf8" })).stdout.split("\n");
  const cut = lines.indexOf("--- overlay");
  return { lines: lines.slice(0, cut), texts: lines.slice(cut + 1, -1) };
}

// --- wasm -----------------------------------------------------------------

let lent = new Uint8Array();
let overlay = null;
let notes = [];
let linkText = null;
const entries = [];
const decoder = new TextDecoder();
const read = (host, pointer, length) => decoder.decode(host.readBytes(pointer, length));
const wasm = await loadWasm(dist, {
  give_text: (host, kp, kl, jp, jl, ep, el) => entries.push({ key: read(host, kp, kl), ja: read(host, jp, jl), en: read(host, ep, el) }),
  read_actions: (host, pointer) => host.writeBytes(pointer, lent),
  give_note: (host, kind, a, b, c) => notes.push([kind, a, b, c]),
  give_link: (host, pointer, length) => {
    linkText = read(host, pointer, length);
  },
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
  wasm.app_link(app);
  out.push(String(linkText.length), ...[...linkText].map((ch) => String("UDLR".indexOf(ch))), String(wasm.app_world(app)));
  overlay = [];
  wasm.app_emit(app);
  const texts = ["ja", "en"].flatMap((lang) => overlay.map((item) => fillText(byId[lang], item)));
  overlay = null;
  return { lines: out, texts, done: wasm.app_done(app) === 1 };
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

let frames = 0;
const nativeOf = new Map();
const caseResults = await Promise.all(
  cases.map(async (c) => {
    const [n, l] = await Promise.all([nativeAsync(c), luauDir === "-" ? Promise.resolve(null) : luauAsync(c)]);
    return { c, n, l };
  }),
);
for (const { c, n, l } of caseResults) {
  nativeOf.set(c.name, n);
  if (c.same) {
    const base = nativeOf.get(c.same);
    if (n.join("\n") !== base.join("\n")) fail(`${c.name}: differs from "${c.same}"`);
  }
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
  const said = ["いてっ", "どこも悪くないですね"].filter((line) => w.texts.includes(line));
  if (c.say !== undefined && said.join() !== c.say) fail(`${c.name}: says "${said.join()}" (expect "${c.say}")`);
  // 遊びの筋: 最後の回の入力と、その入力を headless で流した盤面が同じか。
  const count = c.script.reduce((sum, part) => sum + Number(part.split(",")[0]), 0) * 3;
  const inputs = n.slice(count + 1, count + 1 + Number(n[count])).map((k) => "UDLR"[Number(k)]).join("");
  if (c.expect) {
    if (inputs !== c.expect.inputs) fail(`${c.name}: inputs ${inputs} (expect ${c.expect.inputs})`);
    const result = execFileSync(headless, [inputs], { encoding: "utf8" }).trim().split("\n");
    if (result[result.length - 1] !== n[n.length - 1]) fail(`${c.name}: board differs from headless ${inputs}`);
    if ((result[0] === "cleared") !== c.expect.cleared) fail(`${c.name}: ${result[0]} (expect cleared=${c.expect.cleared})`);
    if (c.expect.done && !w.done) fail(`${c.name}: recording is not done`);
  }
  frames += count / 3;
  console.log(`app: ${c.name} (${inputs.length} inputs)`);
}

// 保存の知らせ: 入院した時、最少の歩数を縮めた時だけ (場所 0、値は歩数)。
{
  const saves = (best) => {
    const app = wasm.app_new(0);
    wasm.app_event(app, KEY, ENTER, 0, 0);
    notes = [];
    if (best > 0) wasm.app_event(app, LOAD, 0, best, 0);
    for (const ch of SOLUTION) {
      wasm.app_event(app, KEY, KEYS[ch], 0, 0);
      wasm.app_frame(app, FRAME);
      wasm.app_emit(app);
    }
    return notes.filter((n) => n[0] === NOTE_SAVE).map((n) => n.join(",")).join(";");
  };
  if (saves(0) !== `${NOTE_SAVE},0,${STEPS},0`) fail(`saves on the first clear: ${saves(0)}`);
  if (saves(STEPS) !== "") fail(`saves without a better record: ${saves(STEPS)}`);
}

// 設定: BGM を 1 段下げると場所 1 に 90 を保存し、終了の機能が無ければ終了の確認に入れない。
{
  const app = wasm.app_new(0);
  notes = [];
  for (const key of [KEYS.D, ENTER, KEYS.D, KEYS.D, KEYS.L]) wasm.app_event(app, KEY, key, 0, 0);
  wasm.app_frame(app, FRAME);
  wasm.app_emit(app);
  const saved = notes.filter((n) => n[0] === NOTE_SAVE).map((n) => n.join(",")).join(";");
  if (saved !== `${NOTE_SAVE},1,90,0`) fail(`settings save the music volume: ${saved}`);
  // 同じフレームの再送 (app_snapshot を含む) や無操作フレームでワンショットの知らせが再送されない。
  notes = [];
  wasm.app_snapshot(app, 1);
  wasm.app_emit(app);
  wasm.app_snapshot(app, 0);
  wasm.app_emit(app);
  for (let f = 0; f < 5; f += 1) {
    wasm.app_frame(app, FRAME);
    wasm.app_emit(app);
  }
  if (notes.length !== 0) fail(`notes re-emitted on snapshot or idle frames: ${JSON.stringify(notes)}`);
}

// URL の hash の操作列 (#1:<UDLR の文字>)。
{
  const app = wasm.app_new(0);
  wasm.app_event(app, KEY, ENTER, 0, 0);
  for (const ch of "DDR") wasm.app_event(app, KEY, KEYS[ch], 0, 0);
  wasm.app_frame(app, FRAME);
  const level = wasm.app_link(app);
  if (`${level + 1}:${linkText}` !== "1:DDR") fail(`link ${level + 1}:${linkText} (expect 1:DDR)`);
}

// URL の # を書く回数が Safari の上限を超えない (engine)。
for (const problem of checkHashRate()) fail(problem);

// Web の保存 (engine の save.js): 読み込み・書き込み結果・失敗時の巻き戻しと再試行。
for (const problem of checkWebSave()) fail(problem);

// Mac・Windows の保存 (engine の saves): 書いて開き直すと同じ値が返り、同じ場所は上書きする。
{
  const dir = mkdtempSync(join(tmpdir(), "kega-saves-"));
  const save = (slot, value) => execFileSync(headless, ["saves", dir, `${slot}`, `${value}`], { encoding: "utf8" }).trim();
  save(0, 12);
  save(3, -5);
  save(0, 9);
  const back = save(1, 1);
  if (back !== "0\n9\n3\n-5") fail(`saves: ${JSON.stringify(back)} (expect 0 9 / 3 -5)`);
  const file = join(dir, "save.dat");
  const bytes = readFileSync(file);
  if (bytes.subarray(0, 4).toString() !== "KSAV" || savedSlots(file) !== '{"0":9,"1":1,"3":-5}') fail(`saves: file ${savedSlots(file)}`);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(file, bytes);
  const recovered = save(1, 2);
  if (recovered !== "0\n9\n3\n-5") fail(`saves: damaged file ${JSON.stringify(recovered)} (expect the backup)`);
  rmSync(dir, { recursive: true, force: true });
}

// 保存の結果イベント (event_save_result): 成功・読み取り専用・ファイル衝突・失敗時の巻き戻しと再試行・作成不能からの回復。
{
  const root = mkdtempSync(join(tmpdir(), "kega-save-res-"));
  const writable = join(root, "ok");
  const ok = execFileSync(headless, ["saves-result", writable, "5,100,6,200"], { encoding: "utf8" }).trim().split("\n").join(" ");
  if (ok !== "0 5 2") fail(`saves-result ok: ${ok} (expect 0 5 2)`);

  const ro = join(root, "ro");
  mkdirSync(ro);
  chmodSync(ro, 0o555);
  try {
    const failedRo = execFileSync(headless, ["saves-result", ro, "5,100"], { encoding: "utf8" }).trim().split("\n").join(" ");
    if (failedRo !== "1 5 1") fail(`saves-result readonly: ${failedRo} (expect 1 5 1)`);
  } finally {
    chmodSync(ro, 0o755);
  }

  const conflict = join(root, "file");
  writeFileSync(conflict, "x");
  const failedConflict = execFileSync(headless, ["saves-result", conflict, "3,2"], { encoding: "utf8" }).trim().split("\n").join(" ");
  if (failedConflict !== "1 3 1") fail(`saves-result conflict: ${failedConflict} (expect 1 3 1)`);

  const retryDir = join(root, "retry");
  mkdirSync(retryDir);
  writeFileSync(join(retryDir, "save.txt"), "1 10\n");
  const blocker = join(retryDir, "save.dat.new");
  const moved = join(root, "moved-blocker");
  mkdirSync(blocker);
  const retried = execFileSync(headless, ["saves-retry", retryDir, blocker, moved], { encoding: "utf8" }).trim().split("\n").join(" ");
  if (retried !== "1 1 2 0 3 1") fail(`saves-retry: ${retried} (expect 1 1 2 0 3 1)`);
  const retrySaved = savedSlots(join(retryDir, "save.dat"));
  if (retrySaved !== '{"1":10,"3":300}') fail(`saves-retry file: ${retrySaved} (expect 1 10 / 3 300)`);

  const parent = join(root, "missing");
  writeFileSync(parent, "blocker");
  const sub = join(parent, "sub");
  const recovered = execFileSync(headless, ["saves-recover", parent, sub], { encoding: "utf8" }).trim().split("\n").join(" ");
  if (recovered !== "1 5 1 0 5 1") fail(`saves-recover: ${recovered} (expect 1 5 1 0 5 1)`);
  const recoveredSaved = savedSlots(join(sub, "save.dat"));
  if (recoveredSaved !== '{"5":77}') fail(`saves-recover file: ${recoveredSaved} (expect 5 77)`);

  const deepSub = join(root, "deep", "nested", "game");
  const deepOk = execFileSync(headless, ["saves-result", deepSub, "7", "123"], { encoding: "utf8" }).trim().split("\n").join(" ");
  if (deepOk !== "0 7 1") fail(`saves-deep: ${deepOk} (expect 0 7 1)`);

  rmSync(root, { recursive: true, force: true });
}

// 外部 URL の検証 (kizu の urls.kizu と native の拒否確認) と browser export。
{
  const got = execFileSync(headless, ["url-check"], { encoding: "utf8" }).trim();
  if (got !== "ok") fail(`url-check: ${JSON.stringify(got)} (expect "ok")`);
  if (typeof wasm.urls !== "function") fail("wasm: missing urls export");
  wasm.urls();
}

// 場所の全部 (8192) を 1 フレームで書いて開き直すと全部の値が返り、前の形のファイルもそのまま読める。
{
  const dir = mkdtempSync(join(tmpdir(), "kega-saves-"));
  const same = execFileSync(headless, ["saves-full", dir], { encoding: "utf8" }).trim();
  if (same !== "8192") fail(`saves-full: ${same} (expect 8192)`);
  const plain = join(dir, "plain");
  mkdirSync(plain);
  writeFileSync(join(plain, "save.txt"), "7 -3\n1023 2147483647\n");
  const old = execFileSync(headless, ["saves", plain, "8191", "1"], { encoding: "utf8" }).trim();
  if (old !== "7\n-3\n1023\n2147483647") fail(`saves: old file ${JSON.stringify(old)}`);
  const moved = savedSlots(join(plain, "save.dat"));
  if (moved !== '{"7":-3,"1023":2147483647,"8191":1}') fail(`saves: moved file ${moved}`);
  rmSync(dir, { recursive: true, force: true });
}

// Windows の Raw Input のパッド: 機種ごとのレポートが標準の並びのボタンと軸になる。
{
  const fill = (length, values) => Array.from({ length }, (_, k) => values[k] ?? 0);
  const center = [128, 128, 128, 128];
  const cases = [
    ["DualSense USB", 1356, 3302, fill(64, [1, 255, 0, ...center.slice(2), 0, 0, 0, 0x20, 1, 1]), "true 69649 1000 -1000 0 0"],
    ["DualSense Bluetooth", 1356, 3302, fill(78, [49, 0, ...center, 0, 0, 0, 0x48, 2]), "true 34 0 0 0 0"],
    ["DualSense simple", 1356, 3302, fill(10, [1, ...center, 0x88]), "true 8 0 0 0 0"],
    ["DualShock 4 USB", 1356, 1476, fill(64, [1, ...center, 0x18, 0x20]), "true 516 0 0 0 0"],
    ["DualShock 4 Bluetooth", 1356, 1476, fill(78, [17, 0, 0, ...center, 0x28, 0x10]), "true 257 0 0 0 0"],
    ["Switch Pro", 1406, 8201, fill(12, [63, 2, 2, 8, 0, 128, 0, 128, 0, 128, 0, 128]), "true 514 0 0 0 0"],
    ["Switch Pro standard 0x30", 1406, 8201, fill(64, [48, 0, 128, 8, 2, 2, 0, 8, 128, 0, 8, 128]), "true 4610 0 0 0 0"],
    ["Switch 2 Pro at rest (captured)", 1406, 8297, fill(64, [5, 253, 117, 9, 0, 0, 0, 0, 0, 0, 0, 175, 23, 135, 0, 105, 130]), "true 0 -54 -75 170 -25"],
    ["Switch 2 Pro USB 0x09 at rest (captured)", 1406, 8297, fill(64, [9, 134, 32, 0, 0, 0, 142, 151, 137, 1, 217, 130, 56]), "true 0 -76 -102 171 -30"],
    ["other report", 1356, 3302, fill(64, [9]), "false 0 0 0 0 0"],
  ];
  for (const [name, vendor, product, bytes, expect] of cases) {
    const got = execFileSync(headless, ["pad-report", `${vendor},${product},${bytes.length}`, bytes.join(",")], { encoding: "utf8" }).trim().split("\n").join(" ");
    if (got !== expect) fail(`pad report ${name}: ${got} (expect ${expect})`);
  }
}

// パニックの内容と直前のフレームが crash.log に残り、次に起動しても前の記録は crash-previous.log に残る。
{
  const dir = mkdtempSync(join(tmpdir(), "kega-crash-"));
  const crash = (frames) => spawnSync(headless, ["crash", dir, `${frames}`], { encoding: "utf8" });
  if (crash(120).status === 0) fail("crash: the panic did not stop the program");
  const log = readFileSync(join(dir, "crash.log"), "utf8");
  if (!log.startsWith("frame 000000000120\n") || !log.includes("index out of bounds")) fail(`crash.log: ${JSON.stringify(log)}`);
  if (!readFileSync(join(dir, "startup.log"), "utf8").includes(" ms start\n")) fail("startup.log: no start step");
  crash(7);
  if (!readFileSync(join(dir, "crash-previous.log"), "utf8").startsWith("frame 000000000120\n")) fail("crash-previous.log: the earlier crash is gone");
  if (!readFileSync(join(dir, "crash.log"), "utf8").startsWith("frame 000000000007\n")) fail("crash.log: not the latest crash");
  rmSync(dir, { recursive: true, force: true });
}

// 判断の全組と、でたらめな入力の毎手の不変条件。
for (const [at, line, lines] of execFileSync(headless, ["checks"], { encoding: "utf8" }).split("\n").map((line, at, lines) => [at, line, lines])) {
  if (line === "broken") fail(`checks: ${lines[at + 1]} (${lines[at + 2]})`);
}

console.log(`app: ${cases.length} scripts, ${frames} frames`);
process.exit(failures === 0 ? 0 : 1);
