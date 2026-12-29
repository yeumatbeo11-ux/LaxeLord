import { fixed, pair, formatArgs } from "../i18n/i18n.js";
import { pickupHint } from "./pickup-hint.js";
import { swallowGhostClick } from "./ghost-click.js";
import { setText, el, setVar, fraction, button } from "./dom.js";
import { renderName } from "./name-tags.js";
import { hostText } from "../i18n/texts/host.js";
import { Chat } from "./chat.js";
import type { UiContext, UiText } from "./context.js";

const BAR_SLOTS = 10;
const LOW_HP = 0.25;
const REVIVE_WAIT_MS = 5e3;

export type NearKind = "loot" | "talk" | "gate" | "post" | "crypt";

export interface QuickSlotView {
  code: string | number;
  name: string;
  icon?: { url: string; x: number; y: number; size: number } | null;
  attack?: boolean;
  count?: number;
  cooldownFraction: number;
  usable: boolean;
  /** Marked: auto attack casts it. */
  auto?: boolean;
}

export interface HudState {
  name: string;
  classId?: number;
  level: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  dead: boolean;
  expFraction: number;
  target: { player?: boolean; name: string; level: number; hp: number; maxHp: number } | null;
  quick: (QuickSlotView | null)[];
  near?: NearKind | null;
}

function arcOffset(index: number): { left: number; up: number } {
  const [radius, spread, at] = index < 4 ? [104, 30, index] : [162, 18, index - 4];
  const angle = (at * spread * Math.PI) / 180;
  return { left: Math.round(radius * Math.cos(angle)), up: Math.round(radius * Math.sin(angle)) };
}

function pressButton<B extends HTMLElement>(b: B, act: () => void): B {
  b.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    b.classList.add("is-pressed");
    swallowGhostClick(b, e);
    act();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(type, () => b.classList.remove("is-pressed"));
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    if (e.detail === 0) act();
  });
  return b;
}

interface Slot {
  el: HTMLButtonElement;
  icon: HTMLSpanElement;
  letter: HTMLSpanElement;
  count: HTMLSpanElement;
  shown: string;
  cooling: boolean;
}

export class Hud {
  el: HTMLDivElement;
  chat: Chat;
  #text: UiText;
  #name = el("div", "lx-face-name");
  #level = el("div", "lx-face-level");
  #hp = el("div", "lx-gauge is-hp", {}, el("i"), el("b"));
  #mp = el("div", "lx-gauge is-mp", {}, el("i"), el("b"));
  #face: HTMLDivElement;
  #exp = el("div", "lx-exp", { attrs: { role: "img" } }, el("i"));
  #targetName = el("strong");
  #targetLevel = el("span");
  #targetHp = el("div", "lx-target-hp", {}, el("i"), el("b"));
  #target = el("div", "lx-target", { hidden: true }, el("div", "", {}, this.#targetLevel, this.#targetName), this.#targetHp);
  #makeSlot: (index: number) => Slot;
  #slots: Slot[];
  #quick: HTMLDivElement;
  #menu: HTMLDivElement;
  #resume: HTMLButtonElement;
  #death: HTMLDivElement;
  #revive: HTMLButtonElement;
  #touchUse: HTMLButtonElement;
  #keyUse: HTMLButtonElement;
  #useWord = el("span", "lx-use-word", { attrs: { "aria-hidden": "true" } });
  #attack: HTMLButtonElement;
  #reviveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(context: Pick<UiContext, "text" | "fits" | "emit">) {
    const { text, emit } = context;
    this.#text = text;
    this.chat = new Chat(context);
    this.#face = el(
      "div",
      "lx-face",
      {},
      el("div", "lx-face-emblem"),
      this.#hp,
      this.#mp,
      el("div", "lx-face-frame"),
      el("div", "lx-face-wing"),
      this.#name,
      this.#level,
    );
    this.#makeSlot = (index) => {
      const icon = el("span", "lx-slot-icon");
      const letter = el("span", "lx-slot-letter");
      const slot = pressButton(
        el(
          "button",
          "lx-quick-slot is-empty",
          { type: "button" },
          el("span", "lx-slot-face", {}, icon, letter, el("span", "lx-cooldown")),
          el("kbd", "", {}, String((index + 1) % 10)),
        ),
        () => emit({ t: "quickSlot", index }),
      );
      slot.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        if ((e as PointerEvent).pointerType !== "touch") emit({ t: "markSkill", index });
      });
      const count = el("span", "lx-slot-count");
      slot.append(count);
      const { left, up } = arcOffset(index % BAR_SLOTS);
      for (const [name, value] of [
        ["--i", index % BAR_SLOTS],
        ["--arc-x", left],
        ["--arc-y", up],
      ] as const)
        slot.style.setProperty(name, String(value));
      slot.setAttribute("aria-label", formatArgs(text.emptyQuickSlot, index + 1));
      return { el: slot, icon, letter, count, shown: "", cooling: false };
    };
    this.#slots = Array.from({ length: BAR_SLOTS }, (_, i) => this.#makeSlot(i));
    this.#quick = el("div", "lx-quick", {}, ...this.#slots.map((s) => s.el));
    const round = (className: string, label: string, key: string, act: () => void): HTMLButtonElement =>
      pressButton(
        el(
          "button",
          `lx-round ${className}`,
          { type: "button", title: key ? `${label} (${key})` : label, attrs: { "aria-label": label } },
          el("span", "lx-round-face"),
          ...(key ? [el("kbd", "", {}, key)] : []),
        ),
        act,
      );
    const jump = round("is-jump only-touch", text.jump, "", () => emit({ t: "jump" }));
    this.#touchUse = round("is-use only-touch", text.loot, "", () => emit({ t: "interact", held: true }));
    this.#touchUse.hidden = true;
    for (const type of ["pointerup", "pointercancel", "pointerleave", "click"]) {
      this.#touchUse.addEventListener(type, () => emit({ t: "interact", held: false }));
    }
    this.#attack = round("is-attack", text.attack, "", () => emit({ t: "attack" }));
    let holding = false;
    this.#keyUse = round("is-use is-key only-mouse", text.loot, "F", () => {
      holding = true;
      emit({ t: "interact", held: true });
    });
    this.#keyUse.hidden = true;
    this.#keyUse.append(this.#useWord);
    this.#keyUse.querySelector("kbd")!.dataset.key = "use";
    for (const type of ["pointerup", "pointercancel", "pointerleave", "click"]) {
      this.#keyUse.addEventListener(type, () => {
        if (holding) emit({ t: "interact", held: (holding = false) });
      });
    }
    const actions = el(
      "div",
      "lx-actions",
      {},
      jump,
      this.#touchUse,
      round("is-next", text.nextTarget, "Tab", () => emit({ t: "nextTarget" })),
      this.#quick,
      this.#attack,
      this.#keyUse,
    );
    this.#resume = button(text.resume, "is-main", () => this.closeMenu());
    const leave = (toCharSelect: boolean) => (): void => {
      this.closeMenu();
      emit({ t: "logout", toCharSelect });
    };
    this.#menu = el(
      "div",
      "lx-shade",
      { hidden: true, attrs: { role: "dialog", "aria-modal": "true", "aria-label": text.menu } },
      el(
        "div",
        "lx-panel lx-dialog lx-menu",
        {},
        el("h1", "lx-plate", {}, text.menu),
        el("div", "lx-menu-windows"),
        this.#resume,
        el("div", "lx-menu-more"),
        button(text.toCharSelect, "", leave(true)),
        button(text.logout, "", leave(false)),
      ),
    );
    this.#menu.onclick = (e) => {
      if (e.target === this.#menu) this.closeMenu();
    };
    this.#menu.onkeydown = (e) => {
      if (e.key === "Tab") e.stopPropagation();
      if (e.key === "Escape" && this.menuOpen) {
        e.preventDefault();
        if (!e.repeat) this.back();
      }
    };
    const menuToggle = el("button", "lx-icon lx-menu-toggle", {
      type: "button",
      title: text.menu,
      onclick: () => this.openMenu(),
      attrs: { "aria-label": text.menu },
    });
    this.#revive = button(text.revive, "is-main", () => {
      this.#revive.disabled = true;
      this.#reviveTimer = setTimeout(() => {
        this.#revive.disabled = false;
      }, REVIVE_WAIT_MS);
      emit({ t: "revive" });
    });
    this.#death = el(
      "div",
      "lx-shade is-death",
      { hidden: true, attrs: { role: "alertdialog", "aria-label": text.deadTitle, tabindex: "-1" } },
      el("div", "lx-panel lx-dialog", {}, el("h1", "lx-plate", {}, text.deadTitle), el("p", "", {}, text.deadText), el("div", "lx-row", {}, this.#revive)),
    );
    this.#death.onkeydown = (e) => {
      if (e.target === this.#death && e.key === " ") e.preventDefault();
    };
    this.el = el(
      "div",
      "lx-hud is-waiting",
      { hidden: true },
      this.#face,
      this.#target,
      this.chat.el,
      this.chat.toggle,
      actions,
      menuToggle,
      this.#exp,
      this.#death,
      this.#menu,
    );
  }

  get dead(): boolean {
    return !this.#death.hidden;
  }

  get menuOpen(): boolean {
    return !this.#menu.hidden;
  }

  openMenu(): void {
    this.#menu.hidden = false;
    this.#resume.focus();
  }

  back(): void {
    const close = this.#menu.querySelector<HTMLElement>(".lw-window:not([hidden]) > .lw-close");
    if (close) close.click();
    else this.closeMenu();
  }

  closeMenu(): void {
    this.#resume.blur();
    this.#menu.hidden = true;
  }

  reset(): void {
    this.el.classList.add("is-waiting");
    this.closeMenu();
    this.chat.close();
    this.#showDeath(false);
  }

  update(state: HudState): void {
    this.el.classList.remove("is-waiting");
    renderName(this.#name, state.name);
    setText(this.#level, String(state.level));
    this.#gauge(this.#hp, state.hp, state.maxHp, this.#text.hp);
    this.#gauge(this.#mp, state.mp, state.maxMp, this.#text.mp);
    this.#face.classList.toggle("is-low", !state.dead && state.maxHp > 0 && state.hp / state.maxHp <= LOW_HP);
    setVar(this.#exp, "--f", String(fraction(state.expFraction, 1)));
    this.#exp.title = formatArgs(this.#text.exp, fixed(Math.floor(fraction(state.expFraction, 1) * 1e3) / 10, 1));
    this.#target.hidden = state.target === null;
    if (state.target) {
      if (state.target.player) renderName(this.#targetName, state.target.name);
      else setText(this.#targetName, state.target.name);
      setText(this.#targetLevel, state.target.level > 0 ? formatArgs(this.#text.level, state.target.level) : "");
      this.#gauge(this.#targetHp, state.target.hp, state.target.maxHp, this.#text.hp);
    }
    this.#rows(Math.max(1, Math.ceil(state.quick.length / BAR_SLOTS)));
    this.#slots.forEach((_s, i) => this.#slot(i, state.quick[i] ?? null));
    this.#quick.parentElement!.classList.toggle("has-outer", state.quick.slice(4, BAR_SLOTS).some(Boolean));
    this.#showDeath(state.dead);
    const near = state.near ?? null;
    if (near || !this.#touchUse.classList.contains("is-pressed")) this.#touchUse.hidden = near === null;
    if (near && this.#touchUse.dataset.near !== near) {
      this.#touchUse.dataset.near = near;
      this.#touchUse.title = this.#text[near];
      this.#touchUse.setAttribute("aria-label", this.#text[near]);
    }
    this.#keyButton(state.near);
  }

  #keyButton(near: NearKind | null | undefined): void {
    const b = this.#keyUse;
    const kbd = b.querySelector("kbd")!;
    const word = near ? this.#text[near] : "";
    b.hidden = near === undefined;
    this.#attack.classList.toggle("only-touch", near !== undefined);
    if (near === undefined) return;
    if (near) b.dataset.near = near;
    else delete b.dataset.near;
    b.classList.toggle("is-new", near === "loot" && !pickupHint.enough);
    setText(this.#useWord, word);
    const label = word || this.#text.loot;
    const title = `${kbd.textContent && !kbd.hidden ? `${kbd.textContent}: ` : ""}${hostText("use")}`;
    if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
    if (b.title !== title) b.title = title;
  }

  #gauge(gauge: HTMLElement, value: number, max: number, label: string): void {
    setVar(gauge, "--f", String(fraction(value, max)));
    const shown = pair(String(value), String(max));
    setText(gauge.lastElementChild!, shown);
    if (gauge.title !== `${label} ${shown}`) gauge.title = `${label} ${shown}`;
  }

  #rows(rows: number): void {
    for (let row = this.#slots.length / BAR_SLOTS; row < rows; row++) {
      const slots = Array.from({ length: BAR_SLOTS }, (_, i) => this.#makeSlot(row * BAR_SLOTS + i));
      const line = el("div", "qb-row", { attrs: { "data-row": String(row), "data-bar": String(row + 1) } }, ...slots.map((s) => s.el));
      line.style.setProperty("--at", String(row));
      this.#slots.push(...slots);
      this.#quick.append(line);
    }
    while (this.#slots.length > rows * BAR_SLOTS) this.#slots.splice(-10)[0]!.el.parentElement!.remove();
  }

  #slot(index: number, view: QuickSlotView | null): void {
    const slot = this.#slots[index]!;
    const { el: b, icon, letter } = slot;
    const key = view ? `${view.code} ${view.name} ${view.icon?.url} ${view.icon?.x} ${view.icon?.y} ${view.auto}` : "";
    if (key !== slot.shown) {
      slot.shown = key;
      slot.cooling = false;
      b.classList.toggle("is-empty", !view);
      b.classList.toggle("is-auto", view?.auto === true);
      const label = view ? (view.auto ? `${view.name} (${hostText("autoAttack")})` : view.name) : formatArgs(this.#text.emptyQuickSlot, index + 1);
      b.setAttribute("aria-label", label);
      b.title = view ? label : "";
      icon.removeAttribute("style");
      icon.classList.toggle("lx-attack-icon", view?.attack === true);
      if (view?.icon) {
        const { url, x, y, size } = view.icon;
        Object.assign(icon.style, {
          backgroundImage: `url("${url}")`,
          backgroundPosition: `${-x}px ${-y}px`,
          width: `${size}px`,
          height: `${size}px`,
        });
        icon.style.setProperty("--size", String(size));
      }
      setText(letter, view && !view.icon && !view.attack ? view.name.slice(0, 2) : "");
    }
    setText(slot.count, view?.count === undefined ? "" : String(view.count));
    const cooldown = view ? fraction(view.cooldownFraction, 1) : 0;
    setVar(b, "--cd", String(cooldown));
    if (cooldown > 0) b.classList.remove("is-ready");
    else if (slot.cooling) b.classList.add("is-ready");
    slot.cooling = cooldown > 0;
    b.classList.toggle("is-cooling", slot.cooling);
    b.classList.toggle("is-unusable", view !== null && !view.usable);
  }

  #showDeath(dead: boolean): void {
    if (this.#death.hidden !== dead) return;
    this.#death.hidden = !dead;
    clearTimeout(this.#reviveTimer);
    this.#revive.disabled = false;
    if (dead) {
      this.chat.close();
      if (!document.activeElement?.closest(".lx-chat.is-open")) this.#death.focus();
    } else if (this.#death.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }
}
