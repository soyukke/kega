import { test } from "node:test";
import assert from "node:assert/strict";
import { splitFirst } from "../web/first-assets.js";

test("一覧が無ければ全部を始める前に読む", () => {
  assert.deepEqual(splitFirst(["a", null, "b"], undefined), { now: ["a", null, "b"], later: [null, null, null] });
});

test("一覧の物だけを先に読み、残りを裏で読む (番号の位置はそのまま)", () => {
  assert.deepEqual(splitFirst([null, "a", "b", "c"], ["c"]), { now: [null, null, null, "c"], later: [null, "a", "b", null] });
});

test("空の一覧なら全部を裏で読む", () => {
  assert.deepEqual(splitFirst(["a", "b"], []), { now: [null, null], later: ["a", "b"] });
});

test("曲の名前は層のファイルに広げる", () => {
  const files = ["hit", "bgm_title", "bgm_title_top", "bgm_play"];
  const expand = (name) => (files.includes(name) ? [name] : files.filter((file) => file === `bgm_${name}` || file.startsWith(`bgm_${name}_`)));
  assert.deepEqual(splitFirst(files, ["title"], expand), { now: [null, "bgm_title", "bgm_title_top", null], later: ["hit", null, null, "bgm_play"] });
});

test("読む物に無い名前は投げる (書き間違いを始めに見つける)", () => {
  assert.throws(() => splitFirst(["a"], ["a", "nope"]), /nope/);
});
