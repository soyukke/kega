# Luau へは kizu IR から変換する

## 決定

Roblox 向けの Luau は `kizu ir` の出力から生成する。wasm を経由しない。

## 理由

Roblox は wasm を実行できない。wasm → Luau 変換 (Wasynth など) は線形メモリを丸ごと
エミュレートするので、出力が巨大で遅い (SM64 の移植例で約 50MB、描画と音は手書き Luau に
移していた)。IR からなら struct → table、enum → number のように Luau らしいコードを出せる。

## 選ばなかった案

wasm → Luau 変換ツールの利用。
