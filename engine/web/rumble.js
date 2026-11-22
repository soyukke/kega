// コントローラーの振動 (note_rumble)。engine/kizu/engine/rumble.kizu と同じ規則で、Gamepad.vibrationActuator の
// "dual-rumble" を鳴らす。1 フレームに同じパッドへ何度出しても最後の値で 1 回だけ送り、長さが切れたら止める。
// 同じ強さで出し続ける時は、送った効果の終わりより 50 ms 以上延びた時か、終わりの 20 ms 前に送り直す。
// ?record・?at・?verify では鳴らさず、event_feature にも feature_rumble を入れない。

export const NOTE_RUMBLE = 1016;
export const FEATURE_RUMBLE = 2048;
export const RUMBLE_MAX_MS = 5000;
export const RUMBLE_TOP_UP_MS = 50;
export const RUMBLE_ENDING_MS = 20;
export const RUMBLE_NONE = 0;
export const RUMBLE_PLAY = 1;
export const RUMBLE_HALT = 2;
const SLOTS = 4;

const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
export const rumbleWeak = (packed) => clamp(Math.trunc(packed / 10000), 0, 1000);
export const rumbleStrong = (packed) => clamp(packed % 10000, 0, 1000);

// 鳴らす時・止める時を決める (rumble.kizu の Rumbles と同じ)。topUp は効果に長さを付けて送る host (Web・Mac)。
export function createRumblePlan(topUp) {
  const want = Array.from({ length: SLOTS }, () => ({ weak: 0, strong: 0, end: 0, playing: false, playWeak: 0, playStrong: 0, issued: 0 }));
  return {
    want,
    set(slot, packed, ms, now) {
      if (!(slot >= 0 && slot < SLOTS)) return;
      const r = want[slot];
      r.weak = rumbleWeak(packed);
      r.strong = rumbleStrong(packed);
      const length = Math.min(ms, RUMBLE_MAX_MS);
      r.end = length <= 0 || r.weak + r.strong === 0 ? now : now + length;
    },
    step(slot, now) {
      const r = want[slot];
      if (r.end <= now) {
        if (!r.playing) return RUMBLE_NONE;
        r.playing = false;
        return RUMBLE_HALT;
      }
      if (!r.playing || r.playWeak !== r.weak || r.playStrong !== r.strong) {
        r.playing = true;
        r.playWeak = r.weak;
        r.playStrong = r.strong;
        r.issued = r.end;
        return RUMBLE_PLAY;
      }
      if (topUp && r.end > r.issued && (r.end - r.issued >= RUMBLE_TOP_UP_MS || r.issued - now <= RUMBLE_ENDING_MS)) {
        r.issued = r.end;
        return RUMBLE_PLAY;
      }
      return RUMBLE_NONE;
    },
  };
}

// 振動を出すパッド: 番号 (0..3) ならそのパッド、-1 なら最後に使ったパッド (無ければつながっている最初のパッド)。
export function rumbleTarget(pad, connected, last) {
  if (pad >= 0) return pad < SLOTS && connected(pad) ? pad : -1;
  if (pad !== -1) return -1;
  if (last >= 0 && connected(last)) return last;
  for (let slot = 0; slot < SLOTS; slot++) if (connected(slot)) return slot;
  return -1;
}

export function rumbleSupported(gamepadClass = globalThis.Gamepad) {
  return typeof gamepadClass === "function" && "vibrationActuator" in gamepadClass.prototype;
}

export function createRumble({
  preview = false,
  getGamepads = () => (typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : []),
  supported = rumbleSupported(),
  now = () => performance.now(),
} = {}) {
  const plan = createRumblePlan(true);
  const active = !preview && supported;
  let last = -1;
  const padAt = (slot) => {
    const pad = getGamepads()[slot];
    return pad && pad.connected ? pad : null;
  };
  const play = (slot, weak, strong, duration) => {
    const actuator = padAt(slot)?.vibrationActuator;
    if (!actuator?.playEffect) return;
    actuator.playEffect("dual-rumble", { startDelay: 0, duration, weakMagnitude: weak / 1000, strongMagnitude: strong / 1000 })?.catch?.(() => {});
  };
  const halt = (slot) => {
    const actuator = padAt(slot)?.vibrationActuator;
    if (!actuator) return;
    if (actuator.reset) actuator.reset()?.catch?.(() => {});
    else actuator.playEffect?.("dual-rumble", { startDelay: 0, duration: 0, weakMagnitude: 0, strongMagnitude: 0 })?.catch?.(() => {});
  };
  return {
    featureBit() {
      return active ? FEATURE_RUMBLE : 0;
    },
    // パッドを使った (つないだ・ボタンを押した・スティックを倒した)。
    used(slot) {
      last = slot;
    },
    // 1 フレームの知らせを聞き、振動を送る・止める (知らせの無いフレームも毎フレーム呼ぶ)。
    frame(list = []) {
      if (!active) return;
      const t = Math.round(now());
      for (const n of list) {
        if (n.kind !== NOTE_RUMBLE) continue;
        plan.set(rumbleTarget(n.a, (slot) => padAt(slot) !== null, last), n.b, n.c, t);
      }
      for (let slot = 0; slot < SLOTS; slot++) {
        const act = plan.step(slot, t);
        const r = plan.want[slot];
        if (act === RUMBLE_PLAY) play(slot, r.weak, r.strong, r.end - t);
        else if (act === RUMBLE_HALT) halt(slot);
      }
    },
  };
}
