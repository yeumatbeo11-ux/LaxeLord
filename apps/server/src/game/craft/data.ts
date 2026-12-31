import type { ServerContext } from "../../core/context.js";
import { CELL } from "../world/objects.js";
import { ENHANCED_EFFECTS, ItemType, type ItemRule } from "../items/data.js";
import { craftNodes, craftRecipes, craftStones } from "./schema.js";

export type Recipe = typeof craftRecipes.$inferSelect;
export type GatherNode = typeof craftNodes.$inferSelect;
export type Stone = typeof craftStones.$inferSelect;
export type Learnable = Pick<Recipe, "bit" | "fee" | "learnItems">;

export const CRAFTSMAN = 41160;

/** As in the client's craft.json, whose chances it shows. A test holds both together. */
export const ODDS = {
  excellent: 0.3,
  grades: [0.05, 0.015, 0.004],
  apart: [1, 0.2],
  gather: 0.9,
  gatherCount: [1, 3],
  /** By the level the piece has. */
  enhance: [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.25, 0.2, 0.15, 0.1],
  /** From this level on, a failure takes one level back. */
  dropFrom: 7,
  /** How many steps of its option a success adds, both ends included. */
  bonusStep: [3, 6],
} as const;

export const Skill = { apart1: 80101, apart2: 80102, apart3: 80103, combine: 80201, split: 80301 } as const;
/** As in craft.json. */
export const SKILLS: ReadonlyMap<number, Learnable> = new Map([
  [Skill.apart1, { fee: 500, bit: 0, learnItems: [] }],
  [Skill.apart2, { fee: 2000, bit: 1, learnItems: [] }],
  [Skill.apart3, { fee: 10000, bit: 2, learnItems: [] }],
  [Skill.combine, { fee: 5000, bit: 3, learnItems: [] }],
  [Skill.split, { fee: 5000, bit: 4, learnItems: [] }],
]);

/** Earth, water, fire and wind; the shard of each is one id up. */
export const POWDERS = [5310001, 5310011, 5310021, 5310031] as const;

/** The two below as in the client's panels/social/craft/rules.ts. */
export const apartSkill = (level: number): number => (level <= 40 ? Skill.apart1 : level <= 80 ? Skill.apart2 : Skill.apart3);
export const apartPowder = (level: number): number => Math.max(1, Math.round(ODDS.apart[0] + ODDS.apart[1] * level));

/** The three below as in the client's panels/social/craft/rules.ts. */
export const canEnhance = (r: ItemRule): boolean =>
  r.type === ItemType.equipment && (r.kind < 15 || r.kind > 17) && r.effects.some(([id = 0]) => ENHANCED_EFFECTS.has(id));
const STAFF = 8;
export const stoneSuits = ({ kind }: ItemRule, attribute: number): boolean =>
  kind === STAFF ? attribute === 2 : kind < STAFF ? attribute === 1 : attribute > 2;
export const enhanceFee = ({ price }: ItemRule): number => Math.floor(price / 2);

/** The client asks from at most 120 units away; the rest is drift. */
export const GATHER_REACH = 6 * CELL;
/** Not in the game's data: how long a gathered plant is gone, for everyone. */
export const REGROW_MS = 60_000;

export interface CraftData {
  recipes: Map<number, Recipe>;
  nodes: Map<number, GatherNode>;
  stones: Stone[];
}

const loaded = new WeakMap<ServerContext, Promise<CraftData>>();

async function load({ db }: ServerContext): Promise<CraftData> {
  return {
    recipes: new Map((await db.select().from(craftRecipes)).map((r) => [r.id, r])),
    nodes: new Map((await db.select().from(craftNodes)).map((n) => [n.templateId, n])),
    stones: await db.select().from(craftStones),
  };
}

export function craftData(ctx: ServerContext): Promise<CraftData> {
  let p = loaded.get(ctx);
  if (!p) {
    loaded.set(ctx, (p = load(ctx)));
    p.catch(() => loaded.delete(ctx));
  }
  return p;
}
