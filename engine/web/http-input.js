export const HTTP_RESULT = 26;

export function httpInput(deliver, preview) {
  let live = !preview;
  const pending = new Map();
  const completed = new Set();

  function setLive(enabled) {
    live = enabled && !preview;
    if (!live) {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      completed.clear();
    }
  }

  async function request(id, controller, path, body) {
    let bytes = new Uint8Array();
    let status = 0;
    try {
      const url = new URL(path, document.baseURI);
      if (!["https:", "http:"].includes(url.protocol) || url.origin !== location.origin) throw new TypeError("expected a same-origin HTTP URL");
      const response = await fetch(url, {
        method: "POST",
        mode: "same-origin",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      });
      bytes = new Uint8Array(await response.arrayBuffer());
      status = response.status;
    } catch {
      // WHY: a response without a complete HTTP body is a transport failure, including an interrupted download.
    }
    if (pending.get(id) === controller) completed.add({ id, status, bytes });
  }

  function post(id, path, body) {
    if (!live || pending.has(id)) return false;
    const controller = new AbortController();
    pending.set(id, controller);
    void request(id, controller, path, body);
    return true;
  }

  function drain() {
    if (!completed.size) return;
    for (const result of [...completed]) {
      if (!completed.delete(result)) continue;
      pending.delete(result.id);
      deliver(HTTP_RESULT, result.id, result.status, result.bytes);
    }
  }

  return { post, drain, setLive };
}
