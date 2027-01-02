// 外部 URL を既定ブラウザ (新しいタブ) で開く。
// http:// か https:// のみ許可する (engine/kizu/engine/urls.kizu と同じ規則)。
// Web では note_open_url が次のコマ (requestAnimationFrame) で届くため、
// モバイルブラウザ等で userActivation が無い時や window.open が弾かれた時は覚えておき、
// 次の touchend / click / pointerup で開く。タッチの pointerup は見送り、開けない時は a 要素のクリックへ落とす。

export const MAX_URLS = 64;
export const MAX_URL_BYTES = 2048;
const KEEP_MS = 10000;
const GESTURES = ["pointerup", "touchend", "click"];

export function isAllowedUrl(url) {
  if (typeof url !== "string" || url.length > MAX_URL_BYTES) return false;
  const head = url.startsWith("https://") ? 8 : url.startsWith("http://") ? 7 : 0;
  if (head === 0 || url.length <= head) return false;
  const first = url.charCodeAt(head);
  if (first === 47 || first === 63 || first === 35) return false;
  for (let k = head; k < url.length; k += 1) {
    const b = url.charCodeAt(k);
    if (b <= 32 || b >= 127 || b === 34 || b === 60 || b === 62 || b === 92 || b === 96) return false;
  }
  return true;
}

export function createUrlOpener({
  preview = false,
  targetWindow = typeof window !== "undefined" ? window : null,
  targetDocument = typeof document !== "undefined" ? document : null,
  navigatorObject = typeof navigator !== "undefined" ? navigator : null,
  now = () => performance.now(),
  keepMs = KEEP_MS,
} = {}) {
  const urls = [];
  let pending = null;
  let pendingAt = 0;

  const openWindow = (url) => {
    if (!targetWindow?.open) return false;
    const opened = targetWindow.open(url, "_blank");
    if (!opened) return false;
    try {
      opened.opener = null;
    } catch {}
    return true;
  };

  const openAnchor = (url) => {
    const doc = targetDocument ?? targetWindow?.document ?? null;
    if (!doc?.createElement) return false;
    const anchor = doc.createElement("a");
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    if (anchor.style) anchor.style.display = "none";
    const parent = doc.body ?? doc.documentElement;
    parent?.appendChild?.(anchor);
    anchor.click?.();
    anchor.remove?.();
    return true;
  };

  const flush = (event) => {
    if (!pending) return;
    if (event?.type === "pointerup" && event?.pointerType === "touch") return;
    const url = pending;
    if (now() - pendingAt > keepMs) {
      pending = null;
      return;
    }
    pending = null;
    if (!openWindow(url)) openAnchor(url);
  };

  if (!preview && targetWindow?.addEventListener) {
    for (const kind of GESTURES) targetWindow.addEventListener(kind, flush, true);
  }

  return {
    register(id, url) {
      if (!Number.isInteger(id) || id < 0 || id >= MAX_URLS) return;
      urls[id] = isAllowedUrl(url) ? url : "";
    },
    hasAny() {
      return urls.some(Boolean);
    },
    get(id) {
      if (!Number.isInteger(id) || id < 0 || id >= MAX_URLS) return "";
      return urls[id] || "";
    },
    open(id) {
      if (preview) return false;
      const url = this.get(id);
      if (!url) return false;
      const activation = navigatorObject?.userActivation;
      if ((!activation || activation.isActive) && openWindow(url)) {
        pending = null;
        return true;
      }
      pending = url;
      pendingAt = now();
      return false;
    },
    dispose() {
      pending = null;
      if (!preview && targetWindow?.removeEventListener) {
        for (const kind of GESTURES) targetWindow.removeEventListener(kind, flush, true);
      }
    },
  };
}
