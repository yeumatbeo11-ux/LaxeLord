import type { Effect } from "../items/data.js";
import { HOLDS, STUNS, type Buff, type MapObject } from "../world/objects.js";

/** What each does is in the client's effect texts; numbers marked NEW are not original data. */
export const Status = {
  critical: 10100,
  hitRate: 10110,
  moveSpeed: 10170,
  reflect: 11020,
  stealth: 11080,
  invulnerable: 11090,
  purify: 12000,
  recover: 12010,
  fireBarrier: 12030,
  iceBarrier: 12040,
  bleed: 16030,
  poison: 16040,
  burn: 16050,
  freeze: 16060,
  root: 16070,
  stun: 16080,
  sleep: 16090,
  blind: 16100,
  confusion: 16110,
  hpLoss: 16150,
} as const;

/** From this id on, p1 is the chance that an attack brings the effect. */
export const FIRST_CHANCE = 16000;
export const DRAIN_EVERY = 1000;
const DRAINS = new Set<number>([Status.bleed, Status.poison, Status.burn, Status.hpLoss]);
/** NEW: how often, in percent, the blows of a blind or confused one miss. */
const MISSES: [number, number][] = [[Status.blind, 50], [Status.confusion, 50]];
/** NEW: bosses can be poisoned and slowed, but not held or confused. */
export const BOSS_RESISTS: ReadonlySet<number> = new Set([...HOLDS, Status.confusion]);

const LOWERED = [Status.critical, Status.hitRate, Status.moveSpeed];
/** The skills name poison, sleep, blindness and bleeding, confusion, stun; NEW: who cures the others. Mirrored in the client's auto-attack.ts. */
export const CURES: Readonly<Record<number, ReadonlySet<number>>> = {
  [Status.purify]: new Set([Status.poison, Status.burn, Status.freeze, Status.sleep, Status.blind, ...LOWERED]),
  [Status.recover]: new Set([Status.bleed, Status.root, Status.stun, Status.confusion, ...LOWERED]),
};

/** Effects kept for their time that change no stat of the stat panel. */
export const STATUSES: ReadonlySet<number> = new Set([
  ...[...DRAINS, ...STUNS, ...HOLDS, ...MISSES.map(([id]) => id)],
  ...[Status.hitRate, Status.reflect, Status.stealth, Status.invulnerable, Status.fireBarrier, Status.iceBarrier],
]);

/** The effect's p1 while it lasts, else 0. */
export const amountNow = (o: MapObject, id: number, now: number): number => (o.has(id, now) ? o.buffs.get(id)!.effect.p1 : 0);

/** In percent, how often its blows miss because of what was done to it. */
export const clumsiness = (o: MapObject, now: number): number =>
  MISSES.reduce((n, [id, percent]) => n + (o.has(id, now) ? percent : 0), Math.max(0, -amountNow(o, Status.hitRate, now)));

/** What a poison or the like takes each `DRAIN_EVERY`; 0 for any other effect. */
export function drainOf(e: Effect): number {
  if (!DRAINS.has(e.id)) return 0;
  // Both are HP and no share: the client's texts put no % after them.
  const whole = e.id === Status.hpLoss ? e.p1 : e.p2;
  return Math.max(1, Math.round((whole * DRAIN_EVERY) / e.ms));
}

/** One that is only renewed keeps its beat, or renewing it fast enough would stop the damage. */
export const nextDrain = (before: Buff | undefined, now: number): number => before?.next ?? now + DRAIN_EVERY;

/** NEW: the skill tells only the chance of the fire barrier's burn, so a higher one burns more too. */
export const barrierBurn = (barrier: Effect): Effect => ({ id: Status.burn, p0: 0, p1: 100, p2: barrier.p1 * 5, ms: 5000 });
/** The ice barrier has the attacker's slowness in p1 and its time in p2. */
export const barrierChill = (barrier: Effect): Effect => ({ id: Status.moveSpeed, p0: 0, p1: barrier.p1, p2: 0, ms: barrier.p2 });
