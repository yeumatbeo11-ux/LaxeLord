import { el, closeButton } from "./dom.js";
import { trimToFit } from "./text-fit.js";
import type { UiContext } from "./context.js";

const CHAT_MAX_LINES = 100;
const CHAT_FRESH_MS = 9e3;
const CHAT_MAX_BYTES = 63;

export class Chat {
  el: HTMLElement;
  toggle: HTMLButtonElement;
  #log: HTMLDivElement;
  #input: HTMLInputElement;

  constructor({ text, fits, emit }: Pick<UiContext, "text" | "fits" | "emit">) {
    this.#log = el("div", "lx-chat-log", { attrs: { role: "log", "aria-label": text.chat, tabindex: "-1" } });
    this.#input = el("input", "lx-input", {
      type: "text",
      dir: "auto",
      placeholder: text.chatHint,
      autocomplete: "off",
      enterKeyHint: "send",
      attrs: { "aria-label": text.chat },
    });
    this.toggle = el("button", "lx-icon lx-chat-toggle", {
      type: "button",
      title: text.chat,
      onclick: () => (this.isOpen ? this.close() : this.open()),
      attrs: { "aria-label": text.chat, "aria-expanded": "false" },
    });
    const close = closeButton("lx-chat-close", text.closeChat, () => this.close());
    const form = el("form", "lx-chat-form", {}, this.#input, el("button", "lx-chat-send", { type: "submit" }, text.send), close);
    this.el = el("section", "lx-chat", { attrs: { "aria-label": text.chat } }, this.#log, form);
    const trim = (): void => {
      const value = trimToFit(this.#input.value, CHAT_MAX_BYTES, fits);
      if (value !== this.#input.value) this.#input.value = value;
    };
    this.#input.oninput = (e) => {
      if (!(e as InputEvent).isComposing) trim();
    };
    this.#input.addEventListener("compositionend", trim);
    this.#input.onkeydown = (e) => {
      if (e.key === "Escape") this.close();
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      trim();
      const said = this.#input.value.trim();
      this.#input.value = "";
      if (said) emit({ t: "chat", text: said });
      this.close();
    };
  }

  get isOpen(): boolean {
    return this.el.classList.contains("is-open");
  }

  open(): void {
    this.#setOpen(true);
    this.#input.focus();
  }

  close(): void {
    this.#input.blur();
    this.#setOpen(false);
  }

  #setOpen(on: boolean): void {
    this.el.classList.toggle("is-open", on);
    this.toggle.setAttribute("aria-expanded", String(on));
    this.#log.scrollTop = this.#log.scrollHeight;
  }

  add(kind: string, from: string, said: string): void {
    const atBottom = this.#log.scrollHeight - this.#log.scrollTop - this.#log.clientHeight < 24;
    const line = el("p", `is-${kind} is-fresh`, { dir: "auto" }, from && el("b", "", { dir: "auto" }, `${from}: `), said);
    setTimeout(() => line.classList.remove("is-fresh"), CHAT_FRESH_MS);
    for (this.#log.append(line); this.#log.childElementCount > CHAT_MAX_LINES; ) this.#log.firstElementChild!.remove();
    if (atBottom || !this.isOpen) this.#log.scrollTop = this.#log.scrollHeight;
  }

  clear(): void {
    this.#log.replaceChildren();
  }
}
