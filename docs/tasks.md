# 整備のタスク

kega で「AI が変更 → 検査 → 見つけたミスをルールにする」を回せるようにするための一覧。ゲームだけの対応は各ゲームの git で管理する。

書き方:

- 始めたら `[~]`、終わったら `[x]`。終わったセクションがすべて `[x]` になったら、そのセクションを消す (経緯は commit に残る)。
- 増えたら番号を続けて足す。番号は使い回さない。
- 順番はセクションの上から。セクションの中は前後してよい。

## 決めること

- [ ] D1 kega に LICENSE を置くか、どのライセンスにするか (K11)
- [ ] D2 kega の下の別の git のゲームも `verify` の対象にするか (K2・K5 のルールで落ちるかは未調査)
- [x] D3 kega と、kega の下の別の git のゲームを GitHub の private に置いた
- [x] D5 全数のモデル検査: `tools/tla.py` が TLA+ を書き出して TLC で回す (`PATH` の `tlc` か nixpkgs の `tlaplus`)。Quint はやめた (Node と npx が要り、起動が遅い)
- [ ] D6 CI (`.github/workflows/verify.yml`) は push していないので一度も動いていない。private の間に Actions の時間を使って試すか
- [ ] D4 作業の線 `keys-shift-symbols` を main に入れて名前を整理するか (main は古い commit のまま)

## 3. 仕上げ

- [ ] K11 公開の整備: LICENSE (D1)

## 積み残し

- [ ] K14 Windows の実機で確かめる: 同梱のフォント、ウィンドウ、効果音 (今は build まで)
- [ ] K15 Windows: 起動時に一瞬出るコンソール、大きさを変える時に固まる
- [ ] K16 開発ウィンドウを hello・tilt にも入れる、Windows にも入れる
- [~] K17 ゲームを kega の外に置けるようにする (コマンドとツールがフォルダを受け、中に置いた kega のバージョンで build する)。残り: 外のゲームで Roblox の `lint` を確かめる、`new` で外に作る
