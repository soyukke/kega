// ?dev 用の開発シェル: AI 定義シーン一覧、決定的な無描画高速シーク＆操作引き継ぎ、
// ブックマーク保存、kega dev サーバーからの SSE ホットリロード復帰を提供する。
// ?dev が無い通常実行では host.js から import されない。

import { DEFAULT_STEP_MICROS, createTimeline, parseRecording } from "./dev-recording.js";

const API_BASE = "/__kega_dev";
const CHUNK_MS = 12;
const MAX_STEPS_PER_RAF = 4;
const MAX_STORED_RECORDING = 512 * 1024;

// 再生中 (recorded future 再生時) に操作引き継ぎのきっかけにするイベント種別。
const TAKEOVER_EVENTS = new Set([1, 2, 4, 11, 12, 13, 14, 16, 17, 18, 24, 25, 27]);
// 記録対象とするユーザー・環境入力イベント。
const RECORDED_EVENTS = new Set([1, 2, 3, 4, 5, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 23, 27]);

const PAD_BTN = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
};

function formatTime(frames, stepMicros) {
  const sec = (frames * stepMicros) / 1000000;
  return `${sec.toFixed(2)}s`;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function makeButtonMask(pad) {
  let mask = 0;
  if (!pad || !pad.connected) return 0;
  const count = Math.min(17, pad.buttons?.length ?? 0);
  for (let k = 0; k < count; k += 1) {
    if (pad.buttons[k]?.pressed) mask |= 1 << k;
  }
  return mask;
}

export async function startDev(runtime) {
  const storageKey = `kega.dev.${runtime.name}`;
  const state = {
    ready: false,
    connected: false,
    building: false,
    buildId: 0,
    scenesVersion: 0,
    error: "",
    scenes: [],
    sceneId: null,
    scene: null,
    timeline: createTimeline(),
    currentFrame: 0,
    paused: false,
    diverged: false,
    collapsed: false,
    padFocus: false,
    selectedIndex: 0,
    seeking: false,
    statusNote: "",
  };

  let seekGen = 0;
  let accumMicros = 0;
  let lastNow = performance.now();
  let pendingLiveEvents = [];
  let eventSource = null;
  let reloadScheduled = false;
  let statusTimer = null;

  // ゲームパッドの状態 (パネル操作とゲーム入力の分離・ボタン漏れ防止用)。
  const padPrev = [0, 0, 0, 0];
  const padSuppressed = [0, 0, 0, 0];
  const readButtonMask = (pad) => (typeof runtime.readPadButtons === "function" ? runtime.readPadButtons(pad) : makeButtonMask(pad));
  let chordHeld = false;

  const stageEl = document.querySelector("#stage");
  let stageWrap = stageEl;
  while (stageWrap && stageWrap.parentElement && stageWrap.parentElement !== document.body) {
    stageWrap = stageWrap.parentElement;
  }
  if (stageWrap) stageWrap.classList.add("kd-stage-wrap");

  const style = document.createElement("style");
  style.textContent = `
:root{--kd-fs:clamp(13px,min(1.55dvh,0.95dvw),32px)}
body.kd-docked{display:grid!important;grid-template-columns:minmax(0,1fr) clamp(260px,calc(var(--kd-fs) * 21),720px);grid-template-rows:minmax(0,1fr) auto;grid-template-areas:"stage rail" "bottom bottom";padding:0!important;gap:0!important;overflow:hidden;height:100dvh}
body.kd-docked .kd-stage-wrap{grid-area:stage;min-width:0;min-height:0;width:100%;height:100%;padding:calc(var(--kd-fs) * 0.75);display:flex;align-items:center;justify-content:center;container-type:size}
#kega-dev{display:contents;font:var(--kd-fs)/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eef2ff;user-select:none}
#kega-dev *{box-sizing:border-box}
#kega-dev.collapsed{display:block;position:fixed;top:0.75em;right:0.75em;z-index:2147483646;pointer-events:auto}
#kega-dev.collapsed .kd-rail,#kega-dev.collapsed .kd-bottom{display:none}
#kega-dev:not(.collapsed) .kd-pill{display:none}
#kega-dev .kd-pill{display:flex;align-items:center;gap:0.6em;padding:0.5em 0.9em;border-radius:999px;background:rgba(11,15,28,.92);border:1px solid rgba(148,163,184,.35);box-shadow:0 0.45em 1.5em rgba(0,0,0,.45);cursor:pointer;backdrop-filter:blur(6px)}
#kega-dev .kd-rail{grid-area:rail;min-width:0;min-height:0;display:flex;flex-direction:column;gap:0.8em;padding:0.9em;background:#0d1222;border-left:1px solid rgba(148,163,184,.2);overflow:hidden}
#kega-dev .kd-bottom{grid-area:bottom;min-width:0;display:flex;flex-direction:column;gap:0.5em;padding:0.75em 1em;background:#0a0e1b;border-top:1px solid rgba(148,163,184,.2)}
#kega-dev .kd-timeline-row{display:flex;align-items:center;gap:0.8em;min-width:0}
#kega-dev .kd-timeline-sub{display:flex;align-items:center;justify-content:space-between;gap:0.8em;flex-wrap:wrap}
#kega-dev .kd-dot{width:0.62em;height:0.62em;border-radius:50%;background:#22c55e;flex:0 0 auto}
#kega-dev .kd-dot.paused{background:#f59e0b}
#kega-dev .kd-dot.building{background:#38bdf8}
#kega-dev .kd-dot.error{background:#ef4444}
#kega-dev .kd-dot.offline{background:#94a3b8}
#kega-dev .kd-head{display:flex;align-items:center;justify-content:space-between;gap:0.6em}
#kega-dev .kd-title{display:flex;align-items:center;gap:0.55em;font-weight:700;font-size:1em;min-width:0}
#kega-dev .kd-muted{color:#94a3b8;font-size:0.88em}
#kega-dev .kd-frame-info{font-variant-numeric:tabular-nums;color:#cbd5e1;font-size:0.92em;white-space:nowrap}
#kega-dev .kd-btn{appearance:none;border:1px solid rgba(148,163,184,.28);background:#1b2438;color:#e2e8f0;border-radius:0.45em;padding:0.4em 0.78em;font:inherit;font-size:0.92em;cursor:pointer;line-height:1.2;white-space:nowrap}
#kega-dev .kd-btn:hover{background:#27344f;border-color:rgba(148,163,184,.55)}
#kega-dev .kd-btn.primary{background:#2563eb;border-color:#3b82f6;color:#fff}
#kega-dev .kd-btn.primary:hover{background:#1d4ed8}
#kega-dev .kd-btn.active{background:#0f766e;border-color:#14b8a6;color:#fff}
#kega-dev .kd-row{display:flex;align-items:center;gap:0.45em;flex-wrap:wrap}
#kega-dev .kd-sec{border-top:1px solid rgba(148,163,184,.16);padding-top:0.75em;display:flex;flex-direction:column;gap:0.55em}
#kega-dev .kd-sec-grow{flex:1;min-height:0}
#kega-dev .kd-err{background:rgba(127,29,29,.88);border:1px solid #ef4444;border-radius:0.45em;padding:0.6em;color:#fecaca;white-space:pre-wrap;word-break:break-word;max-height:11em;overflow:auto;font-size:0.88em}
#kega-dev .kd-note{background:rgba(15,118,110,.35);border:1px solid rgba(20,184,166,.5);border-radius:0.45em;padding:0.45em 0.65em;color:#ccfbf1;font-size:0.88em}
#kega-dev .kd-scenes{display:flex;flex-direction:column;gap:0.48em;flex:1;min-height:0;overflow:auto;padding-right:0.15em}
#kega-dev .kd-scene{text-align:left;padding:0.65em 0.8em;border-radius:0.45em;border:1px solid rgba(148,163,184,.2);background:#141b2e;color:#e2e8f0;font:inherit;cursor:pointer;display:flex;flex-direction:column;gap:0.25em}
#kega-dev .kd-scene:hover{border-color:rgba(148,163,184,.5);background:#1b243b}
#kega-dev .kd-scene.active{border-color:rgba(74,222,128,.55);background:rgba(20,83,45,.28)}
#kega-dev .kd-scene.selected{border-color:#38bdf8;background:rgba(30,58,138,.42)}
#kega-dev .kd-scene-top{display:flex;align-items:center;justify-content:space-between;gap:0.5em}
#kega-dev .kd-scene-name{display:flex;align-items:center;gap:0.48em;min-width:0}
#kega-dev .kd-scene-dot{width:0.55em;height:0.55em;border-radius:50%;background:#4ade80;flex:0 0 auto}
#kega-dev .kd-badge{font-size:0.8em;padding:0.1em 0.45em;border-radius:0.3em;background:rgba(100,116,139,.32);color:#cbd5e1}
#kega-dev .kd-badge.bm{background:rgba(180,83,9,.45);color:#fde68a}
#kega-dev .kd-range{flex:1;min-width:8em;height:1.5em;font:inherit;appearance:none;background:transparent;cursor:pointer}
#kega-dev .kd-range::-webkit-slider-runnable-track{height:0.42em;border-radius:999px;background:rgba(148,163,184,.38)}
#kega-dev .kd-range::-webkit-slider-thumb{appearance:none;width:1.15em;height:1.15em;margin-top:-0.365em;border-radius:50%;background:#38bdf8;border:0.12em solid #0a0e1b}
#kega-dev .kd-range::-moz-range-track{height:0.42em;border-radius:999px;background:rgba(148,163,184,.38)}
#kega-dev .kd-range::-moz-range-thumb{width:1.15em;height:1.15em;border-radius:50%;background:#38bdf8;border:0.12em solid #0a0e1b}
#kega-dev .kd-markers{display:flex;gap:0.4em;flex-wrap:wrap;align-items:center}
#kega-dev .kd-marker{font:inherit;font-size:0.84em;padding:0.2em 0.65em;border-radius:999px;border:1px solid rgba(56,189,248,.4);background:rgba(14,116,144,.25);color:#bae6fd;cursor:pointer}
#kega-dev .kd-marker:hover{background:rgba(14,116,144,.5)}
#kega-dev .kd-input{width:100%;border:1px solid rgba(148,163,184,.28);background:#111827;color:#f8fafc;border-radius:0.45em;padding:0.45em 0.65em;font:inherit;font-size:0.92em}
#kega-dev .kd-help{font-size:0.84em;color:#94a3b8;line-height:1.4}
`;
  document.head.append(style);

  const root = document.createElement("div");
  root.id = "kega-dev";
  root.innerHTML = `
<div class="kd-pill" data-action="expand" title="Open dev dock (F2 / L3+R3)">
  <span class="kd-dot" data-el="pill-dot"></span>
  <strong>DEV</strong>
  <span data-el="pill-label">live</span>
  <span class="kd-muted" data-el="pill-frame">f0</span>
  <span class="kd-muted">F2</span>
</div>
<aside class="kd-rail">
  <div class="kd-head">
    <div class="kd-title">
      <span class="kd-dot" data-el="dot"></span>
      <span>kega dev</span>
      <span class="kd-muted" data-el="conn">connecting</span>
    </div>
    <div class="kd-row">
      <button class="kd-btn" data-action="pad-focus" title="Gamepad panel focus">Pad</button>
      <button class="kd-btn" data-action="collapse" title="Full screen (F2)">Full</button>
    </div>
  </div>
  <div class="kd-err" data-el="error" hidden></div>
  <div class="kd-note" data-el="toast" hidden></div>
  <div class="kd-sec kd-sec-grow">
    <div class="kd-head">
      <span class="kd-muted">Scenes</span>
      <div class="kd-row">
        <button class="kd-btn" data-action="fresh" title="Blank start from frame 0">Blank</button>
        <button class="kd-btn" data-action="refresh-scenes" title="Reload scenes.json">Sync</button>
      </div>
    </div>
    <div class="kd-scenes" data-el="scenes"></div>
  </div>
  <div class="kd-sec">
    <div class="kd-head">
      <span class="kd-muted">Bookmark</span>
      <button class="kd-btn primary" data-action="bookmark" title="Save bookmark (F9)">Save</button>
    </div>
    <input class="kd-input" type="text" placeholder="Name (optional)" data-el="bm-name">
    <input class="kd-input" type="text" placeholder="Note for AI / review (optional)" data-el="bm-note">
  </div>
</aside>
<footer class="kd-bottom">
  <div class="kd-timeline-row">
    <div class="kd-row">
      <button class="kd-btn" data-action="start" title="Frame 0">|&lt;</button>
      <button class="kd-btn" data-action="back60" title="-1s (-60f)">-1s</button>
      <button class="kd-btn primary" data-action="toggle-pause" data-el="pause-btn" title="Play/Pause (F6)">Pause</button>
      <button class="kd-btn" data-action="step" title="+1 frame (F7)">+1f</button>
      <button class="kd-btn" data-action="restart" title="Restart scene (F8)">Restart</button>
    </div>
    <input class="kd-range" type="range" min="0" max="0" value="0" data-el="scrubber">
    <span class="kd-frame-info" data-el="frame-info">f0 / 0 (0.00s)</span>
  </div>
  <div class="kd-timeline-sub">
    <div class="kd-markers" data-el="markers"></div>
    <div class="kd-help">F2 / L3+R3 (Select+LB): dock · F6: pause · F7: +1f · F8: restart · F9: bookmark</div>
  </div>
</footer>
`;
  document.body.append(root);
  document.body.classList.add("kd-docked");

  const el = (name) => root.querySelector(`[data-el="${name}"]`);
  const pillDot = el("pill-dot");
  const pillLabel = el("pill-label");
  const pillFrame = el("pill-frame");
  const dot = el("dot");
  const connEl = el("conn");
  const errEl = el("error");
  const toastEl = el("toast");
  const frameInfo = el("frame-info");
  const scrubber = el("scrubber");
  const pauseBtn = el("pause-btn");
  const markersEl = el("markers");
  const scenesEl = el("scenes");
  const bmNameInput = el("bm-name");
  const bmNoteInput = el("bm-note");
  const padFocusBtn = root.querySelector('[data-action="pad-focus"]');

  function flashToast(message, ms = 2600) {
    state.statusNote = message;
    toastEl.textContent = message;
    toastEl.hidden = !message;
    clearTimeout(statusTimer);
    if (message) {
      statusTimer = setTimeout(() => {
        state.statusNote = "";
        toastEl.hidden = true;
      }, ms);
    }
  }

  function dotClass() {
    if (state.error) return "kd-dot error";
    if (state.building) return "kd-dot building";
    if (!state.connected) return "kd-dot offline";
    if (state.paused) return "kd-dot paused";
    return "kd-dot";
  }

  function syncHud() {
    const total = Math.max(state.timeline.totalFrames, state.currentFrame);
    const step = state.timeline.stepMicros;
    const dc = dotClass();
    dot.className = dc;
    pillDot.className = dc;
    const label = state.scene ? state.scene.name : "live";
    pillLabel.textContent = state.diverged ? `${label}*` : label;
    pillFrame.textContent = `f${state.currentFrame}`;
    frameInfo.textContent = `f${state.currentFrame} / ${total} (${formatTime(state.currentFrame, step)})`;
    scrubber.max = String(total);
    if (document.activeElement !== scrubber) scrubber.value = String(state.currentFrame);
    pauseBtn.textContent = state.paused ? "Play" : "Pause";
    connEl.textContent = state.error ? "build error" : state.building ? "rebuilding..." : state.connected ? `live #${state.buildId}` : "offline";
    errEl.hidden = !state.error;
    if (state.error) errEl.textContent = state.error;
    root.classList.toggle("collapsed", state.collapsed);
    document.body.classList.toggle("kd-docked", !state.collapsed);
    padFocusBtn.classList.toggle("active", state.padFocus);
  }

  function renderMarkers() {
    markersEl.innerHTML = "";
    for (const marker of state.timeline.markers) {
      const btn = document.createElement("button");
      btn.className = "kd-marker";
      btn.type = "button";
      btn.textContent = `${marker.label} @${marker.frame}`;
      btn.addEventListener("click", () => {
        btn.blur();
        seekTo(marker.frame, { keepPaused: true });
      });
      markersEl.append(btn);
    }
  }

  function renderScenes() {
    scenesEl.innerHTML = "";
    if (state.scenes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "kd-muted";
      empty.textContent = "No scenes yet (dev/scenes.json)";
      scenesEl.append(empty);
      return;
    }
    if (state.selectedIndex >= state.scenes.length) state.selectedIndex = Math.max(0, state.scenes.length - 1);
    state.scenes.forEach((scene, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      const isActive = scene.id === state.sceneId;
      btn.className = `kd-scene${index === state.selectedIndex ? " selected" : ""}${isActive ? " active" : ""}`;
      const badge = scene.source === "bookmark" ? '<span class="kd-badge bm">bookmark</span>' : '<span class="kd-badge">preset</span>';
      const atText = Number.isInteger(scene.at) ? ` @f${scene.at}` : "";
      const noteHtml = scene.note ? `<div class="kd-muted">${escapeHtml(scene.note)}</div>` : "";
      const activeDot = isActive ? '<span class="kd-scene-dot"></span>' : "";
      btn.innerHTML = `<div class="kd-scene-top"><span class="kd-scene-name">${activeDot}<strong>${escapeHtml(scene.name)}</strong></span><span>${badge}<span class="kd-muted">${atText}</span></span></div>${noteHtml}`;
      btn.addEventListener("click", () => {
        state.selectedIndex = index;
        btn.blur();
        selectScene(scene.id, { pauseAfter: false, closePadFocus: true });
      });
      scenesEl.append(btn);
    });
  }

  // --- セッション保存・復帰 (ホットリロード用) ----------------------------

  function saveSession() {
    try {
      let liveRecording = null;
      if (!state.sceneId || state.diverged) {
        const text = state.timeline.toText(state.currentFrame);
        if (text.length <= MAX_STORED_RECORDING) liveRecording = text;
      }
      const payload = {
        sceneId: state.sceneId,
        frame: state.currentFrame,
        paused: state.paused,
        collapsed: state.collapsed,
        diverged: state.diverged,
        liveRecording,
      };
      sessionStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      // sessionStorage が使えない環境では黙って飛ばす。
    }
  }

  function readSavedSession() {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  // --- 決定的なシーク＆シーン読み込み ------------------------------------

  function bootOptionsForTimeline() {
    return {
      aspect: state.timeline.aspect ?? runtime.getAspect(),
      pixels: state.timeline.pixels ?? runtime.getPixels(),
      lang: state.timeline.lang ?? runtime.getLang(),
      save: state.timeline.save ?? runtime.getBootSave(),
      open: state.timeline.open ?? null,
    };
  }

  async function seekTo(targetFrame, { forceReset = false, keepPaused = false, pauseAfter = null } = {}) {
    const myGen = ++seekGen;
    const clamped = Math.max(0, Math.min(state.timeline.totalFrames, Math.floor(targetFrame)));
    pendingLiveEvents = [];
    accumMicros = 0;
    state.seeking = true;

    const needReset = forceReset || clamped < state.currentFrame || (clamped === 0 && state.currentFrame === 0);
    let from = state.currentFrame;
    if (needReset) {
      await runtime.resetAndBoot(bootOptionsForTimeline());
      if (myGen !== seekGen) return false;
      from = 0;
      state.currentFrame = 0;
    }

    let sliceStart = performance.now();
    for (let f = from; f < clamped; f += 1) {
      const events = state.timeline.eventsAt(f);
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i];
        runtime.sendRaw(ev[0], ev[1], ev[2], ev[3]);
      }
      runtime.stepApp(state.timeline.microsAt(f));
      state.currentFrame = f + 1;
      if (performance.now() - sliceStart >= CHUNK_MS && f + 1 < clamped) {
        syncHud();
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (myGen !== seekGen) return false;
        sliceStart = performance.now();
      }
    }

    if (clamped === 0) {
      // WHY: app_frame(app, 0) は時間を進めずに初期画面を描画する。
      runtime.stepApp(0);
    }
    runtime.emitFrame({ silent: true });
    runtime.markDrawn();
    state.seeking = false;
    if (pauseAfter !== null) state.paused = pauseAfter;
    else if (!keepPaused) state.paused = state.paused;
    lastNow = performance.now();
    syncHud();
    saveSession();
    return true;
  }

  async function startBlank({ pauseAfter = false } = {}) {
    state.sceneId = null;
    state.scene = null;
    state.diverged = false;
    const tl = createTimeline();
    tl.setMeta({
      stepMicros: DEFAULT_STEP_MICROS,
      aspect: runtime.getAspect(),
      pixels: runtime.getPixels(),
      lang: runtime.getLang(),
      save: runtime.getBootSave(),
      open: null,
    });
    state.timeline = tl;
    state.currentFrame = 0;
    renderScenes();
    renderMarkers();
    await seekTo(0, { forceReset: true, pauseAfter });
  }

  async function loadRecordingText(text, { targetFrame = null, scene = null, pauseAfter = false } = {}) {
    const parsed = parseRecording(text);
    const tl = createTimeline(parsed);
    const meta = {};
    if (scene) {
      if (Number.isInteger(scene.step_micros) && scene.step_micros > 0) meta.stepMicros = scene.step_micros;
      if (Number.isInteger(scene.aspect) && scene.aspect > 0) meta.aspect = scene.aspect;
      if (Array.isArray(scene.pixels) && scene.pixels.length === 2) meta.pixels = scene.pixels;
      if (typeof scene.lang === "string" && scene.lang) meta.lang = scene.lang;
      if (scene.save && typeof scene.save === "object") meta.save = scene.save;
      if (scene.open && typeof scene.open === "object" && Number.isInteger(scene.open.theme)) {
        meta.open = { theme: scene.open.theme, text: String(scene.open.actions ?? scene.open.text ?? "") };
      }
      tl.mergeMarkers(scene.markers);
    }
    if (tl.aspect === null) meta.aspect = runtime.getAspect();
    if (tl.pixels === null) meta.pixels = runtime.getPixels();
    if (tl.lang === null) meta.lang = runtime.getLang();
    if (tl.save === null) meta.save = scene ? {} : runtime.getBootSave();
    tl.setMeta(meta);

    state.timeline = tl;
    state.currentFrame = 0;
    renderScenes();
    renderMarkers();
    const goal = targetFrame !== null ? targetFrame : Number.isInteger(scene?.at) ? scene.at : tl.totalFrames;
    await seekTo(goal, { forceReset: true, pauseAfter });
  }

  async function selectScene(id, { frame = null, pauseAfter = null, closePadFocus = false } = {}) {
    const index = state.scenes.findIndex((s) => s.id === id);
    if (index < 0) return false;
    const scene = state.scenes[index];
    state.selectedIndex = index;
    state.sceneId = scene.id;
    state.scene = scene;
    state.diverged = false;
    if (closePadFocus) setPadFocus(false);

    let text = "";
    if (scene.recording) {
      const res = await fetch(`${API_BASE}/recording?file=${encodeURIComponent(scene.recording)}`, { cache: "no-store" });
      if (!res.ok) {
        flashToast(`recording load failed: ${scene.recording}`);
        return false;
      }
      text = await res.text();
    }
    const wantPaused = pauseAfter !== null ? pauseAfter : Boolean(scene.paused);
    await loadRecordingText(text, { targetFrame: frame, scene, pauseAfter: wantPaused });
    flashToast(`Loaded: ${scene.name} (f${state.currentFrame})`, 1600);
    return true;
  }

  async function restartScene() {
    if (state.scene) {
      await selectScene(state.scene.id, { pauseAfter: false });
    } else {
      await startBlank({ pauseAfter: false });
    }
  }

  // --- ブックマーク保存 --------------------------------------------------

  async function saveBookmark({ name = "", note = "" } = {}) {
    const cleanName = String(name || bmNameInput.value || "").trim() || `${state.scene ? state.scene.name : "Run"} @f${state.currentFrame}`;
    const cleanNote = String(note || bmNoteInput.value || "").trim();
    const recordingText = state.timeline.toText(state.currentFrame);
    const payload = {
      name: cleanName,
      note: cleanNote,
      recordingText,
      at: state.currentFrame,
      step_micros: state.timeline.stepMicros,
      lang: state.timeline.lang,
      aspect: state.timeline.aspect,
      save: state.timeline.save ?? {},
      open: state.timeline.open ? { theme: state.timeline.open.theme, actions: state.timeline.open.text } : null,
      markers: state.timeline.markers.filter((m) => m.frame <= state.currentFrame),
    };

    if (state.connected) {
      const res = await fetch(`${API_BASE}/bookmarks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => String(res.status));
        flashToast(`Bookmark failed: ${msg}`, 4000);
        return null;
      }
      const data = await res.json();
      bmNameInput.value = "";
      bmNoteInput.value = "";
      await fetchScenes();
      if (data.scene?.id) {
        state.sceneId = data.scene.id;
        state.scene = state.scenes.find((s) => s.id === data.scene.id) ?? data.scene;
        state.diverged = false;
        renderScenes();
        syncHud();
        saveSession();
      }
      flashToast(`Saved bookmark: ${data.scene?.id ?? cleanName}`);
      return data;
    }

    // dev サーバーが無い時は .play ファイルとしてダウンロードにフォールバックする。
    const blob = new Blob([recordingText], { type: "text/plain;charset=utf-8" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `${runtime.name}-f${state.currentFrame}.play`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    flashToast("Dev server offline: downloaded .play");
    return { offline: true };
  }

  // --- サーバー通信 (scenes + SSE ホットリロード) ------------------------

  async function fetchScenes() {
    try {
      const res = await fetch(`${API_BASE}/scenes`, { cache: "no-store" });
      if (!res.ok) return false;
      const data = await res.json();
      state.scenes = Array.isArray(data.scenes) ? data.scenes : [];
      if (state.sceneId) {
        const found = state.scenes.find((s) => s.id === state.sceneId);
        if (found) state.scene = found;
      }
      renderScenes();
      syncHud();
      return true;
    } catch {
      return false;
    }
  }

  function triggerHotReload() {
    if (reloadScheduled) return;
    reloadScheduled = true;
    saveSession();
    location.reload();
  }

  async function connectDevServer() {
    try {
      const res = await fetch(`${API_BASE}/status`, { cache: "no-store" });
      if (!res.ok) {
        state.connected = false;
        syncHud();
        return false;
      }
      const info = await res.json();
      state.connected = true;
      state.buildId = info.buildId ?? 0;
      state.scenesVersion = info.scenesVersion ?? 0;
      state.building = Boolean(info.building);
      state.error = info.error ?? "";
      await fetchScenes();

      if (typeof EventSource === "function") {
        eventSource = new EventSource(`${API_BASE}/events`);
        eventSource.addEventListener("status", (ev) => {
          const data = JSON.parse(ev.data);
          state.connected = true;
          state.building = Boolean(data.building);
          state.error = data.error ?? "";
          if (state.buildId && data.buildId && data.buildId !== state.buildId) {
            triggerHotReload();
            return;
          }
          state.buildId = data.buildId ?? state.buildId;
          syncHud();
        });
        eventSource.addEventListener("building", () => {
          state.building = true;
          state.error = "";
          syncHud();
        });
        eventSource.addEventListener("error", (ev) => {
          if (ev.data) {
            try {
              const data = JSON.parse(ev.data);
              state.building = false;
              state.error = data.message ?? "build failed";
              state.collapsed = false;
              syncHud();
            } catch {
              // EventSource 切断の標準 error イベントは無視し自動再接続に任せる。
            }
          }
        });
        eventSource.addEventListener("reload", (ev) => {
          const data = JSON.parse(ev.data);
          state.building = false;
          state.error = "";
          state.buildId = data.buildId ?? state.buildId + 1;
          triggerHotReload();
        });
        eventSource.addEventListener("scenes", (ev) => {
          const data = JSON.parse(ev.data);
          state.scenesVersion = data.scenesVersion ?? state.scenesVersion + 1;
          if (Array.isArray(data.scenes)) {
            state.scenes = data.scenes;
            if (state.sceneId) state.scene = state.scenes.find((s) => s.id === state.sceneId) ?? state.scene;
            renderScenes();
            syncHud();
          } else {
            fetchScenes();
          }
        });
      }
      return true;
    } catch {
      state.connected = false;
      syncHud();
      return false;
    }
  }

  // --- UI イベント -------------------------------------------------------

  function setPadFocus(on) {
    if (state.padFocus === on) return;
    state.padFocus = on;
    if (on) state.collapsed = false;
    // パネル操作を切り替える瞬間、押しっぱなしのボタンがゲームへ漏れないように抑止する。
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let slot = 0; slot < 4; slot += 1) {
      padSuppressed[slot] |= readButtonMask(list[slot]);
    }
    syncHud();
  }

  function togglePanel() {
    state.collapsed = !state.collapsed;
    if (state.collapsed) setPadFocus(false);
    syncHud();
    saveSession();
  }

  function stepFrames(delta = 1) {
    if (state.seeking) return;
    state.paused = true;
    const target = state.currentFrame + delta;
    if (delta > 0 && target > state.timeline.totalFrames) {
      // 末尾の先の 1 コマを無入力で進める。
      for (let i = 0; i < delta; i += 1) {
        const micros = state.timeline.stepMicros;
        runtime.stepApp(micros);
        state.timeline.advanceFrame(state.currentFrame, micros);
        state.currentFrame += 1;
      }
      runtime.emitFrame({ silent: true });
      runtime.markDrawn();
      syncHud();
      saveSession();
    } else {
      seekTo(Math.max(0, target), { keepPaused: true });
    }
  }

  function isTextInput(target) {
    return Boolean(target && target.closest && target.closest('input:not([type="range"]), textarea, select, [contenteditable]'));
  }

  function releasePanelFocus() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && root.contains(active) && !isTextInput(active)) {
      active.blur();
    }
  }

  root.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-action]");
    if (!btn) return;
    releasePanelFocus();
    const action = btn.dataset.action;
    if (action === "expand") {
      state.collapsed = false;
      syncHud();
      saveSession();
    } else if (action === "collapse") {
      state.collapsed = true;
      setPadFocus(false);
      syncHud();
      saveSession();
    } else if (action === "pad-focus") {
      setPadFocus(!state.padFocus);
    } else if (action === "toggle-pause") {
      state.paused = !state.paused;
      lastNow = performance.now();
      accumMicros = 0;
      syncHud();
      saveSession();
    } else if (action === "start") {
      seekTo(0, { keepPaused: true });
    } else if (action === "back60") {
      seekTo(Math.max(0, state.currentFrame - 60), { keepPaused: true });
    } else if (action === "step") {
      stepFrames(1);
    } else if (action === "restart") {
      restartScene();
    } else if (action === "fresh") {
      startBlank({ pauseAfter: false });
    } else if (action === "refresh-scenes") {
      fetchScenes().then(() => flashToast("Scenes synced", 1200));
    } else if (action === "bookmark") {
      saveBookmark();
    }
  });

  scrubber.addEventListener("input", () => {
    const target = Number(scrubber.value);
    if (Number.isFinite(target)) seekTo(target, { pauseAfter: true });
  });
  scrubber.addEventListener("change", () => releasePanelFocus());

  // キーボード操作の保護とショートカット (F2/F6/F7/F8/F9 はゲームの keyCode に届かない)。
  function takesKey(event, isDown) {
    if (root.contains(event.target)) {
      if (isTextInput(event.target)) return true;
      if (event.target === scrubber && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.code)) {
        return true;
      }
      if (isDown && (event.code === "Space" || event.code === "Enter") && event.target instanceof HTMLButtonElement) {
        releasePanelFocus();
      }
    }
    if (!isDown) return false;
    if (event.code === "F2") {
      event.preventDefault();
      togglePanel();
      return true;
    }
    if (event.code === "F6") {
      event.preventDefault();
      state.paused = !state.paused;
      lastNow = performance.now();
      accumMicros = 0;
      syncHud();
      saveSession();
      return true;
    }
    if (event.code === "F7") {
      event.preventDefault();
      stepFrames(1);
      return true;
    }
    if (event.code === "F8") {
      event.preventDefault();
      restartScene();
      return true;
    }
    if (event.code === "F9") {
      event.preventDefault();
      saveBookmark();
      return true;
    }
    return false;
  }

  // --- ゲームパッドでのパネル操作＆ボタン漏れ防止 -------------------------

  function pollPadMask() {
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    let anyChord = false;
    const maskedButtons = [0, 0, 0, 0];

    for (let slot = 0; slot < 4; slot += 1) {
      const mask = readButtonMask(list[slot]);
      // 離されたボタンは抑止を解除する。
      padSuppressed[slot] &= mask;

      const l3r3 = (mask & ((1 << PAD_BTN.l3) | (1 << PAD_BTN.r3))) === ((1 << PAD_BTN.l3) | (1 << PAD_BTN.r3));
      const selectLb = (mask & ((1 << PAD_BTN.select) | (1 << PAD_BTN.lb))) === ((1 << PAD_BTN.select) | (1 << PAD_BTN.lb));
      if (l3r3 || selectLb) {
        anyChord = true;
        padSuppressed[slot] |= mask;
      }

      const pressed = mask & ~padPrev[slot];
      padPrev[slot] = mask;

      if (state.padFocus && !anyChord && pressed) {
        const fast = Boolean(mask & ((1 << PAD_BTN.lt) | (1 << PAD_BTN.rt)));
        const scrubDelta = fast ? 60 : 10;
        if (pressed & (1 << PAD_BTN.down) && state.scenes.length > 0) {
          state.selectedIndex = (state.selectedIndex + 1) % state.scenes.length;
          renderScenes();
        } else if (pressed & (1 << PAD_BTN.up) && state.scenes.length > 0) {
          state.selectedIndex = (state.selectedIndex - 1 + state.scenes.length) % state.scenes.length;
          renderScenes();
        } else if (pressed & (1 << PAD_BTN.left)) {
          seekTo(Math.max(0, state.currentFrame - scrubDelta), { pauseAfter: true });
        } else if (pressed & (1 << PAD_BTN.right)) {
          seekTo(Math.min(state.timeline.totalFrames, state.currentFrame + scrubDelta), { pauseAfter: true });
        } else if (pressed & (1 << PAD_BTN.a)) {
          const picked = state.scenes[state.selectedIndex];
          if (picked) selectScene(picked.id, { pauseAfter: false, closePadFocus: true });
          else setPadFocus(false);
          state.collapsed = true;
          syncHud();
        } else if (pressed & (1 << PAD_BTN.b)) {
          setPadFocus(false);
          state.collapsed = true;
          state.paused = false;
          syncHud();
        } else if (pressed & (1 << PAD_BTN.y)) {
          state.paused = !state.paused;
          lastNow = performance.now();
          accumMicros = 0;
          syncHud();
        } else if (pressed & (1 << PAD_BTN.x)) {
          saveBookmark();
        } else if (pressed & (1 << PAD_BTN.rb)) {
          stepFrames(1);
        } else if (pressed & (1 << PAD_BTN.lb)) {
          restartScene();
        }
      }
      maskedButtons[slot] = padSuppressed[slot];
    }

    if (anyChord && !chordHeld) {
      chordHeld = true;
      if (state.padFocus) {
        setPadFocus(false);
        state.collapsed = true;
      } else {
        state.collapsed = false;
        setPadFocus(true);
      }
      syncHud();
    } else if (!anyChord) {
      chordHeld = false;
    }

    return { block: state.padFocus || state.paused || state.seeking, maskedButtons };
  }

  // --- ライブ入力の受け取り＆固定刻みループ -------------------------------

  function onUserInput(kind, a = 0, b = 0, c = 0) {
    if (state.seeking) return;
    if (!RECORDED_EVENTS.has(kind)) {
      runtime.sendRaw(kind, a, b, c);
      return;
    }
    if (state.paused) return;
    // 先の記録を再生中に意図しない pointerMove 等で記録を切らない。
    if (state.currentFrame < state.timeline.totalFrames && !TAKEOVER_EVENTS.has(kind)) return;
    pendingLiveEvents.push([kind, a, b, c]);
  }

  function tickLoop(now) {
    runtime.nextFrame(tickLoop);
    runtime.watch.frame(performance.now());
    const deltaMicros = Math.round(Math.min(Math.max(now - lastNow, 0), 100) * 1000);
    lastNow = now;

    if (state.seeking) return;

    const padMask = pollPadMask();
    if (state.paused) return;

    const stepMicros = state.timeline.stepMicros;
    accumMicros += deltaMicros;
    if (accumMicros < stepMicros) return;

    try {
      runtime.drainLiveInputs();
      if (!padMask.block) runtime.pollHostPads(padMask);

      let stepped = 0;
      while (accumMicros >= stepMicros && stepped < MAX_STEPS_PER_RAF) {
        const at = state.currentFrame;
        if (pendingLiveEvents.length > 0) {
          if (pendingLiveEvents.some((ev) => TAKEOVER_EVENTS.has(ev[0]))) {
            if (at < state.timeline.totalFrames) {
              state.timeline.truncateAfter(at);
            }
            state.diverged = true;
          }
          for (let i = 0; i < pendingLiveEvents.length; i += 1) {
            const ev = pendingLiveEvents[i];
            state.timeline.recordEvent(at, ev[0], ev[1], ev[2], ev[3]);
            runtime.sendRaw(ev[0], ev[1], ev[2], ev[3]);
          }
          pendingLiveEvents = [];
        } else if (at < state.timeline.totalFrames) {
          const recorded = state.timeline.eventsAt(at);
          for (let i = 0; i < recorded.length; i += 1) {
            const ev = recorded[i];
            runtime.sendRaw(ev[0], ev[1], ev[2], ev[3]);
          }
        }
        const micros = at < state.timeline.totalFrames ? state.timeline.microsAt(at) : stepMicros;
        runtime.stepApp(micros);
        if (at >= state.timeline.totalFrames) state.timeline.advanceFrame(at, micros);
        state.currentFrame = at + 1;
        accumMicros -= stepMicros;
        stepped += 1;
      }
      if (accumMicros >= stepMicros * MAX_STEPS_PER_RAF) accumMicros = 0;

      const notes = runtime.emitFrame({ silent: false });
      runtime.finishLiveFrame(notes, now);
      runtime.markDrawn();
      syncHud();
    } catch (error) {
      console.error("dev frame", error);
      runtime.watch.error("dev frame", error);
    }
  }

  // --- 初期起動とセッション復帰 ------------------------------------------

  await connectDevServer();

  const urlScene = runtime.params.get("scene");
  const urlFrameRaw = runtime.params.get("frame");
  const urlFrame = urlFrameRaw !== null && /^\d+$/.test(urlFrameRaw) ? Number(urlFrameRaw) : null;
  const urlPaused = runtime.params.has("paused");
  const saved = readSavedSession();

  if (saved) {
    state.collapsed = Boolean(saved.collapsed);
    if (saved.diverged && typeof saved.liveRecording === "string") {
      state.sceneId = saved.sceneId ?? null;
      state.scene = state.sceneId ? state.scenes.find((s) => s.id === state.sceneId) ?? null : null;
      state.diverged = true;
      await loadRecordingText(saved.liveRecording, {
        targetFrame: Number.isInteger(saved.frame) ? saved.frame : null,
        pauseAfter: Boolean(saved.paused),
      });
    } else if (saved.sceneId && state.scenes.some((s) => s.id === saved.sceneId)) {
      await selectScene(saved.sceneId, {
        frame: Number.isInteger(saved.frame) ? saved.frame : null,
        pauseAfter: Boolean(saved.paused),
      });
    } else if (typeof saved.liveRecording === "string" && Number.isInteger(saved.frame) && saved.frame > 0) {
      await loadRecordingText(saved.liveRecording, {
        targetFrame: saved.frame,
        pauseAfter: Boolean(saved.paused),
      });
    } else {
      await startBlank({ pauseAfter: Boolean(saved.paused) });
    }
  } else if (urlScene && state.scenes.some((s) => s.id === urlScene)) {
    await selectScene(urlScene, { frame: urlFrame, pauseAfter: urlPaused });
  } else {
    await startBlank({ pauseAfter: urlPaused });
  }

  window.addEventListener("beforeunload", saveSession);
  state.ready = true;
  syncHud();
  lastNow = performance.now();
  runtime.nextFrame(tickLoop);

  const api = {
    getState: () => ({
      ready: state.ready,
      connected: state.connected,
      building: state.building,
      buildId: state.buildId,
      scenesVersion: state.scenesVersion,
      error: state.error,
      sceneId: state.sceneId,
      frame: state.currentFrame,
      totalFrames: state.timeline.totalFrames,
      paused: state.paused,
      diverged: state.diverged,
      collapsed: state.collapsed,
      padFocus: state.padFocus,
      selectedIndex: state.selectedIndex,
      scenes: state.scenes.map((s) => ({ ...s })),
    }),
    selectScene,
    seek: (frame, opts = {}) => seekTo(frame, opts),
    setPaused: (paused) => {
      state.paused = Boolean(paused);
      lastNow = performance.now();
      accumMicros = 0;
      syncHud();
      saveSession();
    },
    step: (n = 1) => stepFrames(n),
    restart: () => restartScene(),
    blank: (opts = {}) => startBlank(opts),
    saveBookmark,
    refreshScenes: () => fetchScenes(),
    exportRecording: (upToFrame = state.currentFrame) => state.timeline.toText(upToFrame),
    fingerprint: () => runtime.getFingerprint(),
  };
  window.kegaDev = api;

  return {
    onUserInput,
    takesKey,
    onResize: () => {
      if (state.ready && !state.seeking && state.paused) {
        runtime.emitFrame({ silent: true });
      }
    },
    api,
  };
}
