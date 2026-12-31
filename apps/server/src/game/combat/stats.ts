import type { ServerContext } from "../../core/context.js";
import type { CharacterRow } from "../../core/session.js";
import { deriveStats as coreDerive, type StatsSource } from "../../core/stats.js";
import type { DerivedStats } from "../../core/wire.js";
import { Container, loadItems } from "../../core/characters.js";
import { itemData, type Effect } from "../items/data.js";
import type { Buff } from "../world/objects.js";
import { worldOf } from "../world/service.js";

export interface Bonus {
  stats: [number, number, number, number, number];
  melee: [number, number];
  ranged: [number, number];
  magic: [number, number];
  magicAttack: number;
  defense: number;
  physicalDefense: number;
  damage: number;
  critical: number;
  maxHp: number;
  maxMp: number;
  range: number;
  weight: number;
  moveSpeed: number;
  attackMs: number;
}

const emptyBonus = (): Bonus => ({
  stats: [0, 0, 0, 0, 0],
  melee: [0, 0],
  ranged: [0, 0],
  magic: [0, 0],
  magicAttack: 0,
  defense: 0,
  physicalDefense: 0,
  damage: 0,
  critical: 0,
  maxHp: 0,
  maxMp: 0,
  range: 0,
  weight: 0,
  moveSpeed: 0,
  attackMs: 0,
});

const bonuses = new WeakMap<ServerContext, Map<number, Bonus>>();
const table = (ctx: ServerContext): Map<number, Bonus> => {
  let t = bonuses.get(ctx);
  if (!t) bonuses.set(ctx, (t = new Map()));
  return t;
};

const buffs = new WeakMap<ServerContext, Map<number, Map<number, Buff>>>();

/** The character's timed stat effects by effect id. Kept while it is offline, where nothing removes the ones that end. */
export function buffsOf(ctx: ServerContext, charId: number): Map<number, Buff> {
  let all = buffs.get(ctx);
  if (!all) buffs.set(ctx, (all = new Map()));
  let own = all.get(charId);
  if (!own) all.set(charId, (own = new Map()));
  return own;
}

/** What worn items and buffs give together. */
export function bonusOf(ctx: ServerContext, charId: number): Bonus | undefined {
  const worn = table(ctx).get(charId);
  const own = buffs.get(ctx)?.get(charId);
  if (!worn || !own?.size) return worn;
  const now = worldOf(ctx).now();
  const b = structuredClone(worn);
  for (const { effect, until } of own.values()) if (now < until) add(b, effect);
  return b;
}

const MAIN_WEAPON = 2;
const OFF_SET = new Set([3, 4]);

export async function loadBonus(ctx: ServerContext, c: CharacterRow): Promise<void> {
  const data = await itemData(ctx);
  if (!data.ready) return void table(ctx).delete(c.id);
  const b = emptyBonus();
  for (const row of await loadItems(ctx.db, c.id, Container.equipment)) {
    const rule = data.rule(row.itemId);
    if (!rule || OFF_SET.has(row.slot) || (rule.durability > 0 && row.durability === 0) || data.unmet(row.itemId, c)) continue;
    if (row.slot === MAIN_WEAPON) b.attackMs = rule.attackMs;
    for (const e of data.effects(row.itemId)) add(b, e);
  }
  table(ctx).set(c.id, b);
}

const both = ([lo, hi]: [number, number], v: number): [number, number] => [lo + v, hi + v];

/** False, with nothing added, for an effect that changes no stat here. */
function add(b: Bonus, e: Effect): boolean {
  switch (e.id) {
    case 13120: b.melee = [b.melee[0] + e.p1, b.melee[1] + e.p2]; return true;
    case 13130: b.ranged = [b.ranged[0] + e.p1, b.ranged[1] + e.p2]; return true;
    case 13140: b.magic = [b.magic[0] + e.p1, b.magic[1] + e.p2]; return true;
    case 10100: b.critical += e.p1; return true;
  }
  // The others are percentages without a 1 here, which nothing counts yet.
  if (e.p0 !== 1) return false;
  const v = e.p1;
  switch (e.id) {
    case 10000: case 10010: case 10020: case 10030: case 10040: {
      const i = { 10000: 0, 10020: 1, 10010: 2, 10030: 3, 10040: 4 }[e.id]!;
      b.stats[i] = b.stats[i]! + v;
      return true;
    }
    // Attack power is every attack, 10051 the physical ones: the client's effect texts.
    case 10050: case 10051: {
      b.melee = both(b.melee, v);
      b.ranged = both(b.ranged, v);
      if (e.id === 10050) b.magicAttack += v;
      return true;
    }
    case 10054: b.magicAttack += v; return true;
    case 10060: b.defense += v; return true;
    case 10061: b.physicalDefense += v; return true;
    case 10070: b.damage += v; return true;
    case 10190: b.maxHp += v; return true;
    case 10200: b.maxMp += v; return true;
    case 10180: b.range += v; return true;
    case 10330: b.weight += v; return true;
    case 10170: b.moveSpeed += v; return true;
    default: return false;
  }
}

export const isBuff = (e: Effect): boolean => e.ms > 0 && add(emptyBonus(), e);

export function dropBonus(ctx: ServerContext, charId: number): void {
  table(ctx).delete(charId);
}

export function derive(c: StatsSource, b: Bonus): DerivedStats {
  const [str, con, agi, int, wis] = [c.strength, c.condition, c.agility, c.intelligence, c.wisdom].map((v, i) => v + b.stats[i]!) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const up = c.level - 1;
  return {
    maxWeight: str * 15 + con * 10 + 5 + up * 5 + b.weight,
    meleeAttack: [str + 1 + b.melee[0], str + 1 + b.melee[1]],
    rangedAttack: [agi + up + b.ranged[0], agi + up + b.ranged[1]],
    magicAttack: [int + 2 + up + b.magic[0] + b.magicAttack, int + 2 + up + b.magic[1] + b.magicAttack],
    defense: Math.floor(con / 4) + b.defense + b.physicalDefense,
    magicDefense: Math.floor(wis * 0.4) + b.defense,
    moveSpeed: 65 + b.moveSpeed,
    attackSpeed: b.attackMs || 1450,
    maxHp: con * 10 + str * 3 + up * 16 + b.maxHp,
    maxMp: int * 2 + wis * 4 + up * 5 + b.maxMp,
    weaponRange: 3 + b.range,
  };
}

export function installRules(ctx: ServerContext): void {
  ctx.rules.deriveStats = (c) => {
    const id = (c as Partial<CharacterRow>).id;
    const b = id === undefined ? undefined : bonusOf(ctx, id);
    return b ? derive(c, b) : coreDerive(c);
  };
}
