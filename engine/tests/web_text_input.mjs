import { byteInput } from "../engine/byte-input.js";
import { textInput, TEXT_EDIT, TEXT_SUBMIT } from "../engine/text-input.js";

export function checkTextInput() {
  const events = [];
  const bytes = byteInput((kind, id, status, size) => {
    const copy = new Uint8Array(size);
    const memory = { writeBytes(at, chunk) { copy.set(chunk, at); return chunk.length; } };
    for (let offset = 0; offset < size; offset += 2) {
      equal(bytes.read(memory, offset, offset, 2), Math.min(2, size - offset));
    }
    events.push([kind, id, status, new TextDecoder().decode(copy)]);
  });
  const editor = textInput(bytes.deliver);
  try {
    editor.open(7, "", "本文", "送信");
    const field = document.querySelector(".kega-text-input textarea");
    const press = (extra) => {
      const key = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", cancelable: true, ...extra });
      field.dispatchEvent(key);
      return key.defaultPrevented;
    };
    field.dispatchEvent(new Event("compositionstart"));
    field.value = "からあげ";
    field.dispatchEvent(new InputEvent("input", { isComposing: true }));
    equal(press({ ctrlKey: true, isComposing: true }), false);
    equal(press({}), false);
    equal(events, []);
    field.value = "唐揚げ";
    field.dispatchEvent(new Event("compositionend"));
    field.dispatchEvent(new InputEvent("input"));
    equal(events, [[TEXT_EDIT, 7, 0, "唐揚げ"]]);
    field.value += "🍋";
    field.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
    editor.open(7, "古い値", "本文", "送信");
    equal(field.value, "唐揚げ🍋");
    equal(press({ ctrlKey: true }), true);
    equal(press({ ctrlKey: true, repeat: true }), true);
    equal(press({ metaKey: true }), true);
    document.querySelector(".kega-text-input button").click();
    equal(events.slice(1), [[TEXT_EDIT, 7, 0, field.value], ...Array(3).fill([TEXT_SUBMIT, 7, 0, field.value])]);
    const arrow = { code: "ArrowDown" };
    equal(editor.takesKey(arrow, true), true);
    editor.close();
    equal(editor.takesKey(arrow, false), true);
    equal(editor.takesKey(arrow, true), false);
    editor.open(8, "", "本文", "送信");
    equal(editor.takesKey(arrow, false), false);
  } finally {
    editor.close();
  }
}

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`text input: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
  }
}
