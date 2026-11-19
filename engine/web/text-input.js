const encoder = new TextEncoder();

export const TEXT_EDIT = 24;
export const TEXT_SUBMIT = 25;

export function textInput(deliver) {
  let editor;
  const editingKeys = new Set();
  const gameKeys = new Set();

  function close() {
    if (!editor) return;
    const { form, previous } = editor;
    editor = null;
    form.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }

  function open(id, initial, label, submitLabel) {
    if (editor?.id === id) return;
    close();
    const form = document.createElement("form");
    form.className = "kega-text-input";
    form.style.cssText = "position:fixed;z-index:2147483647;bottom:env(safe-area-inset-bottom,0px);left:50%;transform:translateX(-50%);display:flex;align-items:center;width:min(32rem,96%);padding:.5rem;gap:.5rem;box-sizing:border-box;background:Canvas;color:CanvasText";
    const field = document.createElement("textarea");
    field.value = initial;
    field.setAttribute("aria-label", label);
    field.placeholder = label;
    field.style.cssText = "flex:1;min-width:0;font-size:16px";
    const button = document.createElement("button");
    button.type = "submit";
    button.textContent = submitLabel;
    form.append(field, button);
    let composing = false;
    let last = field.value;
    const changed = () => {
      if (editor?.form !== form || composing || last === field.value) return;
      last = field.value;
      deliver(TEXT_EDIT, id, 0, encoder.encode(last));
    };
    field.addEventListener("compositionstart", () => { composing = true; });
    field.addEventListener("compositionend", () => {
      composing = false;
      changed();
    });
    field.addEventListener("input", (event) => { if (!event.isComposing) changed(); });
    field.addEventListener("keydown", (event) => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        if (!event.repeat) form.requestSubmit();
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!composing && editor?.form === form) deliver(TEXT_SUBMIT, id, 0, encoder.encode(field.value));
    });
    editor = { id, form, previous: document.activeElement };
    document.body.append(form);
    field.focus({ preventScroll: true });
  }

  function takesKey(event, down) {
    const key = event.code || event.key;
    if (down) {
      if (editor || event.target?.closest?.("form.kega-text-input")) {
        if (!gameKeys.has(key)) editingKeys.add(key);
        return true;
      }
      editingKeys.delete(key);
      gameKeys.add(key);
      return false;
    }
    if (gameKeys.delete(key)) return false;
    return editingKeys.delete(key) || !!editor;
  }

  return { open, close, takesKey };
}
