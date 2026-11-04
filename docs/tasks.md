# 整備のタスク

kega で「AI が変更 → 検査 → 見つけたミスをルールにする」を回せるようにするための一覧。ゲームだけの対応は各ゲームの git で管理する。

書き方:

- 始めたら `[~]`、終わったら `[x]`。終わった段がすべて `[x]` になったら、その段を消す (経緯は commit に残る)。
- 増えたら番号を続けて足す。番号は使い回さない。
- 順番は段の上から。段の中は前後してよい。

## 決めること

- [ ] D1 kega に LICENSE を置くか、どのライセンスにするか (K11)
- [ ] D2 kega の下の別の git のゲームも `verify` の対象にするか (K2・K5 のルールで落ちるかは未調査)
- [x] D3 kega と、kega の下の別の git のゲームを GitHub の private に置いた
- [ ] D5 全数のモデル検査: `quint verify` は Java が要る (手元に無い)。今はランダムな実行とグラフの検査だけ。Java を入れるか、CI だけにするか。Quint は npm の公開待ちの設定に合わせて 0.33.0 に固定し、Rust の実行系は取得に失敗するので TypeScript の実行系を使っている
- [ ] D4 作業の線 `keys-shift-symbols` を main に入れて名前を整理するか (main は古い commit のまま)

## 1. コメントを減らす

- [ ] K20 コメントの行数を減らす: `engine/rules/comments-engine.json` の limits (engine 659 行) と、hello・tilt の `verify.json` の limits (132 行・193 行)。`verify.py ratchet` で上限を下げ、0 行で limits から消える

## 2. 検査を増やす

- [ ] K8 釣り合いの検査: 自動の遊び手の結果と、目標の幅を比べる共通の形
- [ ] K13 `kizu ir` の出力で確保の呼び出しを検出できるか調べる (できなければソースの文字列で検査する)

## 3. 仕上げ

- [ ] K9 雛形: `./kega new` で作るゲームが最初から `verify` を通るようにする (`verify.json` は写るが、名前を置き換えると import の順が変わり fmt で落ちる。作った後に `kizu fmt --write` を当てる)
- [ ] K10 ループの配線: Claude Code の hook で `verify` を走らせる。CI は公開するゲームだけ
- [ ] K11 公開の整備: LICENSE (D1)、公開側への漏れの検査 (禁止語の一覧は非公開の側に置く)

## 積み残し

- [ ] K14 Windows の実機で確かめる: 同梱の書体、窓、効果音 (今は build まで)
- [ ] K15 Windows: 起動時に一瞬出るコンソール、大きさを変える時に固まる
- [ ] K16 開発の窓を hello・tilt にも入れる、Windows にも入れる
