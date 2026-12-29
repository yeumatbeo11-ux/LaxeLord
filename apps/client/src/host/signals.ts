import type { Frame } from "@laxelore/protocol/framing.js";
import { button, el, setText } from "../ui/dom.js";
import { fixed, namespace, number, unitList } from "../i18n/i18n.js";

const reviveText = namespace("revive", {
  here: "Rise here",
  have: "{item}: you have {n}",
  none: "{item}: you have none. General stores sell it.",
  noneHere: "{item}: you have none.",
  refused: "You cannot rise here now. You can still go back to the camp.",
});

const REVIVE_KIND = 87;
const REVIVE_ITEM = 5123001;
const ITEM_ANSWER = 34050;
const REVIVE_REFUSED = 34035;
const REVIVE_WAIT_MS = 5000;

export interface ReviveStore {
  bag: ({ id: number } | null | undefined)[];
  tables: { item(id: number): { kind?: number; name?: string } | undefined };
  countOf(id: number): number;
}

function reviveItem(store: ReviveStore): { name: string; count: number } {
  const own = store.bag.find((it) => it && store.tables.item(it.id)?.kind === REVIVE_KIND);
  const id = own?.id ?? REVIVE_ITEM;
  return { name: store.tables.item(id)?.name ?? "", count: own ? store.countOf(id) : 0 };
}

const isRefusal = ({ id, body }: Frame): boolean =>
  id === ITEM_ANSWER &&
  body.byteLength >= 20 &&
  new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(12, true) === REVIVE_REFUSED;

export interface ReviveDeps {
  store: ReviveStore;
  shut?: () => boolean;
  rise(): void;
}

export class Revive {
  deps: ReviveDeps;
  button = button(reviveText("here"), "rv-here", () => this.#rise());
  note = el("p", "rv-note", { id: "rv-note", attrs: { role: "status" } });
  #askedAt: number | null = null;
  #refused = false;
  #count = 0;

  constructor(deps: ReviveDeps) {
    this.deps = deps;
    this.button.setAttribute("aria-describedby", "rv-note");
  }

  mount(root: HTMLElement): void {
    const row = root.querySelector(".lx-hud > .is-death .lx-row");
    row?.closest(".is-death")?.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Tab") e.stopPropagation();
    });
    row?.append(this.button);
    row?.after(this.note);
    this.draw();
  }

  receive(frame: Frame): void {
    if (this.#askedAt !== null && isRefusal(frame)) {
      this.#askedAt = null;
      this.#refused = true;
      this.draw();
    }
  }

  reset(): void {
    this.#askedAt = null;
    this.#refused = false;
    this.draw();
  }

  frame(now: number): void {
    if (this.#askedAt === null || now - this.#askedAt < REVIVE_WAIT_MS) return;
    this.#askedAt = null;
    this.draw();
  }

  draw(): void {
    const { name, count } = reviveItem(this.deps.store);
    if (count !== this.#count) this.#refused = false;
    this.#count = count;
    this.button.disabled = count === 0 || this.#askedAt !== null;
    setText(
      this.note,
      this.#refused
        ? reviveText("refused")
        : count > 0
          ? reviveText("have", { item: name, n: count })
          : reviveText(this.deps.shut?.() ? "noneHere" : "none", { item: name }),
    );
  }

  #rise(): void {
    if (this.button.disabled) return;
    this.#askedAt = performance.now();
    this.#refused = false;
    this.draw();
    this.deps.rise();
  }
}

const SIGNALS_TEXTS = {
  blind: "You are blinded.",
  heavy: "You are carrying {percent}% of your weight limit. At the limit you cannot pick up more.",
  low: "Almost worn out: {items}.",
  broken: "Broken: {items}.",
  repair: "A shop can repair it.",
  ring: "Red edge at low health",
  ringAt: "below {n}%",
  ringOff: "Off",
};

const signalsText = namespace("signals", SIGNALS_TEXTS);

const LOW_HEALTH_KEY = "laxe.low-health";

const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

const isLow = (hp: number, maxHp: number, percent: number): boolean => hp > 0 && maxHp > 0 && (hp * 100) / maxHp < percent;

class LowHealthChoice {
  store: Storage | null;
  #percent = 15;
  #el: HTMLLabelElement | null = null;

  constructor(store: Storage | null = storage()) {
    this.store = store;
    const saved = this.store?.getItem(LOW_HEALTH_KEY) ?? null;
    const n = Number(saved);
    if (saved !== null && Number.isInteger(n) && n >= 0 && n <= 50) this.#percent = n;
  }

  get percent(): number {
    return this.#percent;
  }

  set percent(n: number) {
    this.#percent = n;
    try {
      this.store?.setItem(LOW_HEALTH_KEY, String(n));
    } catch {}
  }

  get el(): HTMLLabelElement {
    return (this.#el ??= this.#make());
  }

  #make(): HTMLLabelElement {
    const range = el("input", "", { type: "range", min: "0", max: "50", step: "5" });
    const output = el("output");
    const draw = () => {
      const n = this.#percent;
      const text = n === 0 ? signalsText("ringOff") : signalsText("ringAt", { n: number(n) });
      range.value = String(n);
      range.style.setProperty("--at", String((n * 100) / 50));
      range.setAttribute("aria-valuetext", text);
      setText(output, text);
    };
    range.oninput = () => {
      this.percent = Number(range.value);
      draw();
    };
    range.onkeydown = (e) => {
      if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation();
    };
    draw();
    return el("label", "cf-row sg-choice", {}, el("span", "", {}, signalsText("ring")), output, range);
  }
}

const PARTS = ["head", "body", "shoes", "gloves", "main", "off"] as const;
type Part = (typeof PARTS)[number];
type Wear = "break" | "danger" | "normal";

const wearOf = (durability: number, max: number): Wear =>
  durability < 1 ? "break" : max > 0 && Math.floor((durability * 100) / max) < 20 ? "danger" : "normal";

const isTwoHanded = (id: number): boolean => [112, 114, 116].includes(Math.floor(id / 10000));

interface EquipItem {
  id: number;
  durability: number;
}

function wearFigure(
  equip: (EquipItem | null | undefined)[],
  weaponSet: number,
  maxDurability: (id: number) => number | undefined,
): { parts: Record<Part, Wear>; pieces: { id: number; wear: Wear }[] } | null {
  const main = weaponSet === 0 ? 2 : 4;
  const slots: Record<Part, number> = { head: 0, body: 5, shoes: 8, gloves: 7, main, off: main - 1 };
  const parts = {} as Record<Part, Wear>;
  const pieces: { id: number; wear: Wear }[] = [];
  for (const part of PARTS) {
    const it = equip[slots[part]];
    const max = it ? maxDurability(it.id) : undefined;
    const wear = (parts[part] = it && max ? wearOf(it.durability, max) : "normal");
    if (it && wear !== "normal") pieces.push({ id: it.id, wear });
  }
  const weapon = equip[main];
  if (weapon && isTwoHanded(weapon.id)) parts.off = parts.main;
  return pieces.length ? { parts, pieces } : null;
}

function weightPercent(weight: number, max: number): number | null {
  const percent = max > 0 ? (weight * 100) / max : 0;
  return percent >= 90 ? percent : null;
}

export interface SignalsStore {
  equip: (EquipItem | null | undefined)[];
  weaponSet: number;
  stats: { weight?: number; maxWeight?: number } | null | undefined;
  tables: { item(id: number): { durability?: number; name: string } | undefined };
}

export interface SignalsOwner {
  store: SignalsStore;
  toast(text: string): void;
}

export class Signals {
  o: SignalsOwner;
  dark = el("div", "sg-dark", { attrs: { "aria-hidden": "true" } });
  ring = el("div", "sg-ring", { attrs: { "aria-hidden": "true" } });
  choice = new LowHealthChoice();
  figure = el(
    "button",
    "sg-figure",
    { type: "button", hidden: true, onclick: () => this.o.toast(this.figure.title) },
    ...PARTS.map((part) => el("i", "", { attrs: { "data-part": part } })),
  );
  #weight = el("b", "", { attrs: { dir: "ltr" } });
  pouch = el(
    "button",
    "sg-pouch",
    { type: "button", hidden: true, onclick: () => this.o.toast(this.pouch.title) },
    el("i"),
    this.#weight,
  );
  #said = el("p", "sg-said", { attrs: { role: "status" } });
  el = el("div", "sg", {}, this.pouch, this.figure, this.#said);
  #blind = false;
  #low = false;

  constructor(o: SignalsOwner) {
    this.o = o;
  }

  mount(root: HTMLElement): void {
    const ui = root.querySelector(":scope > .lx-ui") ?? root;
    if (ui === root) root.append(this.dark, this.ring);
    else ui.before(this.dark, this.ring);
    (ui.querySelector(":scope > .lx-hud") ?? ui).prepend(this.el);
  }

  changed(): void {
    const { equip, weaponSet, stats, tables } = this.o.store;
    const figure = wearFigure(equip, weaponSet, (id) => tables.item(id)?.durability);
    const weight = weightPercent(stats?.weight ?? 0, stats?.maxWeight ?? 0);
    this.figure.hidden = !figure;
    if (figure) {
      const names = (wear: Wear) =>
        unitList([...new Set(figure.pieces.filter((p) => p.wear === wear).map((p) => tables.item(p.id)!.name))]);
      const broken = names("break");
      const low = names("danger");
      for (const part of this.figure.children as HTMLCollectionOf<HTMLElement>)
        part.dataset.wear = figure.parts[part.dataset.part as Part];
      this.#title(
        this.figure,
        [broken && signalsText("broken", { items: broken }), low && signalsText("low", { items: low }), signalsText("repair")]
          .filter(Boolean)
          .join(" "),
      );
    }
    this.pouch.hidden = weight === null;
    if (weight !== null) {
      setText(this.#weight, `(${fixed(weight, 2)} %)`);
      this.#title(this.pouch, signalsText("heavy", { percent: number(Math.floor(weight)) }));
    }
    this.#say();
  }

  frame(effects: { id: number }[] | null | undefined, self?: { dead?: boolean; hp: number; maxHp: number }): void {
    this.#setLow(self !== undefined && !self.dead && isLow(self.hp, self.maxHp, this.choice.percent));
    const blind = effects?.some((e) => e.id === 16100) ?? false;
    if (blind !== this.#blind) {
      this.#blind = blind;
      this.dark.classList.remove("is-cut");
      this.dark.classList.toggle("is-on", blind);
      this.#say();
    }
  }

  clear(): void {
    this.#blind = false;
    this.dark.classList.remove("is-on");
    this.dark.classList.add("is-cut");
    this.#setLow(false);
    this.#say();
  }

  #setLow(on: boolean): void {
    if (on !== this.#low) this.ring.classList.toggle("is-on", (this.#low = on));
  }

  #title(node: HTMLElement, text: string): void {
    if (node.title !== text) {
      node.title = text;
      node.setAttribute("aria-label", text);
    }
  }

  #say(): void {
    setText(this.#said, [this.#blind && signalsText("blind"), !this.figure.hidden && this.figure.title].filter(Boolean).join(" "));
  }
}
