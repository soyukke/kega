// 最大フレームレート (知らせ note_max_fps)。番号と決まりは engine/kizu/engine/frame_pace.kizu と同じ。
// Mac・Windows は次のコマまで眠るが、Web は requestAnimationFrame を間引く: 早く来たコマは描かずに飛ばす。
// ?record・?at・?verify では間引かず、event_feature にも feature_max_fps を入れない。

export const NOTE_MAX_FPS = 1018;
export const FEATURE_MAX_FPS = 8192;
export const MAX_FPS_LOWEST = 10;
export const MAX_FPS_HIGHEST = 1000;
// WHY: requestAnimationFrame の時刻は 1 ms ほどぶれるので、上限ちょうどのコマを次のコマへ回さない。
export const PACE_SLACK = 0.002;

export function maxFpsValue(fps) {
  if (fps <= 0) return 0;
  return Math.min(MAX_FPS_HIGHEST, Math.max(MAX_FPS_LOWEST, fps));
}

// kizu の FramePace と同じ。時刻は秒。
export function createFramePace() {
  const pace = { fps: 0, next: 0, started: false };
  return {
    pace,
    hear(list) {
      for (const n of list) {
        if (n.kind !== NOTE_MAX_FPS) continue;
        const fps = maxFpsValue(n.a);
        if (fps !== pace.fps) {
          pace.fps = fps;
          pace.started = false;
        }
      }
    },
    wait(now) {
      if (pace.fps <= 0 || !pace.started || pace.next <= now) return 0;
      return pace.next - now;
    },
    frame(now) {
      if (pace.fps <= 0) {
        pace.started = false;
        return;
      }
      const interval = 1 / pace.fps;
      if (!pace.started || now - pace.next > interval) {
        pace.next = now + interval;
        pace.started = true;
        return;
      }
      pace.next += interval;
    },
  };
}

// Web の host が使う形: ready(now) が false のコマは描かない。preview では何もしない。
export function createWebPace({ preview }) {
  const inner = createFramePace();
  return {
    featureBit: () => (preview ? 0 : FEATURE_MAX_FPS),
    hear(list) {
      if (!preview) inner.hear(list);
    },
    ready(nowMs) {
      const now = nowMs / 1000;
      if (inner.wait(now) > PACE_SLACK) return false;
      inner.frame(now);
      return true;
    },
  };
}
