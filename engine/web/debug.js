// ?debug で開くと画面の上に出す表示: 起きたエラー (入口・文・stack の頭)、0.25 秒以上のコマの止まり、WebGL の context が失われたか、
// 最後のコマからの秒数。スマホのように console を見られない所で、画面を撮ってもらえば原因が分かる。
// ?debug でない時は何も出さない。

const STALL_MS = 250;
const KEEP = 8;
const STACK_LINES = 4;

const idle = { frame() {}, error() {}, guard: (name, callback) => callback };

export function startDebug(on) {
  if (!on) return idle;
  const panel = document.createElement("pre");
  panel.id = "kega-debug";
  panel.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;margin:0;padding:6px 8px;max-width:100vw;max-height:60vh;overflow:hidden;" +
    "background:rgba(0,0,0,.78);color:#fff;font:12px/1.35 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;pointer-events:none";
  document.body.append(panel);
  const errors = [];
  const stalls = [];
  let lastFrame = 0;
  let frames = 0;
  let contextLost = 0;
  const clock = () => (performance.now() / 1000).toFixed(2);
  const remember = (list, line) => {
    list.push(line);
    if (list.length > KEEP) list.shift();
  };
  function error(entry, thrown) {
    const message = thrown?.message ?? String(thrown);
    const stack = String(thrown?.stack ?? "").split("\n").filter((line) => line.trim() && !line.includes(message)).slice(0, STACK_LINES);
    remember(errors, [`${clock()} s [${entry}] ${message}`, ...stack.map((line) => `  ${line.trim()}`)].join("\n"));
    show();
  }
  function show() {
    const since = lastFrame ? ((performance.now() - lastFrame) / 1000).toFixed(2) : "-";
    panel.textContent = [
      `コマ ${frames}  最後のコマから ${since} s  WebGL の context: ${contextLost ? `失われた (${contextLost} 回)` : "ok"}`,
      ...(stalls.length ? ["コマの止まり:", ...stalls] : []),
      ...(errors.length ? ["エラー:", ...errors] : []),
    ].join("\n");
  }
  window.addEventListener("error", (event) => error("window", event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => error("promise", event.reason));
  document.addEventListener("webglcontextlost", () => {
    contextLost += 1;
    show();
  }, true);
  setInterval(show, 250);
  show();
  return {
    frame(now) {
      if (lastFrame && now - lastFrame >= STALL_MS) remember(stalls, `${clock()} s に ${Math.round(now - lastFrame)} ms`);
      lastFrame = now;
      frames += 1;
    },
    error,
    guard: (name, callback) => (...args) => {
      try {
        return callback(...args);
      } catch (thrown) {
        console.error(name, thrown);
        error(name, thrown);
        return undefined;
      }
    },
  };
}
