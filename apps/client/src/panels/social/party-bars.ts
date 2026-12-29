import { el, fraction, setVar } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { renderName } from "../../ui/name-tags.js";
import { classEmblem, setEmblem } from "../../hud/parts.js";
import type { PartyMember } from "./decode.js";
import type { SocialContext } from "./social-context.js";

interface Bar {
  el: HTMLButtonElement;
  emblem: HTMLSpanElement;
  hp: HTMLElement;
  mp: HTMLElement;
  name: HTMLSpanElement;
}

export class PartyBars {
  ctx: SocialContext;
  el: HTMLElement;
  #bars = new Map<number, Bar>();

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
    this.el = el("div", "sx-bars", { attrs: { role: "group", "aria-label": ctx.model.text.party } });
  }

  draw(): void {
    const { party } = this.ctx.model;
    const members = party?.members ?? [];
    for (const [key, bar] of this.#bars) {
      if (!members.some((member) => member.key === key)) {
        bar.el.remove();
        this.#bars.delete(key);
      }
    }
    for (const [index, member] of members.entries()) {
      let bar = this.#bars.get(member.key);
      if (!bar) this.#bars.set(member.key, (bar = this.#make(member)));
      if (this.el.children[index] !== bar.el) this.el.insertBefore(bar.el, this.el.children[index] ?? null);
      this.#fill(bar, member, member.key === party!.leaderKey);
    }
  }

  #make({ key }: PartyMember): Bar {
    const { model, selectTarget, openMenu } = this.ctx;
    const member = (): PartyMember | undefined => model.party?.members.find((each) => each.key === key);
    const parts = {
      emblem: classEmblem(0),
      hp: el("i", "sx-bar-hp"),
      mp: el("i", "sx-bar-mp"),
      name: el("span", "sx-bar-name"),
    };
    const bar = el(
      "button",
      "sx-bar",
      {
        type: "button",
        onclick: () => {
          const found = member();
          if (found) selectTarget(found.objectId);
        },
      },
      parts.emblem,
      parts.hp,
      parts.mp,
      parts.name,
      el("span", "sx-bar-sign"),
    );
    bar.oncontextmenu = (event) => {
      event.preventDefault();
      const found = member();
      if (found) openMenu(found.name);
    };
    return { el: bar, ...parts };
  }

  #fill({ el: bar, emblem, hp, mp, name }: Bar, member: PartyMember, leads: boolean): void {
    const { text } = this.ctx.model;
    setEmblem(emblem, member.classId);
    renderName(name, member.name);
    bar.dataset.id = String(member.objectId);
    setVar(hp, "--f", String(fraction(member.hp, member.maxHp)));
    setVar(mp, "--f", String(fraction(member.mp, member.maxMp)));
    for (const [name, on] of [
      ["is-leader", leads],
      ["is-dead", member.state === "dead"],
      ["is-offline", member.state === "offline"],
      ["is-low", member.state === "alive" && member.maxHp > 0 && member.hp / member.maxHp <= 0.3],
    ] as [string, boolean][]) {
      bar.classList.toggle(name, on);
    }
    const state =
      member.state === "dead"
        ? text.dead
        : member.state === "offline"
          ? text.offline
          : formatArgs(text.vitals, String(member.hp), String(member.maxHp), String(member.mp), String(member.maxMp));
    const title = `${member.name}, ${state}${leads ? `, ${text.leader}` : ""}`;
    if (bar.title !== title) {
      bar.title = title;
      bar.setAttribute("aria-label", title);
    }
  }
}
