import { el, setText } from "../../ui/dom.js";
import { namespace, number } from "../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { DuelSound, encodeDuelReady, parseDuelMessage, type DuelRound } from "./duel-protocol.js";
import { duelTextDefaults } from "./texts.js";

export const duelText = namespace("duel", duelTextDefaults);

type Scene = "start" | "win" | "lose" | "draw";

interface DuelPictures {
  ready(scene: Scene): Promise<void>;
  play(scene: Scene, fromMs?: number): void;
  clear(): void;
}

export interface DuelClockOwner {
  say(text: string): void;
  send(message: Frame): void;
  me(): number | null;
  cheer?(winnerId: number): void;
  sound?(id: number): void;
}

export class DuelClock {
  o: DuelClockOwner;
  el = el("div", "du-clock", { hidden: true });
  limit: number | null = null;
  #time = el("b", "du-time", { attrs: { dir: "ltr" } });
  #score = el("span", "du-score", { hidden: true });
  #round: DuelRound | null = null;
  #on = false;
  #fightAt = Infinity;
  #endAt = Infinity;
  #fighting = false;
  #warned = false;
  #root: HTMLElement | null = null;
  #pictures: Promise<DuelPictures | null> | null = null;
  #shown = 0;

  constructor(owner: DuelClockOwner) {
    this.o = owner;
    this.el.append(el("div", "du-bar", { attrs: { role: "timer", "aria-label": duelText("timeLeft") } }, this.#time), this.#score);
  }

  mount(root: HTMLElement): void {
    this.#root = root;
  }

  prepare(): void {
    if (!this.#pictures) void this.#load()?.then((pictures) => pictures?.ready("start"));
  }

  get on(): boolean {
    return this.#on;
  }

  refuses(key: "noQuit" | "noTravel"): boolean {
    if (this.#on) this.o.say(duelText(key));
    return this.#on;
  }

  get fighting(): boolean {
    return this.#fighting;
  }

  receive(message: Frame, now = performance.now()): void {
    const m = parseDuelMessage(message);
    switch (m?.t) {
      case "duels":
        this.limit = m.limit;
        this.o.send(encodeDuelReady());
        break;
      case "start":
        this.#round = null;
        this.#on = true;
        this.#countdown(4, now);
        break;
      case "round":
        if (!this.#on) break;
        this.#round = m;
        if (m.round > 1) {
          this.o.say(duelText("roundBegins", { round: m.round, n: Math.round(m.count) }));
          this.#countdown(m.count, now);
        } else this.#fightAt = now + m.count * 1000;
        this.#draw(now);
        break;
      case "roundEnd":
        if (!this.#on || !this.#round) break;
        Object.assign(this.#round, { wins: m.wins, losses: m.losses });
        this.o.say(duelText(m.won > 0 ? "roundWon" : m.won < 0 ? "roundLost" : "roundDraw", { round: m.round }));
        this.#reset();
        if (m.next > 0) this.#result(m.won);
        this.#draw(now);
        break;
      case "away":
        if (this.#on && m.left > 0) this.o.say(duelText("away", { n: Math.round(m.left) }));
        break;
      case "end": {
        const won = m.winnerId === 0 ? 0 : m.winnerId === this.o.me() ? 1 : -1;
        this.clear();
        this.#result(won);
        if (m.winnerId !== 0) this.o.cheer?.(m.winnerId);
      }
    }
  }

  frame(now: number): void {
    if (!this.#on) return;
    if (!this.#fighting && now >= this.#fightAt) {
      this.#fighting = true;
      const limit = this.#round?.limit ?? 0;
      this.#endAt = limit > 0 ? this.#fightAt + limit * 1000 : Infinity;
      this.o.sound?.(DuelSound.begin);
      if (!(this.#round && this.#round.round !== 1)) this.o.say(duelText("fight"));
    }
    const left = (this.#endAt - now) / 1000;
    if (this.#fighting && !this.#warned && left < 4 && left > 0) {
      this.#warned = true;
      this.o.say(
        this.#round && this.#round.rounds > 1
          ? duelText("roundEndsIn", { round: this.#round.round, n: 4 })
          : duelText("endsIn", { n: 4 }),
      );
    }
    this.#draw(now);
  }

  clear(): void {
    this.#on = false;
    this.#round = null;
    this.#reset();
    this.el.hidden = true;
  }

  leave(): void {
    this.clear();
    this.limit = null;
    this.hide();
  }

  hide(): void {
    this.#shown++;
    void this.#pictures?.then((pictures) => pictures?.clear());
  }

  #reset(): void {
    this.#fighting = this.#warned = false;
    this.#fightAt = this.#endAt = Infinity;
  }

  #countdown(seconds: number, now: number): void {
    this.#reset();
    this.#fightAt = now + seconds * 1000;
    this.o.sound?.(DuelSound.start);
    this.#show("start");
  }

  #result(won: number): void {
    const scene = won > 0 ? "win" : won < 0 ? "lose" : "draw";
    this.o.sound?.(DuelSound[scene]);
    this.#show(scene);
  }

  #draw(now: number): void {
    const round = this.#round;
    this.el.hidden = !round;
    if (!round) return;
    const time =
      round.limit <= 0 ? duelText("noLimit") : formatClock(this.#endAt < Infinity ? (this.#endAt - now) / 1000 : round.limit);
    setText(this.#time, time);
    this.el.classList.toggle("is-waiting", !this.#fighting);
    this.#time.classList.toggle("is-words", round.limit <= 0);
    this.#time.classList.toggle("is-last", this.#warned);
    const parts = [
      ...(round.rounds > 1 ? [`${duelText("round", { round: round.round })} \xB7 \u2066${round.wins} : ${round.losses}\u2069`] : []),
      ...(round.bet > 0 ? [duelText("held", { n: number(round.bet) })] : []),
    ];
    this.#score.hidden = parts.length === 0;
    setText(this.#score, parts.join(" \xB7 "));
  }

  #load(): Promise<DuelPictures | null> | null {
    const root = this.#root;
    return root
      ? (this.#pictures ??= import("../../hud/duel-pictures.js")
          .then(({ createPictures }) => createPictures(root) as DuelPictures)
          .catch((error: unknown) => {
            this.#pictures = null;
            console.warn("no duel pictures", error);
            return null;
          }))
      : null;
  }

  #show(scene: Scene): void {
    const shown = ++this.#shown;
    const at = performance.now();
    void this.#load()?.then(async (pictures) => {
      await pictures?.ready(scene);
      if (shown === this.#shown) pictures?.play(scene, performance.now() - at);
    });
  }
}

export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)} : ${String(whole % 60).padStart(2, "0")}`;
}
