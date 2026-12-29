import { button, el } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { formatCount } from "../../hud/parts.js";
import { duelSetupForm } from "./duel-setup.js";
import type { SocialContext } from "./social-context.js";

export class SocialDialog {
  ctx: SocialContext;
  el = el("div", "lx-shade", { hidden: true });
  #duelFor: string | null = null;
  #onClose: (() => void) | null = null;

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
    this.el.onkeydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      }
    };
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  confirm(text: string, label: string, run: () => void): void {
    const cancel = button(this.ctx.model.text.cancel, "", () => this.close());
    this.#show(
      label,
      null,
      el("p", "", {}, text),
      el(
        "div",
        "lx-row",
        {},
        button(label, "is-danger", () => {
          this.#hide();
          run();
        }),
        cancel,
      ),
    );
    cancel.focus();
  }

  open(title: string, ...body: (Node | null)[]): void {
    this.#show(title, null, ...body);
  }

  close(): void {
    const onClose = this.#onClose;
    this.#hide();
    onClose?.();
  }

  #hide(): void {
    this.el.hidden = true;
    this.#onClose = null;
    this.el.replaceChildren();
  }

  #show(title: string, onClose: (() => void) | null, ...body: (Node | null)[]): void {
    this.el.replaceChildren(
      el(
        "div",
        "lx-panel lx-dialog",
        { attrs: { role: "dialog", "aria-modal": "true", "aria-label": title } },
        el("h1", "lx-plate", {}, title),
        ...body,
      ),
    );
    this.#onClose = onClose;
    this.el.hidden = false;
  }

  draw(): void {
    const { model } = this.ctx;
    const { text, duelSetup } = model;
    if (duelSetup === this.#duelFor) return;
    this.#duelFor = duelSetup;
    if (duelSetup === null) {
      if (this.isOpen) this.#hide();
      return;
    }
    const limit = this.ctx.duelLimit();
    if (limit !== null) {
      const form = duelSetupForm({
        limit,
        intro: text.duelText,
        have: formatArgs(text.youHave, formatCount(model.money)),
        challenge: text.challenge,
        cancel: text.cancel,
        send: (bet, flags) => {
          model.challenge(bet, flags);
        },
        close: () => this.close(),
        toast: (message) => this.ctx.toast(message),
      });
      this.#show(formatArgs(text.duelTitle, duelSetup), () => model.dropDuelSetup(), form);
      form.querySelector("input")?.focus();
      return;
    }
    const bet = el("input", "lx-input", {
      type: "text",
      inputMode: "numeric",
      value: "0",
      maxLength: 10,
      autocomplete: "off",
      enterKeyHint: "go",
    });
    bet.oninput = () => {
      bet.value = bet.value.replace(/\D/g, "");
    };
    const form = el(
      "form",
      "sx-duel-form",
      {},
      el("p", "", {}, text.duelText),
      el("label", "lx-field", {}, el("span", "", {}, text.duelBet), bet),
      el("p", "sx-have", {}, formatArgs(text.youHave, formatCount(model.money))),
      el(
        "div",
        "lx-row",
        {},
        el("button", "lx-btn is-main", { type: "submit" }, text.challenge),
        button(text.cancel, "", () => this.close()),
      ),
    );
    form.onsubmit = (event) => {
      event.preventDefault();
      model.challenge(Number(bet.value));
    };
    this.#show(formatArgs(text.duelTitle, duelSetup), () => model.dropDuelSetup(), form);
    bet.focus();
    bet.select();
  }
}
