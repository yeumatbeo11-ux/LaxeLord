import { el, setText, stopButton } from "../ui/dom.js";
import { worldText } from "../hud/world/texts.js";

/** Tells where auto-run goes, with a button that ends it. */
export class RunBar {
  el: HTMLElement;
  #to = el("strong");
  #hint = el("small");

  constructor(stop: () => void) {
    this.el = el("div", "cr-gather rn-bar", { hidden: true, attrs: { role: "status" } }, el("div", "rn-words", {}, this.#to, this.#hint), stopButton(worldText("runStop"), stop));
  }

  show(to: string, hint: string): void {
    this.el.hidden = !to;
    if (!to) return;
    setText(this.#to, worldText("runTo", { to }));
    setText(this.#hint, hint);
  }
}
