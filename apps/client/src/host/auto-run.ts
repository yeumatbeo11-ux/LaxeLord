import { ALL_GATES, gateFront } from "../game/shift.js";

interface Spot {
  x: number;
  y: number;
}

/** What auto-run uses of the guide in hud/world/context.ts. */
export interface RunWay extends Spot {
  map: number;
  to: number;
  kind: "gate" | "ship" | "portal";
  price: number;
}

export interface RunGuide {
  quest: { id: number; end: number };
  done: boolean;
  place: { map: number; kind: "npc" | "area" };
  way: RunWay | null;
  aims: (Spot & { r: number })[];
}

/** Places are in tiles, as in the guide. */
export interface Leg {
  kind: "npc" | "area" | RunWay["kind"];
  map: number;
  done: boolean;
  at: Spot;
  /** A place this many tiles from `at` will do. */
  near: number;
  way: RunWay | null;
}

export type RunEnd = "talk" | "there" | "noPrey" | "bagFull" | "blocked" | "noWay" | "gateShut" | "noGold" | "declined" | "nobody";

export interface AutoRunDeps {
  /** The guide of the quest, or null when the player no longer follows it. */
  guide(questId: number): RunGuide | null;
  mapId(): number;
  me(): Spot | null;
  money(): number;
  /** The character cannot walk now, as when stunned. */
  held(): boolean;
  walkable(x: number, y: number): boolean;
  /** Empty when already near; null when no way leads there. */
  path(from: Spot, to: Spot, near: number): Spot[] | null;
  walkTo(at: Spot, then: () => void): void;
  walking(): boolean;
  halt(): void;
  /** Opens the window where the player pays for this way; false when nobody is there to take the fee. */
  offer(way: RunWay): boolean;
  /** That window is open, or the journey has begun. */
  offered(way: RunWay): boolean;
  /** The player has agreed to pay and the server has not answered yet: where this journey leads is settled. */
  paying(way: RunWay): boolean;
  /** Closes that window. */
  withdraw(): void;
  /** Turns auto attack for the quest on or off; false when fighting does not win the quest. */
  hunt(on: boolean): boolean;
  /** Auto attack has nothing in hand. */
  idle(): boolean;
  /** Where the living monsters for the quest are, the nearest first. */
  prey(): Spot[];
  ended(why: RunEnd, guide: RunGuide, leg: Leg | null): void;
}

const NPC_NEAR = 3;
const NPC_MOVED = 3;
const AREA_SHARE = 0.6;
const PROGRESS_TILES = 2;
const STUCK_MS = 4000;
const GATE_AGAIN_MS = 500;
/** The land behind a gate is loaded while the character waits in front of it. */
const GATE_WAIT_MS = 45_000;
const GATE_BEFORE = 2;
const GATE_BEYOND = -18;
/** Idle for this long, it goes to a monster that auto attack does not reach from here. */
const PREY_AFTER_MS = 3000;
const PREY_NEAR = 6;
/** Without a blow of the player for this long the hunt ends. Fallen monsters are back sooner. */
const NO_PREY_MS = 45_000;

const far = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.y - b.y);

const gateOf = (way: RunWay) => ALL_GATES.find((gate) => gate.map === way.map && gate.to === way.to);

export function nextLeg(guide: RunGuide, map: number, me: Spot): Leg | null {
  const { way, place, done } = guide;
  if (way) {
    const gate = way.kind === "gate" ? gateOf(way) : undefined;
    return { kind: way.kind, map, done, at: gate ? gateFront(gate, GATE_BEFORE) : way, near: way.kind === "gate" ? 1 : NPC_NEAR, way };
  }
  const gap = (aim: RunGuide["aims"][number]): number => far(me, aim) - aim.r;
  const [first, ...others] = guide.aims;
  if (!first) return null;
  const at = others.reduce((best, aim) => (gap(aim) < gap(best) ? aim : best), first);
  const near = place.kind === "npc" ? NPC_NEAR : Math.max(1, Math.floor(at.r * AREA_SHARE));
  return { kind: place.kind, map, done, at, near, way: null };
}

/** The leg still leads where the guide points. Another way or fare than the player sees there is a new leg. */
export function stillLeads(leg: Leg, guide: RunGuide, map: number): boolean {
  const { way } = guide;
  if (leg.map !== map || leg.done !== guide.done || !leg.way !== !way) return false;
  if (leg.way && way) return leg.way.kind === way.kind && leg.way.to === way.to && leg.way.price === way.price;
  return guide.aims.some((aim) => far(aim, leg.at) < (leg.kind === "npc" ? NPC_MOVED : 1));
}

/** A walkable place to the side of the way ahead, from which to try again. */
export function sidestep(me: Spot, ahead: Spot, walkable: (x: number, y: number) => boolean): Spot | null {
  const angle = Math.atan2(ahead.y - me.y, ahead.x - me.x);
  for (const tiles of [6, 3]) {
    for (const turn of [90, -90, 45, -45, 135, -135, 180]) {
      const a = angle + (turn * Math.PI) / 180;
      const spot = { x: me.x + Math.cos(a) * tiles, y: me.y + Math.sin(a) * tiles };
      if (walkable(spot.x, spot.y)) return spot;
    }
  }
  return null;
}

/** Walks the way of the guide, leg by leg, and fights where the quest asks for it; paying is left to the player. */
export class AutoRun {
  questId = 0;
  leg: Leg | null = null;
  #phase: "walk" | "gate" | "offer" | "hunt" = "walk";
  #path: Spot[] = [];
  #sidestepped = false;
  #aside = false;
  /** The nearest it has come to the corner ahead, and when. */
  #mark: { aim: Spot; gap: number; since: number } | null = null;
  #gateSince = 0;
  #gateTried = 0;
  #struck = 0;
  #idleSince = 0;
  #preyTried = 0;

  constructor(readonly deps: AutoRunDeps) {}

  /** It waits for the player's answer in a window. */
  get asks(): boolean {
    return this.questId !== 0 && this.#phase === "offer";
  }

  /** Auto attack fights for the quest. */
  get hunting(): boolean {
    return this.questId !== 0 && this.#phase === "hunt";
  }

  /** The player hit something. */
  struck(now: number): void {
    this.#struck = now;
    this.#preyTried = 0;
  }

  /** The bag has no room for what the quest asks for. */
  full(): void {
    const guide = this.deps.guide(this.questId);
    if (guide && this.hunting) this.#end("bagFull", guide);
  }

  /** The server refused the journey and the player has been told so; its word may leave out that the gold is short. */
  refused(): void {
    if (!this.asks) return;
    const guide = this.deps.guide(this.questId);
    const short = this.leg!.way!.price > this.deps.money();
    this.deps.withdraw();
    if (guide && short) return this.#end("noGold", guide);
    this.stop();
    this.deps.halt();
  }

  start(questId: number): void {
    this.questId = questId;
    this.leg = null;
  }

  stop(): void {
    this.questId = 0;
    this.leg = null;
    this.#path = [];
    this.#calm();
  }

  /** The phase changes first: auto attack that ends during a hunt ends the run. */
  #calm(): void {
    const hunted = this.#phase === "hunt";
    this.#phase = "walk";
    if (hunted) this.deps.hunt(false);
  }

  frame(now: number): void {
    const { deps } = this;
    const me = deps.me();
    if (!this.questId || !me) return;
    const guide = deps.guide(this.questId);
    if (!guide) {
      this.stop();
      deps.halt();
      return;
    }
    const map = deps.mapId();
    // A fee just paid changes what the guide advises, but not where the journey goes.
    const settled = this.asks && this.leg?.map === map && deps.paying(this.leg.way!);
    if (!this.leg || (!settled && !stillLeads(this.leg, guide, map))) {
      if (this.asks) deps.withdraw();
      const leg = (this.leg = nextLeg(guide, map, me));
      if (!leg) return this.#end("noWay", guide);
      this.#calm();
      this.#sidestepped = this.#aside = false;
      this.#mark = null;
      if (leg.way && leg.way.price > deps.money()) return this.#end("noGold", guide);
      this.#setOut(me, guide, now);
      return;
    }
    const { leg } = this;
    const aim = this.#path[0] ?? leg.at;
    if (this.#phase === "offer") {
      // Too little gold is no sign here: the fee may just have been paid.
      if (!deps.offered(leg.way!)) this.#end("declined", guide);
    } else if (this.#phase === "gate") {
      if (now - this.#gateSince > GATE_WAIT_MS) this.#end("gateShut", guide);
      else if (now - this.#gateTried > GATE_AGAIN_MS && !deps.held()) {
        this.#gateTried = now;
        const gate = gateOf(leg.way!);
        deps.walkTo(gate ? gateFront(gate, GATE_BEYOND) : leg.at, () => undefined);
      }
    } else if (this.#phase === "hunt") this.#hunt(me, guide, now);
    else if (deps.held() || this.#mark?.aim !== aim || far(me, aim) < this.#mark.gap - PROGRESS_TILES) this.#mark = { aim, gap: far(me, aim), since: now };
    else if (now - this.#mark.since > STUCK_MS) {
      const aside = this.#sidestepped ? null : sidestep(me, aim, deps.walkable);
      if (!aside) return this.#end("blocked", guide);
      this.#sidestepped = this.#aside = true;
      this.#mark = null;
      this.#path = [aside];
      this.#walk();
    } else if (!deps.walking()) {
      if (this.#path.length) this.#walk();
      else if (this.#aside) {
        this.#aside = false;
        this.#setOut(me, guide, now);
      } else this.#arrive(guide, now);
    }
  }

  #hunt(me: Spot, guide: RunGuide, now: number): void {
    const { deps } = this;
    if (now - this.#struck > NO_PREY_MS) return this.#end("noPrey", guide);
    if (!deps.idle()) this.#idleSince = now;
    if (now - this.#idleSince < PREY_AFTER_MS) return;
    this.#idleSince = now;
    const prey = deps.prey();
    // The nearest may be out of reach: the next try is for the one behind it.
    const at = prey[this.#preyTried++ % prey.length];
    this.#path = (at && deps.path(me, at, PREY_NEAR)) ?? [];
    if (this.#path.length) this.#walk();
  }

  #setOut(me: Spot, guide: RunGuide, now: number): void {
    const { at, near } = this.leg!;
    const path = this.deps.path(me, at, near);
    if (!path) return this.#end("noWay", guide);
    this.#path = path;
    if (path.length) this.#walk();
    else this.#arrive(guide, now);
  }

  #walk(): void {
    const at = this.#path[0]!;
    this.deps.walkTo(at, () => {
      this.#path.shift();
      if (this.#path.length) this.#walk();
    });
  }

  #arrive(guide: RunGuide, now: number): void {
    const { kind, way } = this.leg!;
    if (kind === "npc") this.#end("talk", guide);
    else if (kind === "area") {
      this.#phase = "hunt";
      this.#struck = this.#idleSince = now;
      this.#preyTried = 0;
      if (this.deps.hunt(true)) return;
      this.#phase = "walk";
      this.#end("there", guide);
    } else if (kind === "gate") {
      this.#phase = "gate";
      this.#gateSince = now;
      this.#gateTried = 0;
    } else {
      this.#phase = "offer";
      this.deps.halt();
      if (way!.price > this.deps.money()) this.#end("noGold", guide);
      else if (!this.deps.offer(way!)) this.#end("nobody", guide);
    }
  }

  #end(why: RunEnd, guide: RunGuide): void {
    const { leg } = this;
    this.stop();
    this.deps.halt();
    this.deps.ended(why, guide, leg);
  }
}
