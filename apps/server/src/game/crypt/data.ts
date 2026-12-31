import type { MonsterStats } from "../world/objects.js";

/** The names of bosses, monsters, gates and moves are keys of the client's props/crypt/texts.ts. All numbers of this file are NEW, not original data. */
export const CRYPT_MAP = 40004;
export const MIN_LEVEL = 25;
export const ADVICE = [28, 32] as const;
/** What a copy takes; a party of PARTY_MAX, 6, is the most that can use it today. */
export const MAX_PLAYERS = 8;
export const MAX_RUNS = 20;

/** The portal in the Wind Forest: PORTAL_SPOT of the client's engine/rift-portal.ts. All places are in cells. */
export const ENTRANCE = { map: 40002, at: [413.1, 849.5], reach: 16 } as const;
/** Where the exit of the original map leads. */
export const OUTSIDE: Spot = [413, 850];

export const OFFER_MS = 30_000;
export const LIMIT_MS = 90 * 60_000;
export const CLOSING_MS = 5 * 60_000;
/** How long who is no longer of the party may stay. */
export const EXPEL_MS = 30_000;
/** So the last one can come back after a lost connection. */
export const EMPTY_MS = 60_000;
export const ENRAGE_MS = 6 * 60_000;
/** Of the attack and the signs of an enraged boss. */
export const ENRAGED = 2;
export const HERO_WAKES_MS = 10_000;

export type Spot = readonly [number, number];

export interface Kind {
  id: number;
  key: string;
  model: number;
  scale: number;
  stats: MonsterStats;
  elite?: boolean;
}

/** As a monster of that level, with a part more HP; no drops, those are in the chests. */
const mob = (id: number, key: string, model: number, level: number, elite = false): Kind => ({
  id,
  key,
  model,
  scale: elite ? 1.3 : 1,
  elite,
  stats: { level, hp: Math.round((1.5 * level * level + 34.5 * level + 64) * (elite ? 2 : 1.2)), atk: 4 + 3 * level, def: level - 1, exp: (10 + 5 * level + level ** 2) * (elite ? 2 : 1), gold: [level * 5, level * 10], drops: [] },
});

export const MOBS = {
  slime: mob(19401, "crypt-slime", 51101410, 26),
  rafflesia: mob(19402, "grave-rafflesia", 51100610, 26),
  eater: mob(19403, "crypt-corpse-eater", 51100510, 27),
  knight: mob(19404, "restless-knight", 51102100, 28),
  archer: mob(19405, "restless-archer", 51102110, 28),
  mage: mob(19406, "restless-mage", 51102120, 29),
  ghost: mob(19407, "caged-ghost", 51102000, 29, true),
  bones: mob(19408, "brittle-bones", 51102100, 26),
} as const;

export interface Move {
  move: string;
  kind: "out" | "front" | "together";
  /** World units. */
  radius: number;
  castMs: number;
  /** Of the target's max HP; of "together" it is shared by all inside. */
  percent: number;
  /** For "out": on how many players; without it, around the boss. */
  on?: number;
}

/** Nobody in a "together" circle: everybody takes this much. */
export const ALONE_PERCENT = 60;
export const FRONT_ANGLE = (Math.PI * 2) / 3;

const boneToss: Move = { move: "boneToss", kind: "out", radius: 90, castMs: 2500, percent: 35, on: 3 };
const cleaverSweep: Move = { move: "cleaverSweep", kind: "front", radius: 225, castMs: 2500, percent: 50 };
const graveSlam: Move = { move: "graveSlam", kind: "out", radius: 200, castMs: 3000, percent: 55 };
const soulCrush: Move = { move: "soulCrush", kind: "together", radius: 125, castMs: 4000, percent: 150, on: 1 };
const graveCut: Move = { move: "graveCut", kind: "front", radius: 250, castMs: 2200, percent: 55 };

export type BossKey = "tanise" | "gordon" | "wraith" | "hero";

export interface Boss {
  key: BossKey;
  kind: Kind;
  at: Spot;
  chest: Spot;
  moves: Move[];
  /** Between two moves; in its second phase, from `phase2` percent of its HP on, a third less. */
  everyMs: number;
  phase2: number;
  say2?: string;
  /** How many rise to help it as the second phase begins. */
  rise?: number;
  /** Whom one meets on the way to it. */
  mobs: [Kind, number, number][];
  /** Opens once it is dead, and with it the way to the next. */
  gate?: string;
  /** Where the fallen rise once it is dead. */
  rest: Spot;
  loot: Loot;
}

export interface Loot {
  /** For each player, once a day. */
  gold: number;
  seals: number;
  potions: number;
  /** For the party to share: how many Superior and how many Rare weapons. */
  superior: number;
  rare: number;
}

/** From 20 000 to 30 000: what makes a monster a boss (isBoss), which attacks first and cannot be held. */
const boss = (id: number, key: string, model: number, scale: number, level: number, hp: number, atk: number): Kind => ({
  id,
  key,
  model,
  scale,
  stats: { level, hp, atk, def: level, exp: (10 + 5 * level + level ** 2) * 8, gold: [0, 0], drops: [] },
});

const { slime, rafflesia, eater, knight, archer, mage, ghost } = MOBS;

/** In the order they are met; each comes only once the one before is dead, so no closed gate can be gone around. */
export const BOSSES: readonly Boss[] = [
  {
    key: "tanise",
    kind: boss(29401, "tanise", 51201800, 2, 28, 30_000, 130),
    at: [288, 369],
    chest: [296, 373],
    moves: [boneToss],
    everyMs: 9000,
    phase2: 50,
    say2: "tanise-frenzy",
    mobs: [[slime, 226, 302], [slime, 230, 308], [rafflesia, 238, 324], [eater, 241, 330], [eater, 297, 402], [rafflesia, 300, 405]],
    gate: "hall-gallery",
    rest: [298, 432],
    loot: { gold: 2000, seals: 1, potions: 3, superior: 1, rare: 0 },
  },
  {
    key: "gordon",
    kind: boss(29402, "gordon", 51203100, 2, 29, 40_000, 145),
    at: [160, 459],
    chest: [159.7, 477.5],
    moves: [cleaverSweep, graveSlam],
    everyMs: 9000,
    phase2: 50,
    mobs: [[knight, 297, 462], [knight, 301, 466], [archer, 298, 478], [knight, 262, 505], [archer, 256, 505], [ghost, 190, 505]],
    gate: "north-stairs",
    rest: [298, 546],
    loot: { gold: 3000, seals: 2, potions: 3, superior: 2, rare: 0 },
  },
  {
    key: "wraith",
    kind: boss(29403, "wraith", 51103500, 2.2, 30, 50_000, 160),
    at: [298, 676],
    chest: [298, 694.5],
    moves: [soulCrush, graveSlam],
    everyMs: 10_000,
    phase2: 60,
    say2: "wraith-phase2",
    rise: 4,
    mobs: [[mage, 296, 604], [knight, 299, 602], [mage, 298, 626], [knight, 294, 640], [archer, 301, 642], [ghost, 298, 654]],
    rest: [298, 660],
    loot: { gold: 4000, seals: 3, potions: 5, superior: 1, rare: 1 },
  },
  {
    key: "hero",
    kind: boss(29404, "sleepless-hero", 51102100, 2.2, 32, 60_000, 180),
    at: [298, 684],
    chest: [290, 688],
    moves: [graveCut, soulCrush, boneToss, graveSlam],
    everyMs: 8000,
    phase2: 40,
    mobs: [],
    rest: [298, 660],
    loot: { gold: 6000, seals: 5, potions: 5, superior: 0, rare: 2 },
  },
];

export const KINDS: readonly (Kind & { boss?: boolean })[] = [...Object.values(MOBS), ...BOSSES.map((b) => ({ ...b.kind, boss: true }))];

export const START: Spot = [205, 266];

/** World units. The client stops its own player at them; nothing behind them is there before they open. */
const gate = (id: string, x1: number, y1: number, x2: number, y2: number) => ({ id, x1: x1 * 25, y1: y1 * 25, x2: x2 * 25, y2: y2 * 25, z: 0 });
export const GATES = [gate("hall-gallery", 273, 421, 328, 423), gate("north-stairs", 273, 556, 324, 558)];

export const CHEST_REACH = 90;
/** Nobody opened it: it opens by itself. */
export const CHEST_MS = 60_000;
export const LOT_MS = 45_000;
export const HP_POTION = 5111003;
/** The seals of the first time, and of the later ones. */
export const FIRST_TIMES = 2;

/** Weapons of level 26, the number of the grade left out: 2 is Superior, 3 Rare. */
const WEAPONS = [1111006, 1112006, 1113006, 1114006, 1121005, 1122005, 1123005, 1125005, 1131006, 1142006, 1161006, 1191006];
const grade = (n: number): number[] => WEAPONS.map((id) => id + n * 100);
export const SUPERIOR = grade(2);
export const RARE = grade(3);

export interface Offer {
  id: string;
  cost: number;
  kind: "materials" | "weapon";
  items: { id: number; count: number }[];
  /** One of the items instead of all. */
  choose: boolean;
}

/** For seals: Obsidian C, for weapons up to +4; Star Relic Stones; a Rare weapon. */
export const OFFERS: readonly Offer[] = [
  { id: "obsidian", cost: 3, kind: "materials", items: [{ id: 5151001, count: 1 }], choose: false },
  { id: "relics", cost: 5, kind: "materials", items: [{ id: 3140001, count: 5 }], choose: false },
  { id: "weapon", cost: 60, kind: "weapon", items: RARE.map((id) => ({ id, count: 1 })), choose: true },
];
