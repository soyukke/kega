# 状態 struct + 決定的な update

## 決定

ゲーム状態を 1 つの struct に持ち、固定 tick の `update(&var World, &Input)` で進め、
`draw(&World, &var DrawList)` で描画コマンドを出す。エンジンが提供するのは型とループの規約だけ。

## 理由

- 所有者が 1 つなので kizu の所有権と素直に合う。相互参照は arena / handle で表せる。
- Luau へは table の table として変換でき、特別な仕組みが要らない。
- `World` の snapshot と clone だけで、リプレイ・比較・探索ができる。

## 選ばなかった案

ECS とシーンツリー。ECS は型消去と動的 query が kizu と Luau 変換の両方で重く、
ミニゲームの実体数では利点が出ない。シーンツリーは親子の相互参照と callback が所有権とぶつかる。
