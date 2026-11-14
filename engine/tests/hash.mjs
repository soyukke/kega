// URL の # を書く係 (engine/web/link.js の hashKeeper) が Safari の上限 (history.replaceState は 10 秒に 100 回まで) を超えないかを確かめる。
// 1 秒に 60 回記号が変わる台本を 20 秒流し、どの 10 秒にも 100 回より多く書かないこと・最後の記号が書かれること・
// replaceState が投げても止まらないことを見る。games/*/tests が呼ぶ。問題があれば文の列を返す。

import { hashKeeper } from "../web/link.js";

export function checkHashRate() {
  const problems = [];
  const times = [];
  let url = "";
  const history = {
    replaceState(state, title, next) {
      times.push(now);
      url = next;
      if (times.filter((t) => t > now - 10000).length > 100) throw new Error("SecurityError");
    },
  };
  let now = 0;
  const quiet = console.error;
  console.error = () => {};
  const keeper = hashKeeper(history, { pathname: "/", search: "" });
  for (let frame = 0; frame < 60 * 20; frame += 1) {
    now = (frame * 1000) / 60;
    keeper.keep(`code${frame}`, now);
  }
  const last = `code${60 * 20 - 1}`;
  for (let frame = 0; frame < 120; frame += 1) {
    now += 1000 / 60;
    keeper.keep(last, now);
  }
  for (const t of times) {
    const count = times.filter((u) => u >= t && u < t + 10000).length;
    if (count > 100) problems.push(`hash: replaceState ${count} times in 10 s from ${Math.round(t)} ms`);
  }
  if (url !== `#${last}`) problems.push(`hash: the last code is not written (${url})`);
  const throwing = hashKeeper({ replaceState() { throw new Error("SecurityError"); } }, { pathname: "/", search: "" });
  try {
    throwing.keep("a", 0);
  } catch {
    problems.push("hash: a throwing replaceState escapes keep");
  } finally {
    console.error = quiet;
  }
  return problems;
}
