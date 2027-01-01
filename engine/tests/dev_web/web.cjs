// ?dev 開発シェルの E2E 検証 (実ブラウザ Chrome):
// 1. 通常 URL (/?mute=1) では #kega-dev / window.kegaDev が存在せず /__kega_dev や dev.js を一切要求しない。
// 2. ?dev で scenes.json の場面一覧が表示され、選択→高速シークで決定的な fingerprint が一致する。
// 3. シーク後にキーボード入力で操作を引き継ぎ、ゲームが進行し diverged=true になる。
// 4. ブックマーク保存で dev/bookmarks/*.play と dev/scenes.json が更新され、再読込で同一 fingerprint を再現する。
// 5. ソース変更で kega dev が wasm を再ビルドして SSE reload を送り、自動リロード後に直前の場面＋シーク位置へ自動復帰する。
const { launchChromium } = require("../../../tools/browser.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const gameDir = process.argv[2];
const repoRoot = process.argv[3];
if (!gameDir || !repoRoot) throw new Error("usage: node web.cjs <gameDir> <repoRoot>");

function startDevServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "python3",
      [path.join(repoRoot, "tools/dev.py"), gameDir, "--port", "0", "--poll-ms", "100"],
      {
        cwd: repoRoot,
        env: { ...process.env, KEGA_DEV_QUIET: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`dev.py startup timed out:\n${out}\n${err}`));
    }, 15000);
    child.stdout.on("data", (chunk) => {
      out += chunk.toString();
      const match = /http:\/\/localhost:(\d+)\/\?dev/.exec(out);
      if (match) {
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]) });
      }
    });
    child.stderr.on("data", (chunk) => {
      err += chunk.toString();
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`dev.py exited early (${code}):\n${out}\n${err}`));
    });
  });
}

async function main() {
  const { child, port } = await startDevServer();
  const baseUrl = `http://localhost:${port}`;
  const browser = await launchChromium({ args: ["--mute-audio"] });
  const errors = [];
  try {
    // 1. 通常 URL (非 ?dev): オーバーレイも余計な通信も一切無し。
    const normalCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const normalPage = await normalCtx.newPage();
    const devRequests = [];
    normalPage.on("pageerror", (e) => errors.push(`normal pageerror: ${e}`));
    normalPage.on("request", (req) => {
      const url = req.url();
      if (url.includes("/__kega_dev") || url.includes("/dev.js") || url.includes("dev-recording.js")) {
        devRequests.push(url);
      }
    });
    await normalPage.goto(`${baseUrl}/?mute=1&timer=1`);
    await normalPage.waitForFunction(() => window.kegaStarted === true, null, { timeout: 30000 });
    await normalPage.waitForTimeout(300);
    const normalCheck = await normalPage.evaluate(() => ({
      hasPanel: Boolean(document.querySelector("#kega-dev")),
      hasApi: typeof window.kegaDev !== "undefined",
    }));
    assert.equal(normalCheck.hasPanel, false, "normal mode must not mount #kega-dev");
    assert.equal(normalCheck.hasApi, false, "normal mode must not expose window.kegaDev");
    assert.deepEqual(devRequests, [], `normal mode made dev requests: ${devRequests.join(", ")}`);
    await normalCtx.close();

    // 指の端末: App を作り直すたびに、次に触った時の event_pointer_kind (23) が届いて記録に残る。
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phonePage = await phoneCtx.newPage();
    phonePage.on("pageerror", (e) => errors.push(`phone pageerror: ${e}`));
    await phonePage.goto(`${baseUrl}/?dev&mute=1`);
    for (let round = 0; round < 2; round += 1) {
      await phonePage.waitForFunction(() => window.kegaDev?.getState?.().frame >= 3, null, { timeout: 30000 });
      const box = await phonePage.locator("#stage").boundingBox();
      await phonePage.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await phonePage.waitForFunction(() => /^event 4 /m.test(window.kegaDev.exportRecording()) || /^event 2 /m.test(window.kegaDev.exportRecording()), null, { timeout: 5000 });
      const kinds = await phonePage.evaluate(() => window.kegaDev.exportRecording().split("\n").filter((line) => line.startsWith("event 23 ")));
      assert.deepEqual(kinds, ["event 23 1 0 0"], `phone round ${round}: a new App must be told the finger once`);
      await phonePage.evaluate(() => window.kegaDev.blank({ pauseAfter: false }));
    }
    await phoneCtx.close();

    // 2. ?dev モード (実 requestAnimationFrame): シーン一覧・クリック後のキーボード操作・シーク決定性・操作引き継ぎ・ブックマーク・ホットリロード復帰。
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`dev pageerror: ${e}`));

    await page.goto(`${baseUrl}/?dev&mute=1`);
    await page.waitForFunction(() => window.kegaDev?.getState?.().ready === true, null, { timeout: 30000 });
    await page.waitForFunction(() => window.kegaDev.getState().frame >= 3, null, { timeout: 10000 });

    const initial = await page.evaluate(() => window.kegaDev.getState());
    assert.equal(initial.connected, true, "dev shell must connect to dev server");
    assert.ok(initial.scenes.some((s) => s.id === "play-start"), "play-start preset missing");
    assert.ok(initial.scenes.some((s) => s.id === "hurt-bump"), "hurt-bump preset missing");

    // シーク決定性: hurt-bump 読込 -> frame 0 へ巻き戻し -> frame 36 へ再シークで fingerprint が完全一致すること。
    const fp1 = await page.evaluate(async () => {
      await window.kegaDev.selectScene("hurt-bump", { pauseAfter: true });
      return { state: window.kegaDev.getState(), fp: window.kegaDev.fingerprint() };
    });
    assert.equal(fp1.state.sceneId, "hurt-bump");
    assert.equal(fp1.state.frame, 36);
    assert.ok(Number.isInteger(fp1.fp), "fingerprint must be an integer");

    const fp2 = await page.evaluate(async () => {
      await window.kegaDev.seek(0, { pauseAfter: true });
      const atZero = window.kegaDev.fingerprint();
      await window.kegaDev.seek(36, { pauseAfter: true });
      return { atZero, fp: window.kegaDev.fingerprint() };
    });
    assert.notEqual(fp2.atZero, fp1.fp, "frame 0 and frame 36 should differ");
    assert.equal(fp2.fp, fp1.fp, "rewind + fast-forward seek must be bit-exact deterministic");

    // 操作引き継ぎ: UI のシーンボタンをクリックして再生状態にし、キャンバスをクリックせずに ArrowRight で操作引き継ぎできること。
    await page.click('.kd-scene:has-text("Start Play")');
    await page.waitForFunction(
      () => window.kegaDev.getState().sceneId === "play-start" && window.kegaDev.getState().paused === false,
      null,
      { timeout: 10000 },
    );
    const beforeTakeover = await page.evaluate(() => ({
      fp: window.kegaDev.fingerprint(),
      state: window.kegaDev.getState(),
    }));
    assert.equal(beforeTakeover.state.sceneId, "play-start");
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => window.kegaDev.getState().diverged === true, null, { timeout: 10000 });
    await page.waitForFunction((f0) => window.kegaDev.getState().frame >= f0 + 6, beforeTakeover.state.frame, { timeout: 10000 });
    const afterTakeover = await page.evaluate(() => {
      window.kegaDev.setPaused(true);
      return { fp: window.kegaDev.fingerprint(), state: window.kegaDev.getState() };
    });
    assert.equal(afterTakeover.state.diverged, true);
    assert.notEqual(afterTakeover.fp, beforeTakeover.fp, "live keyboard input after seek must change game state");

    // ブックマーク保存 -> dev/bookmarks/*.play 生成 & 再読み込みで同じ fingerprint を完全再現すること。
    const savedBm = await page.evaluate(async () => {
      return await window.kegaDev.saveBookmark({ name: "Takeover Check", note: "verify determinism" });
    });
    assert.equal(savedBm.ok, true, "bookmark save failed");
    assert.ok(fs.existsSync(path.join(gameDir, savedBm.path)), `saved bookmark file missing: ${savedBm.path}`);

    const replayedBm = await page.evaluate(async (id) => {
      await window.kegaDev.blank({ pauseAfter: true });
      await window.kegaDev.selectScene(id, { pauseAfter: true });
      return { fp: window.kegaDev.fingerprint(), state: window.kegaDev.getState() };
    }, savedBm.scene.id);
    assert.equal(replayedBm.state.frame, afterTakeover.state.frame);
    assert.equal(replayedBm.fp, afterTakeover.fp, "replaying saved bookmark must match exact fingerprint");

    // ゲームパッド操作: L3+R3 でパネル操作モードに入り、D-pad + A で場面を選び、ボタン離し漏れ無く操作復帰すること。
    await page.evaluate(() => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
      window.__mockPad = { connected: true, id: "Xbox Wireless Controller", buttons, axes: [0, 0, 0, 0] };
      navigator.getGamepads = () => [window.__mockPad, null, null, null];
      window.__setPadButtons = (indices) => {
        for (let k = 0; k < buttons.length; k += 1) {
          const on = indices.includes(k);
          buttons[k].pressed = on;
          buttons[k].value = on ? 1 : 0;
        }
      };
    });
    await page.evaluate(async () => {
      await window.kegaDev.blank({ pauseAfter: false });
      window.__setPadButtons([10, 11]);
    });
    await page.waitForFunction(() => window.kegaDev.getState().padFocus === true, null, { timeout: 5000 });
    const beforePadMove = await page.evaluate(() => window.kegaDev.getState());
    const expectedIndex = (beforePadMove.selectedIndex + 1) % beforePadMove.scenes.length;
    const expectedSceneId = beforePadMove.scenes[expectedIndex].id;
    await page.evaluate(() => window.__setPadButtons([]));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__setPadButtons([13])); // D-pad Down
    await page.waitForFunction((idx) => window.kegaDev.getState().selectedIndex === idx, expectedIndex, { timeout: 5000 });
    await page.evaluate(() => window.__setPadButtons([]));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.__setPadButtons([0])); // A -> load selected scene & close panel
    await page.waitForFunction(
      (sid) => window.kegaDev.getState().sceneId === sid && window.kegaDev.getState().padFocus === false,
      expectedSceneId,
      { timeout: 10000 },
    );
    await page.evaluate(() => window.__setPadButtons([])); // release A must not leak as takeover
    await page.waitForTimeout(80);
    const padCheck = await page.evaluate(() => window.kegaDev.getState());
    assert.equal(padCheck.sceneId, expectedSceneId);
    assert.equal(padCheck.diverged, false, "releasing panel A button must not leak into gameplay");

    await page.evaluate(async () => {
      const s2Buttons = Array.from({ length: 21 }, () => ({ pressed: false, value: 0 }));
      window.__mockPad = {
        connected: true,
        mapping: "",
        id: "Switch 2 Pro Controller (Vendor: 057e Product: 2069)",
        buttons: s2Buttons,
        axes: [0, 0, 0, 0],
      };
      navigator.getGamepads = () => [window.__mockPad, null, null, null];
      window.__setS2Buttons = (indices) => {
        for (let k = 0; k < s2Buttons.length; k += 1) {
          const on = indices.includes(k);
          s2Buttons[k].pressed = on;
          s2Buttons[k].value = on ? 1 : 0;
        }
      };
      await window.kegaDev.selectScene("play-start", { pauseAfter: false });
    });
    const fpBeforeS2 = await page.evaluate(() => window.kegaDev.fingerprint());
    await page.evaluate(() => window.__setS2Buttons([12]));
    await page.waitForTimeout(80);
    await page.evaluate(() => window.__setS2Buttons([]));
    await page.waitForTimeout(80);
    const fpAfterS2Lb = await page.evaluate(() => window.kegaDev.fingerprint());
    assert.equal(fpAfterS2Lb, fpBeforeS2, "Switch 2 raw b12 (LB) must not trigger D-pad up");
    await page.evaluate(() => window.__setS2Buttons([9]));
    await page.waitForTimeout(80);
    await page.evaluate(() => window.__setS2Buttons([]));
    await page.waitForTimeout(80);
    const fpAfterS2Right = await page.evaluate(() => window.kegaDev.fingerprint());
    assert.notEqual(fpAfterS2Right, fpBeforeS2, "Switch 2 raw b9 (D-pad right) must move in game");

    // ホットリロード復帰: hurt-bump の frame 24 (一時停止) にしてからソースを変更し、自動リロード後に自動復帰すること。
    const beforeReload = await page.evaluate(async () => {
      await window.kegaDev.selectScene("hurt-bump", { frame: 24, pauseAfter: true });
      return { state: window.kegaDev.getState(), fp: window.kegaDev.fingerprint() };
    });
    assert.equal(beforeReload.state.sceneId, "hurt-bump");
    assert.equal(beforeReload.state.frame, 24);
    assert.equal(beforeReload.state.paused, true);

    const navPromise = page.waitForNavigation({ waitUntil: "load", timeout: 60000 });
    const worldPath = path.join(gameDir, "src/game/world.kizu");
    const origWorld = fs.readFileSync(worldPath, "utf8");
    fs.writeFileSync(worldPath, `${origWorld}\n`, "utf8");
    await navPromise;
    await page.waitForFunction(() => window.kegaDev?.getState?.().ready === true, null, { timeout: 30000 });

    const afterReload = await page.evaluate(() => ({
      state: window.kegaDev.getState(),
      fp: window.kegaDev.fingerprint(),
    }));
    assert.ok(afterReload.state.buildId > beforeReload.state.buildId, `buildId should advance (${beforeReload.state.buildId} -> ${afterReload.state.buildId})`);
    assert.equal(afterReload.state.sceneId, "hurt-bump", "must restore previous sceneId after hot reload");
    assert.equal(afterReload.state.frame, 24, "must restore previous seek frame after hot reload");
    assert.equal(afterReload.state.paused, true, "must restore paused state after hot reload");
    assert.equal(afterReload.fp, beforeReload.fp, "restored scene state must match after hot reload");

    await page.click('[data-action="expand"]');
    await page.waitForTimeout(150);
    await page.click('[data-action="collapse"]');
    await page.waitForTimeout(150);
    const hasPixelsWhilePausedFull = await page.evaluate(() => {
      const c = document.querySelector("#stage canvas.overlay");
      if (!c || c.width === 0 || c.height === 0) return false;
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
      return false;
    });
    assert.equal(hasPixelsWhilePausedFull, true, "collapsing dock while paused must redraw overlay canvas after resize");

    await ctx.close();
    assert.deepEqual(errors, [], `browser errors:\n${errors.join("\n")}`);
    console.log("dev_web: ok");
  } finally {
    await browser.close();
    child.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
