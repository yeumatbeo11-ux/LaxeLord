import { ATTACK_WITHIN, LOOT_WHAT, LOOT_WITHIN, POTION_MAX, buffSeconds, moveSkill } from "../app/auto-config.js";
import type { AutoConfig, Distance, LootWhat, SkillUse } from "../app/auto-config.js";
import { namespace } from "../i18n/i18n.js";
import { autoText } from "../i18n/texts/auto.js";
import { GRAPHICS_TEXTS } from "../i18n/texts/graphics.js";
import { hostText } from "../i18n/texts/host.js";
import { button, el, setText } from "../ui/dom.js";
import { settingsGroup, switchRow } from "../ui/settings-widgets.js";
import { WorldWindow } from "../hud/world/window.js";

const graphicsText = namespace("graphics", GRAPHICS_TEXTS);
const WHAT_TEXTS = { gold: "lootGold", quest: "lootQuest", all: "lootAll" } as const;

export interface AutoSkill {
  baseId: number;
  name: string;
}

export interface AutoOwner {
  config(): AutoConfig;
  save(): void;
  /** What the character can use, with the skills auto casts first and in their order. */
  skills(use: SkillUse): AutoSkill[];
  toggle(use: SkillUse, baseId: number): void;
}

interface Row {
  el: HTMLElement;
  draw(): void;
}

const note = (text: string): HTMLElement => el("p", "hs-note is-wide", {}, text);

export class AutoWindow {
  o: AutoOwner;
  button = el("button", "ef-icon au-open", {
    type: "button",
    title: hostText("autoConfig"),
    onclick: () => this.toggle(),
    attrs: { "aria-label": hostText("autoConfig") },
  });
  #window = new WorldWindow("au-window", hostText("autoConfig"), () => this.close());
  #lists: Record<SkillUse, HTMLElement> = { actives: el("div", "au-skills is-wide"), buffs: el("div", "au-skills is-wide") };
  #rows: Row[];

  constructor(o: AutoOwner) {
    this.o = o;
    const loot = switchRow(autoText("lootOn"), () => o.config().loot.on, (on) => this.#set((c) => (c.loot.on = on)));
    const what = this.#choice(
      autoText("lootWhat"),
      LOOT_WHAT.map((w): [LootWhat, string] => [w, autoText(WHAT_TEXTS[w])]),
      (c) => c.loot.what,
      (c, v) => (c.loot.what = v),
    );
    const within = this.#distance(autoText("lootWithin"), LOOT_WITHIN, (c) => c.loot.within, (c, v) => (c.loot.within = v));
    const range = this.#distance(autoText("range"), ATTACK_WITHIN, (c) => c.range, (c, v) => (c.range = v));
    const hp = this.#percent(autoText("hpBelow"), "hp");
    const mp = this.#percent(autoText("mpBelow"), "mp");
    this.#rows = [loot, what, within, hp, mp, range];
    for (const row of this.#rows) row.el.classList.add("is-wide");
    this.#window.body.append(
      settingsGroup("", autoText("actives"), note(autoText("activesHow")), this.#lists.actives),
      settingsGroup("", autoText("buffs"), note(autoText("buffsHow")), this.#lists.buffs),
      settingsGroup("", autoText("loot"), loot.el, what.el, within.el),
      settingsGroup("", autoText("potions"), hp.el, mp.el),
      settingsGroup("", autoText("targets"), range.el),
    );
    this.el.addEventListener("keydown", (e) => {
      if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation();
    });
  }

  get el(): HTMLElement {
    return this.#window.el;
  }

  toggle(): void {
    if (this.#window.isOpen) this.close();
    else {
      this.el.hidden = false;
      this.draw();
    }
  }

  close(): void {
    this.el.hidden = true;
  }

  draw(): void {
    if (!this.#window.isOpen) return;
    for (const row of this.#rows) row.draw();
    const focused = (document.activeElement as HTMLElement | null)?.dataset.auto;
    this.#list("actives");
    this.#list("buffs");
    if (focused) this.el.querySelector<HTMLElement>(`[data-auto="${focused}"]`)?.focus();
  }

  #set(change: (config: AutoConfig) => void): void {
    change(this.o.config());
    this.o.save();
  }

  #list(use: SkillUse): void {
    const { actives, buffs } = this.o.config();
    const rows = this.o.skills(use).map(({ baseId, name }) => {
      const on = use === "buffs" ? baseId in buffs : actives.includes(baseId);
      const check = switchRow(name, () => on, () => this.o.toggle(use, baseId)).el;
      check.dataset.auto = `${baseId}`;
      return el("div", "au-skill", {}, check, ...(!on ? [] : use === "buffs" ? this.#seconds(baseId, name) : this.#order(baseId, name)));
    });
    this.#lists[use].replaceChildren(...(rows.length ? rows : [note(autoText("noSkills"))]));
  }

  #order(baseId: number, name: string): HTMLElement[] {
    const { actives } = this.o.config();
    const arrow = (sign: string, by: -1 | 1): HTMLElement => {
      const label = autoText(by < 0 ? "earlier" : "later", { skill: name });
      const move = button(sign, "au-move", () => {
        this.#set((c) => moveSkill(c, baseId, by));
        this.draw();
      });
      Object.assign(move, { title: label, disabled: baseId === actives.at(by < 0 ? 0 : -1) });
      move.setAttribute("aria-label", label);
      move.dataset.auto = `${baseId} ${by}`;
      return move;
    };
    return [arrow("▲", -1), arrow("▼", 1)];
  }

  #seconds(baseId: number, name: string): HTMLElement[] {
    const field = el("input", "lx-input au-seconds", {
      type: "number",
      min: "5",
      max: "3600",
      value: String(this.o.config().buffs[baseId]),
      attrs: { "aria-label": autoText("again", { skill: name }) },
    });
    field.onchange = () => {
      const seconds = buffSeconds(field.valueAsNumber);
      this.#set((c) => (c.buffs[baseId] = seconds));
      field.value = String(seconds);
    };
    return [field, el("span", "", {}, autoText("seconds"))];
  }

  #choice<T extends string>(
    label: string,
    options: [T, string][],
    get: (config: AutoConfig) => T,
    set: (config: AutoConfig, value: T) => void,
  ): Row {
    const field = el("select", "lx-drop gx-select", {}, ...options.map(([value, name]) => el("option", "", { value }, name)));
    field.onchange = () => this.#set((c) => set(c, field.value as T));
    return {
      el: el("label", "gx-row", {}, el("span", "", {}, label), field),
      draw: () => {
        field.value = get(this.o.config());
      },
    };
  }

  #distance(
    label: string,
    within: Record<Distance, number>,
    get: (config: AutoConfig) => Distance,
    set: (config: AutoConfig, value: Distance) => void,
  ): Row {
    const options = (Object.keys(within) as Distance[]).map((d): [Distance, string] => [
      d,
      `${graphicsText(d)} (${graphicsText("metres", { n: within[d] / 25 })})`,
    ]);
    return this.#choice(label, options, get, set);
  }

  #percent(label: string, of: "hp" | "mp"): Row {
    const input = el("input", "", { type: "range", min: "0", max: String(POTION_MAX), step: "5" });
    const value = el("output");
    const draw = (): void => {
      const now = String(this.o.config().potions[of]);
      if (input.value !== now) input.value = now;
      input.style.setProperty("--at", String((Number(now) * 100) / POTION_MAX));
      setText(value, now);
    };
    input.oninput = () => {
      this.#set((c) => (c.potions[of] = Number(input.value)));
      draw();
    };
    return { el: el("label", "cf-row", {}, el("span", "", {}, label), input, value), draw };
  }
}
