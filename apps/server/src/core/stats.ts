import type { DerivedStats } from "./wire.js";
import type { CharacterRow } from "./session.js";

export type StatsSource = Pick<
  CharacterRow,
  "classId" | "level" | "strength" | "condition" | "agility" | "intelligence" | "wisdom"
>;
export type DeriveStats = (c: StatsSource) => DerivedStats;

/** The message of a revival carries a character's exp in 32 bits, with a sign. Level 150 begins below it, at 1,922,746,194. */
export const MAX_EXP = 2 ** 31 - 1;

export const deriveStats: DeriveStats = (c) => ({
  maxWeight: c.strength * 15 + c.condition * 10 + 5,
  meleeAttack: [c.strength + 2, c.strength + 2],
  rangedAttack: [c.agility, c.agility],
  magicAttack: [c.intelligence + 2, c.intelligence + 2],
  defense: Math.max(0, c.condition - 2),
  magicDefense: c.wisdom + 4,
  moveSpeed: 65,
  attackSpeed: 1450,
  maxHp: c.condition * 10 + c.strength * 3 + (c.level - 1) * 10,
  maxMp: c.intelligence * 2 + c.wisdom * 4 + (c.level - 1) * 4,
  weaponRange: 3,
});
