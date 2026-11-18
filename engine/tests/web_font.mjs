// ゲームの wasm が渡す書体 (browser の binding の font) を node で聞き、JSON で出す (tools/text_card.py が card.html に渡す)。
//   node engine/tests/web_font.mjs <web/dist>

import { loadWasm } from "./wasm.mjs";

const decoder = new TextDecoder();
let font = {};
const exports = await loadWasm(process.argv[2], {
  give_font(h, file, fileLength, family, familyLength) {
    const name = decoder.decode(h.readBytes(file, fileLength));
    if (name) font = { file: name, family: decoder.decode(h.readBytes(family, familyLength)) };
  },
});
exports.font?.();
process.stdout.write(JSON.stringify(font));
