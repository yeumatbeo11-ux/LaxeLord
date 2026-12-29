import { el } from "../ui/dom.js";
import { attackMemory, setAttackMemory } from "../app/attack-memory.js";
import { hostText } from "../i18n/texts/host.js";
import { extraUsable } from "../panels/social/card/item-rules.js";
import { itemText } from "../panels/social/card/texts.js";
import { keyHint } from "../input/key-labels.js";
import type { HostSim } from "./host.js";

export interface BarEntry {
  code: number;
  name: string;
  icon: unknown;
  usable: boolean;
  cooldownFraction: number;
  count?: number;
  attack?: boolean;
}

const defaultAttack = (): BarEntry => ({
  code: 0,
  attack: true,
  name: itemText("defaultAttack"),
  icon: null,
  usable: true,
  cooldownFraction: 0,
});

interface BarItems {
  store: {
    tables: {
      skill(code: number): { icon: number } | undefined;
      icon(icon: number): unknown;
      item(id: number): { maxStack: number } | undefined;
    };
  };
  quickBar(size: number): ({ type: string; code: number; name: string; icon: unknown; usable: boolean; cooldownFraction: number; count: number } | null)[];
}
interface BarGame {
  data: { skill(code: number): { code: number; name: string; baseId: number; costMp: number; cooldownMs: number; passive: boolean } | undefined };
  sim(): HostSim | null | undefined;
  assets: { icon(kind: string, id: number): unknown };
}

export function buildActionBar(
  items: BarItems,
  { data, sim, assets }: BarGame,
  size: number,
  attack: { at: number; before: number | null } | null = null,
): (BarEntry | null)[] {
  const world = sim();
  const self = world?.self;
  const skillEntry = (code: number): BarEntry | null => {
    const skill = data.skill(code);
    if (!skill || !world || !self) return null;
    const table = items.store.tables.skill(code);
    const left = (self.cooldownEndsMs.get(skill.code) ?? 0) - world.timeMs;
    return {
      code: skill.code,
      name: skill.name,
      icon: assets.icon("skill", skill.baseId) ?? (table ? items.store.tables.icon(table.icon) : null),
      usable: self.blocks.curMp >= skill.costMp,
      cooldownFraction: skill.cooldownMs > 0 ? Math.min(1, Math.max(0, left / skill.cooldownMs)) : 0,
    };
  };
  const learned = new Map<number, number>();
  for (const code of self?.skillBook ?? [])
    if (code !== 0 && data.skill(code)?.passive === false) learned.set(Math.floor(code / 10), code);
  const single = (id: number): boolean => extraUsable.has(id) && items.store.tables.item(id)?.maxStack === 1;
  const levels = new Map(learned);
  const bar: (BarEntry | null)[] = items.quickBar(size).map((entry) => {
    if (!entry) return null;
    if (entry.type === "item")
      return {
        code: entry.code,
        name: entry.name,
        icon: entry.icon,
        usable: entry.usable,
        cooldownFraction: entry.cooldownFraction,
        ...(!single(entry.code) && { count: entry.count }),
      };
    const base = Math.floor(entry.code / 10);
    const code = levels.get(base) ?? entry.code;
    learned.delete(base);
    return skillEntry(code) ?? { code, name: entry.name, icon: entry.icon, usable: entry.usable, cooldownFraction: 0 };
  });
  const place = attack && [attack.at, attack.before].find((at) => at !== null && bar[at] === null);
  if (typeof place == "number") bar[place] = defaultAttack();
  for (const code of learned.values()) {
    const free = bar.indexOf(null);
    if (free < 0 || free >= 10) break;
    bar[free] = skillEntry(code);
  }
  if (attack && typeof place != "number") {
    const start = attack.at - (attack.at % 10);
    const free = bar.indexOf(null, start);
    if (free >= 0 && free < start + 10) bar[free] = defaultAttack();
  }
  return bar;
}

interface AttackStore {
  charId: number;
  quick: ({ type: string } | undefined)[];
  slideQuick(n: number): boolean;
  setQuick(slot: number, entry: { type: string; id: number }): boolean;
  swapQuick(a: number, b: number): boolean;
}

export class AttackSlot {
  deps: { store: AttackStore; bar(): (BarEntry | null)[]; touch(): boolean };
  #slot: number | null = null;
  constructor(deps: AttackSlot["deps"]) {
    this.deps = deps;
  }
  get on(): boolean {
    return this.deps.store.charId !== 0 && !this.deps.touch();
  }
  get wanted(): { at: number; before: number | null } | null {
    const memory = this.on ? attackMemory(this.deps.store.charId) : null;
    return typeof memory == "number" ? { at: memory, before: this.#slot } : null;
  }
  get slot(): number | null {
    return this.on ? this.#slot : null;
  }
  drawn(bar: (BarEntry | null)[]): void {
    const at = bar.findIndex((e) => e?.attack);
    this.#slot = at < 0 ? null : at;
  }
  reset(): void {
    this.#slot = null;
  }
  settle(): void {
    const { store } = this.deps;
    const memory = store.charId === 0 ? null : attackMemory(store.charId);
    if (memory === null || typeof memory == "number") return;
    if (this.on) this.#remember(memory === "new" && store.slideQuick(10) ? 0 : this.#free());
    else if (memory === "new") this.#remember(undefined);
  }
  put(slot: number): void {
    const { store } = this.deps;
    const now = this.slot;
    if (
      slot !== now &&
      (store.quick[slot]?.type === "empty" ||
        (now === null ? store.setQuick(slot, { type: "empty", id: 0 }) : store.swapQuick(slot, now)))
    )
      this.#remember(slot);
  }
  takeOff(): void {
    this.#remember(null);
  }
  giveWay(slot?: number | null): void {
    this.#remember(slot ?? this.#free(this.slot));
  }
  #free(skip: number | null = null): number | null {
    const start = skip === null ? 0 : skip - (skip % 10);
    const at = this.deps.bar().findIndex((e, i) => e === null && i !== skip && i >= start && i < start + 10);
    return at < 0 ? null : at;
  }
  #remember(slot: number | null | undefined): void {
    setAttackMemory(this.deps.store.charId, slot);
  }
}

const WINDOW_BUTTONS: [string, string][] = [
  ["bag", "bag"],
  ["character", "character"],
  ["skills", "skills"],
  ["stall", "stall"],
  ["log", "log"],
  ["map", "map"],
  ["party", "partyFriends"],
  ["emotes", "emotes"],
  ["help", "help"],
];

export interface WindowButtons {
  el: HTMLElement;
  news(news: Record<string, boolean | undefined>): void;
}

export function createWindowButtons(open: (name: string) => void): WindowButtons {
  const buttons = new Map(
    WINDOW_BUTTONS.map(([name, label]) => [
      name,
      el(
        "button",
        `hs-open is-${name}`,
        { type: "button", onclick: () => open(name) },
        el("i", "", { attrs: { "aria-hidden": "true" } }),
        el("span", "", {}, hostText(label as never)),
        keyHint(name),
      ),
    ]),
  );
  return {
    el: el("nav", "hs-grid", { attrs: { "aria-label": hostText("windows") } }, ...buttons.values()),
    news(news) {
      for (const [name, button] of buttons) button.classList.toggle("has-news", news[name] === true);
    },
  };
}
