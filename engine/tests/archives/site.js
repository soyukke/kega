import { start } from "./engine/host.js";

start({
  dist: new URL("./dist/", import.meta.url),
  name: "demo",
  scene: false,
  assetBuffers: [new TextEncoder().encode(window.script)],
});
