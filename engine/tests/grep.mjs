// host がゲームに依存しないかを grep で確かめるテストの道具 (games/*/tests/host.mjs が使う)。パスはリポジトリの根から。

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;

// dir の下の pattern に合うファイル (ビルドの出力 dist、写した engine、音 audio は見ない)。
export function files(dir, pattern) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) {
      if (!["dist", "engine", "audio"].includes(name)) out.push(...files(path, pattern));
    } else if (pattern.test(name)) {
      out.push(path);
    }
  }
  return out;
}

// list のファイルの行に words のどれかがあれば、場所と why を出す。見つけた数を返す。
export function forbid(list, words, why) {
  let found = 0;
  for (const path of list) {
    readFileSync(join(root, path), "utf8")
      .split("\n")
      .forEach((line, k) => {
        const hit = words.find((word) => word.test(line));
        if (hit) {
          found += 1;
          console.error(`${path}:${k + 1}: ${why} (${hit}): ${line.trim()}`);
        }
      });
  }
  return found;
}

export function lines(list) {
  return list.reduce((sum, path) => sum + readFileSync(join(root, path), "utf8").split("\n").length - 1, 0);
}
