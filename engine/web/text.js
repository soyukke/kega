// 文言の表。ゲームの texts export が give_text で「key・日本語・英語」を番号の順に渡す (wasm に焼いた表)。
// 3 つ目からの言語 (と、焼かずに置く言語) は texts/<言語>.txt (「key=文」の行) から読む。どれがあるかは build が engine/texts.txt に書く。
// 画面の文字は「文言の番号と埋める値」で来るので (overlay.js)、ここは番号から引ける表を作るだけ。ゲームに依存しない。
// 言語の番号と引く順は kizu の languages.kizu・words.kizu と同じ。

const decoder = new TextDecoder();

// 言語の番号 (kizu の language_ja = 1 ...) の言語コード。
export const CODES = ["", "ja", "en", "zh-CN", "zh-TW", "ko", "de", "es", "fr", "pl", "pt-BR", "ru", "it", "tr", "uk", "th", "vi"];
export const LANGUAGE = Object.fromEntries(CODES.flatMap((code, n) => (code ? [[code, n]] : [])));

// host の import に混ぜる give_text・give_language_font と、受け取った表。
export function textReceiver() {
  const entries = [];
  const fonts = {};
  return {
    entries,
    fonts,
    host: {
      give_text(host, kp, kl, jp, jl, ep, el) {
        const read = (pointer, length) => decoder.decode(host.readBytes(pointer, length));
        entries.push({ key: read(kp, kl), ja: read(jp, jl), en: read(ep, el) });
      },
      give_language_font(host, language, fp, fl, ap, al) {
        const read = (pointer, length) => decoder.decode(host.readBytes(pointer, length));
        const file = read(fp, fl);
        if (file && CODES[language]) fonts[CODES[language]] = { file, family: read(ap, al) };
      },
    },
  };
}

// texts/<言語>.txt を key → 文にする (# で始まる行と空の行は飛ばす。文の中の \n は改行、\\ は \)。
export function parseTexts(source) {
  const out = new Map();
  for (const raw of source.replace(/^﻿/, "").split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const equal = line.indexOf("=");
    if (!line || line.startsWith("#") || equal < 0) continue;
    out.set(line.slice(0, equal), line.slice(equal + 1).replace(/\\(n|\\)/g, (_, c) => (c === "n" ? "\n" : "\\")));
  }
  return out;
}

// lang (言語コード) の表。byId は番号から、t は key から引く (key が空の番号は使っていない)。files は言語コード → parseTexts の表。
// 引く順: その言語のファイル → (日本語なら) 焼いた日本語 → 英語のファイル → 焼いた英語 → 焼いた日本語。
export function tableOf(entries, lang, files = {}) {
  const own = lang === "en" ? null : files[lang];
  const english = files.en;
  const byId = entries.map((e) => own?.get(e.key) ?? (lang === "ja" && e.ja ? e.ja : undefined) ?? english?.get(e.key) ?? (e.en || e.ja));
  const t = Object.fromEntries(entries.flatMap((e, id) => (e.key ? [[e.key, byId[id]]] : [])));
  return { byId, t };
}

// 表がある言語 (焼いた日本語・英語と、texts/ のファイル)。
export function languagesOf(entries, listed) {
  const out = new Set(listed);
  if (entries.some((e) => e.ja)) out.add("ja");
  if (entries.some((e) => e.en)) out.add("en");
  return out;
}

// OS やブラウザの言語 ("zh-Hant-TW" など) を言語コードに (無ければ "")。kizu の language_from_locale と同じ。
export function codeOf(locale) {
  const l = (locale ?? "").toLowerCase();
  if (l.startsWith("zh")) return /hant|tw|hk|mo/.test(l) ? "zh-TW" : "zh-CN";
  if (l.startsWith("pt")) return "pt-BR";
  return CODES.find((code) => code && code.slice(0, 2).toLowerCase() === l.slice(0, 2)) ?? "";
}

// プレイヤーの言語 (?lang=<コード> が優先。無ければブラウザの言語。表が無ければ英語、それも無ければ表のある最初の言語)。
export function chooseLanguage(available = new Set(["ja", "en"])) {
  const forced = codeOf(new URLSearchParams(location.search).get("lang"));
  if (available.has(forced)) return forced;
  for (const locale of navigator.languages ?? [navigator.language]) {
    const code = codeOf(locale);
    if (available.has(code)) return code;
  }
  if (available.has("en")) return "en";
  return CODES.find((code) => available.has(code)) ?? "en";
}
