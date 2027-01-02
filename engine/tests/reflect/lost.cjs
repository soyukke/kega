const loseContext = (page) => page.evaluate(() => new Promise((done) => {
  const canvas = document.querySelector("#stage canvas");
  const hold = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
  canvas.addEventListener("webglcontextlost", () => setTimeout(() => hold.restoreContext()), { once: true });
  canvas.addEventListener("webglcontextrestored", () => done(), { once: true });
  hold.loseContext();
}));

const farthest = (a, b) => a.reduce((most, value, k) => Math.max(most, Math.abs(value - b[k])), 0);

module.exports = { loseContext, farthest };
