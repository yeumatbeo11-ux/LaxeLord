import { closeButton, el, setText } from "../../ui/dom.js";
import { worldText } from "./texts.js";

export class WorldWindow {
  title = el("h2", "lx-plate");
  body = el("div", "lw-body");
  foot = el("div", "lw-foot");
  el: HTMLElement;

  constructor(className: string, title: string, onClose: () => void) {
    this.title.textContent = title;
    const close = closeButton("lw-close is-corner", worldText("close"), onClose);
    this.el = el(
      "section",
      `lx-panel lw-window ${className}`,
      { hidden: true, attrs: { role: "dialog", "aria-label": title } },
      this.title,
      close,
      this.body,
      this.foot,
    );
  }

  setTitle(text: string): void {
    setText(this.title, text);
    this.el.setAttribute("aria-label", text);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }
}
