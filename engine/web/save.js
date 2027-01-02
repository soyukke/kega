import { BOX_SLOTS, boxKey, fromBase64, openBox, sealBox, toBase64 } from "./save-box.js";

export const SAVE_RESULT = { ok: 0, failed: 1 };

// WHY: Cookie を全部止めた設定と sandbox の iframe では、localStorage を読むだけで SecurityError になる。
export function pageStorage(page = globalThis) {
  try {
    return page.localStorage;
  } catch {
    return null;
  }
}

export const saveOk = (slot, value) => Number.isInteger(slot) && slot >= 0 && slot < 8192 && Number.isInteger(value) && Math.abs(value) < 2 ** 31;

function pickSlots(entries) {
  const slots = {};
  for (const [slot, value] of entries) {
    if (saveOk(Number(slot), value)) slots[Number(slot)] = value;
  }
  return slots;
}

function packSlots(slots) {
  const entries = Object.entries(slots);
  const view = new DataView(new ArrayBuffer(entries.length * 8));
  entries.forEach(([slot, value], k) => {
    view.setInt32(k * 8, Number(slot), true);
    view.setInt32(k * 8 + 4, value, true);
  });
  return new Uint8Array(view.buffer);
}

function unpackSlots(payload) {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  return pickSlots(Array.from({ length: payload.length >> 3 }, (_, k) => [view.getInt32(k * 8, true), view.getInt32(k * 8 + 4, true)]));
}

function plainSlots(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? pickSlots(Object.entries(parsed)) : null;
  } catch {
    return null;
  }
}

export function encodeSlots(name, slots) {
  return toBase64(sealBox(boxKey(name), BOX_SLOTS, new Uint8Array(), packSlots(slots)));
}

export function decodeSlots(name, text) {
  const bytes = typeof text === "string" ? fromBase64(text) : null;
  const box = bytes && openBox(boxKey(name), BOX_SLOTS, bytes);
  return box ? unpackSlots(box.payload) : null;
}

export function createSave(storage, key, name = key.replace(/\.save$/, "")) {
  const backupKey = `${key}.bak`;
  const read = (at) => {
    try {
      return storage.getItem(at);
    } catch {
      return null;
    }
  };
  const write = (at, text) => {
    try {
      storage.setItem(at, text);
      return true;
    } catch {
      return false;
    }
  };

  let saved = {};
  let good = null;
  const text = read(key);
  if (typeof text === "string") {
    const main = decodeSlots(name, text);
    const backup = main ?? decodeSlots(name, read(backupKey));
    const plain = backup ?? plainSlots(text);
    saved = plain ?? {};
    if (main) good = text;
    else if (backup) console.warn(`save: ${key} is damaged, using ${backupKey}`);
    else if (!plain) console.warn(`save: ${key} is damaged`);
    else {
      const sealed = encodeSlots(name, plain);
      if (write(key, sealed)) {
        good = sealed;
        write(backupKey, sealed);
      }
    }
  }

  return {
    load(onEntry) {
      for (const [slot, value] of Object.entries(saved)) onEntry(Number(slot), value);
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
      const sealed = encodeSlots(name, next);
      if (good !== null) write(backupKey, good);
      const ok = write(key, sealed);
      if (ok) {
        saved = next;
        good = sealed;
      }
      return { result: ok ? SAVE_RESULT.ok : SAVE_RESULT.failed, slot: first, count };
    },
  };
}
