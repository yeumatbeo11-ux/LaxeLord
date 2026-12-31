import { asc } from "drizzle-orm";
import type { ServerContext } from "../../core/context.js";
import { toEffect, type Effect } from "../items/data.js";
import { itemDrops } from "../items/schema.js";
import { Status } from "./status.js";
import { expLevels, skillEffects, skillTemplates } from "./schema.js";

export interface SkillInfo {
  code: number;
  costMp: number;
  costHp: number;
  cooldownMs: number;
  rangeCells: number;
  areaCells: number;
  target: string;
  passive: boolean;
  effects: Effect[];
}

/** Savage Charge and Deadly Ambush: the client flies to the target by itself (FLIGHTS in its sim/movement.ts). */
export const LEAP_SKILLS = new Set([205, 401]);

export class CombatData {
  readonly skills = new Map<number, SkillInfo>();
  readonly drops = new Map<number, number[]>();
  exp: number[] = [];

  static async load(ctx: ServerContext): Promise<CombatData> {
    const d = new CombatData();
    const [skills, exp, drops] = await Promise.all([
      ctx.db.select().from(skillTemplates),
      ctx.db.select().from(expLevels).orderBy(asc(expLevels.level)),
      ctx.db.select().from(itemDrops),
    ]);
    for (const { itemId, monsters } of drops) for (const m of monsters) d.drops.set(m, [...(d.drops.get(m) ?? []), itemId]);
    const effects = new Map<number, { costHp: number; effects: number[][] }>();
    try {
      for (const e of await ctx.db.select().from(skillEffects)) effects.set(e.code, e);
    } catch (e) {
      console.warn("[combat] no skill_effects:", (e as Error).message);
    }
    for (const s of skills) {
      const extra = effects.get(s.code);
      const own = (extra?.effects ?? []).map(toEffect);
      // NEW: a loss of HP without a time is what the skill costs, as a number and not a share: the client's text has no % for it.
      const loss = own.reduce((n, e) => (e.id === Status.hpLoss && e.ms === 0 ? n + e.p1 : n), 0);
      d.skills.set(s.code, {
        code: s.code,
        costMp: s.costMp,
        costHp: (extra?.costHp ?? 0) + loss,
        cooldownMs: s.cooldownMs,
        rangeCells: s.rangeCells,
        areaCells: s.areaCells,
        target: s.target,
        passive: s.passive,
        effects: own,
      });
    }
    d.exp = exp.map((e) => e.exp);
    return d;
  }

  expFor(level: number): number {
    return this.exp[level - 1] ?? Number.POSITIVE_INFINITY;
  }
}

const loaded = new WeakMap<ServerContext, Promise<CombatData>>();

export function combatData(ctx: ServerContext): Promise<CombatData> {
  let p = loaded.get(ctx);
  if (!p) loaded.set(ctx, (p = CombatData.load(ctx)));
  return p;
}
