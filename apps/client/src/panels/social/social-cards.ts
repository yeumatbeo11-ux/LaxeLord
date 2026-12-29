import { button, el, setText, setVar } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { nameParts } from "../../ui/name-tags.js";
import { formatCount, ListDrawer, smallButton } from "../../hud/parts.js";
import { duelSummary, timeLeftText } from "./duel-setup.js";
import type { SocialContext } from "./social-context.js";
import type { Prompt } from "./social-store.js";

export const PROMPT_MS = 30000;

export class SocialCards {
  ctx: SocialContext;
  prompt = new ListDrawer(el("section", "sx-card sx-prompt", { attrs: { role: "alertdialog" } }));
  asking = new ListDrawer(el("section", "sx-card sx-asking", { attrs: { role: "status" } }));
  duel = new ListDrawer(el("section", "sx-card sx-duel", { attrs: { role: "status" } }));
  #shown: Prompt | null = null;
  #version = 0;
  #left = el("p", "sx-left");
  #until = 0;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
  }

  draw(): void {
    const { model } = this.ctx;
    const { text, prompt, asking, duel } = model;
    if (prompt !== this.#shown) {
      this.#shown = prompt;
      this.#version++;
      clearInterval(this.#timer);
      this.#until = performance.now() + PROMPT_MS;
      const tick = (): void => setText(this.#left, timeLeftText(Math.max(0, Math.ceil((this.#until - performance.now()) / 1e3))));
      if (prompt) {
        tick();
        this.#timer = setInterval(tick, 250);
      }
    }
    this.prompt.el.hidden = prompt === null;
    this.prompt.draw(this.#version, () => {
      if (!prompt) return [];
      const question = this.#question(prompt);
      const bar = el("div", "sx-time", {}, el("i"));
      setVar(bar, "--ms", String(PROMPT_MS));
      this.prompt.el.setAttribute("aria-label", question);
      const terms = prompt.kind === "duel" ? duelSummary(prompt.q.flags, this.ctx.duelLimit()) : "";
      return [
        el("p", "", {}, ...nameParts(question, prompt.from)),
        terms ? el("p", "du-terms", {}, terms) : null,
        this.#left,
        bar,
        el(
          "div",
          "lx-row",
          {},
          button(text.accept, "is-main", () => model.answer(true)),
          button(text.decline, "", () => model.answer(false)),
        ),
      ];
    });
    this.asking.el.hidden = asking === null;
    this.asking.draw(asking && [asking.kind, asking.name], () =>
      asking
        ? [
            el("p", "", {}, ...nameParts(formatArgs(text.waiting, asking.name), asking.name)),
            smallButton(text.cancel, () => model.cancelAsking()),
          ]
        : [],
    );
    this.duel.el.hidden = duel === null;
    this.duel.draw(duel?.name, () =>
      duel
        ? [
            el("p", "", {}, ...nameParts(formatArgs(text.duelAgainst, duel.name), duel.name)),
            smallButton(text.giveUp, () => model.giveUpDuel(), "is-danger"),
          ]
        : [],
    );
  }

  #question(prompt: Prompt): string {
    const { text } = this.ctx.model;
    return prompt.kind === "guild"
      ? formatArgs(text.askGuild, prompt.from, prompt.guild)
      : prompt.kind === "duel"
        ? prompt.q.bet > 0
          ? formatArgs(text.askDuelBet, prompt.from, formatCount(prompt.q.bet))
          : formatArgs(text.askDuel, prompt.from)
        : formatArgs(prompt.kind === "party" ? text.askParty : text.askTrade, prompt.from);
  }
}
