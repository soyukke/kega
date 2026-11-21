// ゲーム固有の知らせ (kind < 1000) を Web の呼び出し側 (start の config.onNote) へ届ける。
// ?record・?at・?verify では呼ばず、feature_on_note も立てない (録画と静止画の見た目を変えない)。
// #stage の上に重ねた DOM 要素の操作は、舞台のキャンバス入力と分離する。

export const FEATURE_ON_NOTE = 512;
export const ENGINE_NOTE_MIN = 1000;

export function createHostNotes({ onNote = null, preview = false, context = () => ({}) } = {}) {
  const enabled = typeof onNote === "function" && !preview;
  return {
    enabled,
    featureBit() {
      return enabled ? FEATURE_ON_NOTE : 0;
    },
    deliver(list) {
      if (!enabled) return;
      let ctx = null;
      for (const n of list) {
        if (n.kind >= ENGINE_NOTE_MIN) continue;
        ctx ??= context();
        onNote(n.kind, n.a, n.b, n.c, ctx);
      }
    },
  };
}

export function isStageSurface(target, stage, canvas, layer) {
  return !target || target === stage || target === canvas || target === layer;
}

function isContainableNode(target, stage) {
  if (!target || typeof target !== "object") return false;
  const stageNode = stage?.ownerDocument?.defaultView?.Node;
  const NodeCtor = typeof stageNode === "function" ? stageNode : typeof Node === "function" ? Node : null;
  if (NodeCtor) return target instanceof NodeCtor;
  if (target.window === target) return false;
  if (typeof EventTarget === "function" && target instanceof EventTarget && typeof target.nodeType !== "number") return false;
  if (typeof stage?.nodeType === "number" && typeof target.nodeType !== "number") return false;
  return true;
}

export function isStageOverlayTarget(target, stage, canvas, layer) {
  if (!target || isStageSurface(target, stage, canvas, layer) || typeof stage?.contains !== "function") return false;
  if (!isContainableNode(target, stage)) return false;
  return Boolean(stage.contains(target));
}
