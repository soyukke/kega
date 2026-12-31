// テストで browser (wasm) 版を node に読み込む。host の関数は渡したものだけを使い、残りは何もしない関数にする
// (描画コマンドや知らせを受け取らなくてよいテストのため)。

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function loadWasm(dist, known = {}, write = () => true) {
  const { instantiateKizu } = await import(pathToFileURL(resolve(dist, "app.mjs")).href);
  const bytes = readFileSync(join(dist, "app.wasm"));
  const host = {};
  for (const { module, name } of WebAssembly.Module.imports(new WebAssembly.Module(bytes))) {
    if (module === "host") host[name] = known[name] ?? (() => {});
  }
  const program = await instantiateKizu(bytes, { write, host });
  program.start();
  return program.exports;
}
