// Web の保存 (localStorage)。場所 0..8191、値 |値| < 2^31 (どの host も同じ。kizu の save_ok)。
// 1 フレームに出た note_save をまとめて 1 度に書き、成功・失敗を event_save_result の形 ({ result, slot, count }) で返す。

export const SAVE_RESULT = { ok: 0, failed: 1 };

export const saveOk = (slot, value) => Number.isInteger(slot) && slot >= 0 && slot < 8192 && Number.isInteger(value) && Math.abs(value) < 2 ** 31;

export function createSave(storage, key) {
  let saved = {};
  try {
    const parsed = JSON.parse(storage.getItem(key));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) saved = parsed;
  } catch {
    saved = {};
  }
  return {
    load(onEntry) {
      for (const [slot, value] of Object.entries(saved)) {
        const at = Number(slot);
        if (saveOk(at, value)) onEntry(at, value);
        else delete saved[slot];
      }
    },
    apply(notes, noteSaveKind) {
      const next = { ...saved };
      let first = -1;
      let count = 0;
      for (const n of notes) {
        if (n.kind === noteSaveKind && saveOk(n.a, n.b)) {
          if (first < 0) first = n.a;
          count += 1;
          next[n.a] = n.b;
        }
      }
      if (count === 0) return null;
      let ok = false;
      try {
        storage.setItem(key, JSON.stringify(next));
        saved = next;
        ok = true;
      } catch {
        // 保存できなくても今回は続ける。失敗は event_save_result でゲームへ返す。
      }
      return { result: ok ? SAVE_RESULT.ok : SAVE_RESULT.failed, slot: first, count };
    },
  };
}
