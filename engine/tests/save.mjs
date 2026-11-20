// Web の保存 (engine/web/save.js) を node で確かめる。読み込み・成功・失敗・失敗後の再試行と
// 失敗した値の巻き戻し・範囲外の値の無視を見る。games/*/tests が呼ぶ。問題があれば文の列を返す。

import { SAVE_RESULT, createSave } from "../web/save.js";

const NOTE_SAVE = 1001;

export function checkWebSave() {
  const problems = [];
  const check = (ok, message) => {
    if (!ok) problems.push(`web save: ${message}`);
  };

  let raw = JSON.stringify({ 0: 12, 1: -5, bad: 9, 8192: 1, 2: 2 ** 31 });
  let failGet = false;
  let failSet = false;
  let sets = 0;
  const storage = {
    getItem() {
      if (failGet) throw new Error("SecurityError");
      return raw;
    },
    setItem(_key, value) {
      sets += 1;
      if (failSet) throw new Error("QuotaExceededError");
      raw = value;
    },
  };

  const save = createSave(storage, "demo.save");
  const loaded = [];
  save.load((slot, value) => loaded.push([slot, value]));
  check(JSON.stringify(loaded) === JSON.stringify([[0, 12], [1, -5]]), `loaded ${JSON.stringify(loaded)}`);

  // 範囲外の note_save だけなら書かず結果も返さない。
  const ignored = save.apply([
    { kind: NOTE_SAVE, a: -1, b: 1, c: 0 },
    { kind: NOTE_SAVE, a: 8192, b: 1, c: 0 },
    { kind: NOTE_SAVE, a: 3, b: 2 ** 31, c: 0 },
    { kind: 999, a: 0, b: 1, c: 0 },
  ], NOTE_SAVE);
  check(ignored === null && sets === 0, "invalid notes should not write");

  // 1 フレームの複数スロットをまとめて書き、最初のスロットと件数を返す。
  const ok = save.apply([
    { kind: NOTE_SAVE, a: 5, b: 100, c: 0 },
    { kind: NOTE_SAVE, a: 3, b: 200, c: 0 },
  ], NOTE_SAVE);
  check(ok?.result === SAVE_RESULT.ok && ok.slot === 5 && ok.count === 2 && sets === 1, `ok result ${JSON.stringify(ok)}`);
  const afterOk = JSON.parse(raw);
  check(afterOk["5"] === 100 && afterOk["3"] === 200 && afterOk["0"] === 12, `stored after ok ${raw}`);

  // setItem が例外を投げた時は失敗を返し、内部の状態を巻き戻す。
  failSet = true;
  const failed = save.apply([
    { kind: NOTE_SAVE, a: 5, b: 999, c: 0 },
    { kind: NOTE_SAVE, a: 6, b: 777, c: 0 },
  ], NOTE_SAVE);
  check(failed?.result === SAVE_RESULT.failed && failed.slot === 5 && failed.count === 2, `failed result ${JSON.stringify(failed)}`);

  // 同じ値での再試行も再度書き込みを試みる。
  const retryFail = save.apply([{ kind: NOTE_SAVE, a: 5, b: 999, c: 0 }], NOTE_SAVE);
  check(retryFail?.result === SAVE_RESULT.failed && retryFail.slot === 5 && retryFail.count === 1, `retry fail ${JSON.stringify(retryFail)}`);

  // 書けるようになった後に別スロットを書いた時、失敗したスロット (5=999, 6=777) が紛れ込まない。
  failSet = false;
  const otherOk = save.apply([{ kind: NOTE_SAVE, a: 7, b: 42, c: 0 }], NOTE_SAVE);
  check(otherOk?.result === SAVE_RESULT.ok && otherOk.slot === 7 && otherOk.count === 1, `other ok ${JSON.stringify(otherOk)}`);
  const afterOther = JSON.parse(raw);
  check(afterOther["5"] === 100 && afterOther["6"] === undefined && afterOther["7"] === 42, `rollback leaked: ${raw}`);

  // 同じ値で再試行すれば成功して書かれる。
  const retryOk = save.apply([{ kind: NOTE_SAVE, a: 5, b: 999, c: 0 }], NOTE_SAVE);
  check(retryOk?.result === SAVE_RESULT.ok && retryOk.slot === 5 && retryOk.count === 1, `retry ok ${JSON.stringify(retryOk)}`);
  check(JSON.parse(raw)["5"] === 999, `stored after retry ${raw}`);

  // getItem も setItem も例外を投げる環境 (プライベートブラウズ制限など) でも止まらず失敗を返す。
  failGet = true;
  failSet = true;
  const restricted = createSave(storage, "demo.save");
  const none = [];
  restricted.load((slot, value) => none.push([slot, value]));
  const res = restricted.apply([{ kind: NOTE_SAVE, a: 2, b: 1, c: 0 }], NOTE_SAVE);
  check(none.length === 0 && res?.result === SAVE_RESULT.failed && res.slot === 2 && res.count === 1, `restricted ${JSON.stringify(res)}`);

  return problems;
}
