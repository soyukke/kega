// 文言の表。ゲームの texts export が give_text で「key・日本語・英語」を番号の順に渡すので、言語ごとの表にする。
// 画面の文字は「文言の番号と埋める値」で来るので (overlay.js)、ここは番号から引ける表を作るだけ。ゲームに依存しない。

const decoder = new TextDecoder();

// host の import に混ぜる give_text と、受け取った表。
export function textReceiver() {
  const entries = [];
  return {
    entries,
    host: {
      give_text(host, kp, kl, jp, jl, ep, el) {
        const read = (pointer, length) => decoder.decode(host.readBytes(pointer, length));
        entries.push({ key: read(kp, kl), ja: read(jp, jl), en: read(ep, el) });
      },
    },
  };
}

// lang ("ja" / "en") の表。byId は番号から、t は key から引く (key が空の番号は使っていない)。
export function tableOf(entries, lang) {
  const byId = entries.map((e) => e[lang] ?? e.ja);
  const t = Object.fromEntries(entries.flatMap((e, id) => (e.key ? [[e.key, byId[id]]] : [])));
  return { byId, t };
}

// プレイヤーの言語 (?lang=ja|en が優先。無ければブラウザの言語が日本語なら ja、それ以外は en)。
export function chooseLanguage() {
  const forced = new URLSearchParams(location.search).get("lang");
  if (forced === "ja" || forced === "en") return forced;
  return (navigator.language ?? "").toLowerCase().startsWith("ja") ? "ja" : "en";
}
