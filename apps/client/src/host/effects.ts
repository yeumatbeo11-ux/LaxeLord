import { namespace } from "../i18n/i18n.js";
import { el, setText } from "../ui/dom.js";
import {
  AUTO_ATTACK_EFFECT,
  EffectBook,
  MEAL_EFFECT,
  PACE_EFFECT,
  PROTECTED_EFFECT,
  SITTING_EFFECT,
  TOGETHER_EFFECT,
  effectSecondsLeft,
} from "../app/server/effects.js";
import type { ShownEffect } from "../app/server/effects.js";
import { unscaledRect } from "../ui/size.js";
import { EFFECT_ICONS } from "../data/effect-icons.js";
import { fairTexts } from "../data/fair-texts.js";
import type { HostEntity, HostSim, SimEvent } from "./host.js";

const tEffects = namespace("effects", {
  own: "Effects on you",
  target: "Effects on your target",
  left: "Time left: {n} sec",
});
const ICON_COLUMNS = 16;
const REDRAW_MS = 200;
const CARD_MARGIN = 6;
const ICONS: Record<number, number> = {
  ...EFFECT_ICONS,
  [PROTECTED_EFFECT]: EFFECT_ICONS[12e3]!,
  [SITTING_EFFECT]: EFFECT_ICONS[10210]!,
  [PACE_EFFECT]: EFFECT_ICONS[10170]!,
  [TOGETHER_EFFECT]: EFFECT_ICONS[10320]!,
  [MEAL_EFFECT]: 79,
  [AUTO_ATTACK_EFFECT]: EFFECT_ICONS[10000]!,
};

export interface EffectsOwner {
  sim(): HostSim | null | undefined;
  text(effect: ShownEffect["effect"]): string;
  more?(id: number): ShownEffect[] | undefined;
  safe(entity: HostEntity, nowMs: number, own: boolean): ShownEffect | null;
  states?(): ShownEffect[];
}

type Chosen = { row: EffectRow; id: number | null };

export class EffectsBar {
  o: EffectsOwner;
  #book = new EffectBook();
  #card = el("div", "ef-card", { id: "ef-card", hidden: true, attrs: { role: "tooltip" } });
  #own = new EffectRow("is-own", () => tEffects("own"), (row, id) => this.#choose(row, id));
  #target = new EffectRow("is-target", () => tEffects("target"), (row, id) => this.#choose(row, id));
  #chosen: Chosen | null = null;
  #box: HTMLElement | null = null;
  #next = 0;
  constructor(o: EffectsOwner) {
    this.o = o;
  }
  /** `extra` stands after the player's own effects, also when there are none. */
  mount(root: HTMLElement, extra: HTMLElement): void {
    const face = root.querySelector(".lx-face");
    this.#box = (face?.parentElement as HTMLElement | null) ?? root;
    this.#own.el.append(extra);
    this.#own.stays = true;
    face?.append(this.#own.el);
    (root.querySelector(".lx-target") ?? this.#box.firstElementChild)?.after(this.#target.el);
    this.#box.append(this.#card);
    root.ownerDocument.addEventListener(
      "pointerdown",
      (e) => {
        if (this.#chosen && !(e.target instanceof Element && e.target.closest(".ef-icon")))
          this.#choose(this.#chosen.row, undefined);
      },
      true,
    );
  }
  begin(): void {
    this.#book.clear();
    this.#own.draw([], this.#words);
    this.#target.draw([], this.#words);
    this.#choose(this.#own, undefined);
    this.#next = 0;
  }
  happened(event: SimEvent): void {
    if (event.t !== "effect" && event.t !== "despawn" && event.t !== "mapChange" && event.t !== "targetChanged") return;
    const sim = this.o.sim();
    this.#book.event(event as never, sim?.timeMs ?? 0, sim?.self?.id ?? null);
    this.#next = 0;
  }
  frame(now: number): void {
    if (now < this.#next) return;
    this.#next = now + REDRAW_MS;
    const sim = this.o.sim();
    const self = sim?.self;
    const targetId = self?.targetId ?? null;
    const of = (id: number | null): ShownEffect[] => {
      const entity = id === null ? undefined : sim?.entity(id);
      return !entity || !sim
        ? []
        : this.#withMore(
            entity.id,
            withSafe(this.#book.list(entity.id, sim.timeMs), this.o.safe(entity, sim.timeMs, entity.id === self?.id)),
          );
    };
    this.#own.draw(self ? [...of(self.id), ...(this.o.states?.() ?? [])] : [], this.#words);
    this.#target.draw(targetId !== null && sim?.entity(targetId)?.dead ? [] : of(targetId), this.#words);
    this.#place(sim?.timeMs ?? 0);
  }
  #words = ({ effect, words }: ShownEffect): string => words ?? this.o.text(effect);
  #withMore(id: number, list: ShownEffect[]): ShownEffect[] {
    const more = this.o.more?.(id);
    return more?.length ? [...more, ...list.filter((e) => !more.some((m) => m.effect.id === e.effect.id))] : list;
  }
  #choose(row: EffectRow, id: number | null | undefined): void {
    const again = id === null && this.#chosen?.row === row && this.#chosen.id === null;
    this.#chosen?.row.describe(false);
    this.#chosen = id === undefined || again ? null : { row, id };
    this.#chosen?.row.describe(true);
    this.#place(this.o.sim()?.timeMs ?? 0);
  }
  #place(nowMs: number): void {
    const chosen = this.#chosen;
    const list = chosen
      ? chosen.row.shown.filter((e) => !(e as ShownEffect & { untold?: boolean }).untold && (chosen.id === null || e.effect.id === chosen.id))
      : [];
    if (chosen && !list.length) {
      chosen.row.describe(false);
      this.#chosen = null;
    }
    this.#card.hidden = !list.length;
    if (!chosen || !list.length) return;
    const isList = chosen.id === null && list.length > 1;
    this.#card.classList.toggle("is-list", isList);
    this.#card.classList.toggle("is-wide", isList && list.length > 5);
    while (this.#card.children.length > list.length) this.#card.lastElementChild!.remove();
    while (this.#card.children.length < list.length)
      this.#card.append(
        el("div", "ef-line", {}, el("span", "ef-picture", { attrs: { "aria-hidden": "true" } }), el("p"), el("small")),
      );
    list.forEach((effect, i) => {
      const [picture, words, left] = this.#card.children[i]!.children as unknown as [HTMLElement, Element, Element];
      const seconds = effectSecondsLeft(effect, nowMs);
      setPicture(picture, effect.effect.id);
      setText(words, this.#words(effect));
      setText(left, seconds === null ? "" : tEffects("left", { n: seconds }));
    });
    const box = unscaledRect(this.#box!);
    const anchor = unscaledRect(chosen.row.icon(chosen.id) ?? chosen.row.el);
    const { offsetWidth: width, offsetHeight: height } = this.#card;
    const left = Math.max(CARD_MARGIN, Math.min(anchor.left - box.left, box.width - width - CARD_MARGIN));
    const top = anchor.bottom - box.top + CARD_MARGIN;
    this.#card.style.left = `${Math.round(left)}px`;
    this.#card.style.top = `${Math.round(Math.max(CARD_MARGIN, Math.min(top, box.height - height - CARD_MARGIN)))}px`;
  }
}

function withSafe(list: ShownEffect[], safe: ShownEffect | null): ShownEffect[] {
  const at = list.findIndex((e) => e.effect.id === PROTECTED_EFFECT);
  return at < 0
    ? safe
      ? [...list, safe]
      : list
    : list.flatMap((e, i) => (i === at ? (safe ? [safe] : []) : [e]));
}

function setPicture(node: HTMLElement, id: number): void {
  const icon = ICONS[id]!;
  const position = `${((icon % ICON_COLUMNS) * 100) / 15}% ${(Math.floor(icon / ICON_COLUMNS) * 100) / 4}%`;
  if (node.style.backgroundPosition !== position) node.style.backgroundPosition = position;
}

class EffectRow {
  label: () => string;
  show: (row: EffectRow, id: number | null | undefined) => void;
  el: HTMLDivElement;
  shown: ShownEffect[] = [];
  stays = false;
  #icons = new Map<number, HTMLButtonElement>();
  constructor(
    className: string,
    label: () => string,
    show: (row: EffectRow, id: number | null | undefined) => void,
  ) {
    this.label = label;
    this.show = show;
    this.el = el("div", `ef-row ${className}`, { hidden: true, attrs: { role: "group" } });
  }
  icon(id: number | null): HTMLButtonElement | undefined {
    return id === null ? undefined : this.#icons.get(id);
  }
  describe(on: boolean): void {
    for (const icon of this.#icons.values())
      on ? icon.setAttribute("aria-describedby", "ef-card") : icon.removeAttribute("aria-describedby");
  }
  draw(list: ShownEffect[], words: (effect: ShownEffect) => string): void {
    this.shown = list.filter((e) => ICONS[e.effect.id] !== undefined);
    for (const [id, icon] of this.#icons)
      if (!this.shown.some((e) => e.effect.id === id)) {
        icon.remove();
        this.#icons.delete(id);
      }
    for (const effect of this.shown) {
      const { id } = effect.effect;
      let icon = this.#icons.get(id);
      if (!icon) {
        this.#icons.set(id, (icon = this.#make(id)));
        this.el.append(icon);
      }
      const label = words(effect);
      if (icon.getAttribute("aria-label") !== label) icon.setAttribute("aria-label", label);
    }
    const empty = !this.shown.length && !this.stays;
    if (this.el.hidden !== empty) {
      this.el.hidden = empty;
      this.el.setAttribute("aria-label", this.label());
    }
  }
  #make(id: number): HTMLButtonElement {
    const icon = el("button", "ef-icon", { type: "button" }, el("span", "ef-picture"));
    setPicture(icon.firstElementChild as HTMLElement, id);
    let touched = false;
    icon.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") this.show(this, id);
    });
    icon.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.show(this, undefined);
    });
    icon.addEventListener("pointerdown", (e) => {
      touched = e.pointerType !== "mouse";
    });
    icon.addEventListener("mousedown", (e) => e.preventDefault());
    icon.addEventListener("focus", () => {
      if (icon.matches(":focus-visible")) this.show(this, id);
    });
    icon.addEventListener("blur", () => this.show(this, undefined));
    icon.addEventListener("click", (e) => {
      const act = this.shown.find((s) => s.effect.id === id)?.act;
      act ? act() : this.show(this, touched && e.detail !== 0 ? null : id);
    });
    return icon;
  }
}

const HOLD_LIMIT = 48220;

function holdLimitRequest(): { id: number; body: Uint8Array } {
  const body = new Uint8Array(12);
  new DataView(body.buffer).setUint32(0, 16, true);
  return { id: HOLD_LIMIT, body };
}

export interface HoldLimitEvent {
  t: "holdLimit";
  objectId: number;
  effect: number;
  percent: number;
}

function readHoldLimit({ id, body }: { id: number; body: Uint8Array }): HoldLimitEvent | null {
  if (id !== 48220 || body.byteLength < 20) return null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  return { t: "holdLimit", objectId: view.getUint32(12, true), effect: view.getUint16(16, true), percent: view.getUint16(18, true) };
}

const tFair = namespace("fair", fairTexts);

interface Protectable {
  protected?: boolean;
  protectedUntilMs?: number;
  dead: boolean;
}

export function protectionEffect(
  entity: Protectable,
  nowMs: number,
  own: boolean,
  words: () => string,
): ShownEffect | null {
  if (!entity.protected || entity.dead) return null;
  const effect = { id: PROTECTED_EFFECT, p0: 0, p1: 0, p2: 0, remainingMs: null };
  const until = entity.protectedUntilMs ?? 1 / 0;
  if (until === 1 / 0) return { effect, endMs: until, words: words() } as ShownEffect;
  const seconds = ((e: Protectable, now: number): number =>
    !e.protected || e.dead || e.protectedUntilMs === undefined || e.protectedUntilMs === 1 / 0
      ? 0
      : Math.max(0, Math.ceil((e.protectedUntilMs - now) / 1e3)))(entity, nowMs);
  return seconds === 0
    ? null
    : own
      ? ({ effect, endMs: 1 / 0, words: tFair("protectedTip", { n: seconds }) } as ShownEffect)
      : ({ effect, endMs: until, words: words() } as ShownEffect);
}

export class HoldLimit {
  o: { send(frame: { id: number; body: Uint8Array }): void; apply(event: HoldLimitEvent): void };
  constructor(o: HoldLimit["o"]) {
    this.o = o;
  }
  begin(): void {
    this.o.send(holdLimitRequest());
  }
  receive(frame: { id: number; body: Uint8Array }): void {
    const event = readHoldLimit(frame);
    if (event) this.o.apply(event);
  }
}
