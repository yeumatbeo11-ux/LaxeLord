import { namespace } from "../i18n/i18n.js";
import { closeButton, el, setText } from "../ui/dom.js";
import { MEAL_EFFECT, PACE_EFFECT, SITTING_EFFECT, virtualEffect } from "../app/server/effects.js";
import type { ShownEffect } from "../app/server/effects.js";
import { hostText } from "../i18n/texts/host.js";
import { EMOTES } from "../data/emotes.js";
import { tKeys } from "./keys.js";
import type { RawFrame } from "./host.js";

const REST_TEXTS = {
  rest: "Rest",
  resting: "Resting: HP and MP recover {times} times as fast",
  byFire: "By a campfire: HP and MP recover {times} times as fast",
  restingFire: "Resting by a campfire: HP and MP recover {times} times as fast",
  tipKey: "Press {key} to sit down and recover faster",
  tipTouch: "Tap the round face, then Rest, to sit down and recover faster",
  no_fight: "You cannot rest in a fight. Wait a few seconds.",
  no_dead: "You cannot rest while you are dead.",
  no_casting: "Finish your skill first.",
  no_gate: "You cannot rest while you travel through a gate.",
  no_trading: "Finish your trade first.",
  no_stunned: "You cannot rest while you are stunned.",
  no_wait: "Not so fast. Wait a moment.",
  no_now: "You cannot rest now.",
  no_server: "Resting is not available yet.",
};
const REST_HEADER = 12;

type RestNote = { t: "rules"; times: number } | { t: "refused"; why: string };

function readRest({ id, body }: RawFrame): RestNote | null {
  if (id !== 310002 || body.byteLength <= REST_HEADER) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body.subarray(REST_HEADER)));
  } catch {
    return null;
  }
}

const TIP = { below: 0.4, level: 10, quietMs: 6e3, showMs: 12e3 };
const TIP_KEY = "laxe.rest-tip";

export interface Resting {
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  dead: boolean;
  sitting?: boolean;
  level: number;
}

class RestTip {
  store: Storage | null;
  done: boolean;
  quietSince = -1 / 0;
  until = -1 / 0;
  hp = 0;
  constructor(store: Storage | null) {
    this.store = store;
    this.done = false;
    try {
      this.done = store?.getItem(TIP_KEY) != null;
    } catch {}
  }
  fought(now: number): void {
    this.quietSince = now;
    this.until = -1 / 0;
  }
  quietFor(now: number): number {
    return now - this.quietSince;
  }
  forget(): void {
    this.hp = 0;
    this.until = -1 / 0;
  }
  frame(now: number, self: Resting, free: boolean): boolean {
    if (self.hp < this.hp) this.fought(now);
    this.hp = self.hp;
    if (self.sitting) this.learned();
    if (self.dead || self.sitting) this.until = -1 / 0;
    else if (
      !this.done &&
      free &&
      self.level < TIP.level &&
      self.hp > 0 &&
      self.hp < self.maxHp * TIP.below &&
      now - this.quietSince >= TIP.quietMs
    ) {
      this.learned();
      this.until = now + TIP.showMs;
    }
    return now < this.until;
  }
  learned(): void {
    if (this.done) return;
    this.done = true;
    try {
      this.store?.setItem(TIP_KEY, "1");
    } catch {}
  }
}

const tRest = namespace("rest", REST_TEXTS);
export const restLabel = (): string => tRest("rest");
const FIGHT_MS = 5e3;
const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export interface RestOwner {
  toast(text: string): void;
  rest(on: boolean): void;
  readonly key: string;
  touch(): boolean;
  store?: Storage | null;
}

export class Rest {
  o: RestOwner;
  hint: string | null = null;
  #tip: RestTip;
  #times: number | null = null;
  #sitting = false;
  #warm = false;
  #face: Element | null = null;
  constructor(o: RestOwner) {
    this.o = o;
    this.#tip = new RestTip(o.store === undefined ? storage() : o.store);
  }
  mount(root: HTMLElement): void {
    this.#face = root.querySelector(".lx-face");
  }
  begin(): void {
    this.#times = null;
    this.#tip.forget();
    this.#set(null, false);
  }
  receive(frame: RawFrame): void {
    const note = readRest(frame);
    if (note?.t === "rules") this.#times = note.times;
    if (note?.t === "refused") {
      const key = `no_${note.why}`;
      this.o.toast(tRest((Object.hasOwn(REST_TEXTS, key) ? key : "no_now") as keyof typeof REST_TEXTS));
    }
  }
  get sitting(): boolean {
    return this.#sitting;
  }
  get effect(): ShownEffect | null {
    return this.#sitting || this.#warm ? virtualEffect(this.#warm ? MEAL_EFFECT : SITTING_EFFECT, this.#words()) : null;
  }
  toggle(): void {
    if (this.#times === null) this.o.toast(tRest("no_server"));
    else this.o.rest(!this.#sitting);
  }
  fought(now = performance.now()): void {
    this.#tip.fought(now);
  }
  mayFight(now = performance.now()): boolean {
    return this.#tip.quietFor(now) < FIGHT_MS;
  }
  frame(now: number, self: Resting | undefined, free: boolean, warm = false): void {
    this.#set(self ?? null, !!self && this.#tip.frame(now, self, free && this.#times !== null) && free, warm);
  }
  #set(self: Resting | null, tip: boolean, warm = false): void {
    this.#warm = warm && !!self && !self.dead;
    this.#sitting = self?.sitting === true && !self.dead;
    this.#face?.classList.toggle("is-filling-hp", this.#sitting && self!.hp < self!.maxHp);
    this.#face?.classList.toggle("is-filling-mp", this.#sitting && self!.mp < self!.maxMp);
    this.hint = tip ? (this.o.touch() ? tRest("tipTouch") : tRest("tipKey", { key: this.o.key })) : null;
  }
  #words(): string {
    const times = this.#sitting ? (this.#times ?? 1) : 1;
    return this.#warm
      ? tRest(this.#sitting ? "restingFire" : "byFire", { times: times * 2 })
      : tRest("resting", { times: this.#times ?? 1 });
  }
}

const emoteName = (id: number): string => hostText(`emote${id}` as never);

export interface EmoteOwner {
  play(id: number): void;
  rest(): void;
  opened(): void;
  small(): boolean;
}

export class EmoteWindow {
  o: EmoteOwner;
  el: HTMLElement;
  button: HTMLButtonElement;
  constructor(o: EmoteOwner) {
    this.o = o;
    const close = closeButton("lw-close is-corner", hostText("close"), () => this.close());
    const choice = ({ id, command }: { id: number; command: string }): HTMLButtonElement =>
      el(
        "button",
        "em-choice",
        {
          type: "button",
          title: `/${command}`,
          onclick: () => {
            if (o.small()) this.close();
            o.play(id);
          },
          attrs: { "data-emote": String(id) },
        },
        el("span", "", {}, emoteName(id)),
        el("small", "only-mouse", { attrs: { dir: "ltr" } }, `/${command}`),
      );
    const rest = el(
      "button",
      "em-choice em-rest",
      {
        type: "button",
        title: hostText("rest"),
        onclick: () => {
          if (o.small()) this.close();
          o.rest();
        },
      },
      el("span", "", {}, restLabel()),
      el("small", "only-mouse", { attrs: { dir: "ltr" } }, "/rest"),
    );
    this.el = el(
      "section",
      "lx-panel lw-window em-window",
      { hidden: true, attrs: { role: "dialog", "aria-label": hostText("emotes") } },
      el("h2", "lx-plate", {}, hostText("emotes")),
      close,
      rest,
      el("div", "em-grid", {}, ...EMOTES.map(choice)),
    );
    this.button = el("button", "lx-icon only-touch em-open", {
      type: "button",
      title: hostText("emotes"),
      onclick: () => this.toggle(),
      attrs: { "aria-label": hostText("emotes") },
    });
  }
  toggle(): void {
    this.el.hidden ? this.open() : this.close();
  }
  open(): void {
    this.el.hidden = false;
    this.o.opened();
  }
  close(): void {
    this.el.hidden = true;
  }
}

export interface PaceOwner {
  toast(text: string): void;
  ask(walk: boolean): void;
  key(): string;
  touch(): boolean;
}

export class PaceButton {
  o: PaceOwner;
  button = el("button", "em-choice pc-button", {
    type: "button",
    onclick: () => {
      this.chosen?.();
      this.toggle();
    },
  });
  chosen: (() => void) | null = null;
  #walks: boolean | undefined;
  #dead = false;
  #asked = false;
  constructor(o: PaceOwner) {
    this.o = o;
    setText(this.button, tKeys("walk"));
  }
  mount(root: HTMLElement): void {
    root.querySelector(".em-rest")?.after(this.button);
  }
  begin(): void {
    this.#asked = false;
    this.#set(undefined, false);
  }
  get effect(): ShownEffect | null {
    if (!this.#walks || this.#dead) return null;
    const key = this.o.touch() ? "" : this.o.key();
    return virtualEffect(PACE_EFFECT, key ? tKeys("walkingKey", { key }) : tKeys("walking"), () => this.toggle());
  }
  toggle(): void {
    if (this.#walks === undefined) this.o.toast(tKeys("notHere"));
    else {
      this.#asked = true;
      this.o.ask(!this.#walks);
    }
  }
  frame(self: { walks?: boolean; dead: boolean } | undefined): void {
    if (self) this.#set(self.walks, self.dead);
  }
  #set(walks: boolean | undefined, dead: boolean): void {
    this.#dead = dead;
    if (walks === this.#walks) return;
    const key = this.o.touch() ? "" : this.o.key();
    if (this.#asked && walks !== undefined)
      this.o.toast(walks ? (key ? tKeys("walkingNowKey", { key }) : tKeys("walkingNow")) : tKeys("runningNow"));
    this.#asked = false;
    this.#walks = walks;
    setText(this.button, tKeys(walks ? "run" : "walk"));
  }
}
